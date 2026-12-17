BEGIN;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS invoice_number text,
  ADD COLUMN IF NOT EXISTS receipt_number text,
  ADD COLUMN IF NOT EXISTS invoice_number_assigned_at timestamptz,
  ADD COLUMN IF NOT EXISTS receipt_number_assigned_at timestamptz;

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS receipt_number text,
  ADD COLUMN IF NOT EXISTS receipt_number_assigned_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS profiles_invoice_number_unique
  ON public.profiles (invoice_number)
  WHERE invoice_number IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS profiles_receipt_number_unique
  ON public.profiles (receipt_number)
  WHERE receipt_number IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS payments_receipt_number_unique
  ON public.payments (receipt_number)
  WHERE receipt_number IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.company_billing_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  company_name text NOT NULL DEFAULT '',
  company_email text NOT NULL DEFAULT '',
  company_phone text NOT NULL DEFAULT '',
  company_address_line_1 text NOT NULL DEFAULT '',
  company_address_line_2 text NOT NULL DEFAULT '',
  company_city text NOT NULL DEFAULT '',
  company_country text NOT NULL DEFAULT '',
  company_pin_code text NOT NULL DEFAULT '',
  company_gst_number text NOT NULL DEFAULT '',
  invoice_prefix text NOT NULL DEFAULT '',
  receipt_prefix text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.profiles (id)
);

CREATE TABLE IF NOT EXISTS public.document_number_allocations (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  document_type text NOT NULL CHECK (document_type IN ('invoice', 'receipt')),
  number_suffix smallint NOT NULL CHECK (number_suffix BETWEEN 1000 AND 9999),
  formatted_number text NOT NULL,
  user_id uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  allocation_source text NOT NULL
    CHECK (allocation_source IN ('registration', 'manual', 'invoice', 'receipt', 'legacy')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (document_type, number_suffix),
  UNIQUE (document_type, formatted_number)
);

CREATE INDEX IF NOT EXISTS document_number_allocations_created_idx
  ON public.document_number_allocations (document_type, created_at DESC);

INSERT INTO public.company_billing_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.company_billing_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_number_allocations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.company_billing_settings FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.document_number_allocations FROM PUBLIC, anon, authenticated;

INSERT INTO public.document_number_allocations (
  document_type, number_suffix, formatted_number, user_id, allocation_source
)
SELECT DISTINCT ON (substring(i.invoice_number FROM '([0-9]{4})$'))
  'invoice',
  substring(i.invoice_number FROM '([0-9]{4})$')::smallint,
  i.invoice_number,
  i.user_id,
  'legacy'
FROM public.invoices AS i
WHERE i.invoice_number ~ '^[A-Za-z0-9]+-[0-9]{4}$'
  AND substring(i.invoice_number FROM '([0-9]{4})$')::integer BETWEEN 1000 AND 9999
ORDER BY substring(i.invoice_number FROM '([0-9]{4})$'), i.created_at
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.allocate_document_number(
  p_document_type text,
  p_user_id uuid,
  p_allocation_source text
) RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_prefix text;
  v_random_bytes bytea;
  v_random_value bigint;
  v_suffix integer;
  v_formatted_number text;
  v_inserted integer;
  v_attempt integer;
BEGIN
  IF p_document_type IS NULL OR p_document_type NOT IN ('invoice', 'receipt') THEN
    RAISE EXCEPTION 'Unsupported document number type' USING ERRCODE = '22023';
  END IF;
  IF p_allocation_source IS NULL
     OR p_allocation_source NOT IN ('registration', 'manual', 'invoice', 'receipt') THEN
    RAISE EXCEPTION 'Unsupported document number allocation source' USING ERRCODE = '22023';
  END IF;

  SELECT CASE
    WHEN p_document_type = 'invoice' THEN s.invoice_prefix
    ELSE s.receipt_prefix
  END
  INTO v_prefix
  FROM public.company_billing_settings AS s
  WHERE s.id = 1
  FOR UPDATE;

  IF NOT FOUND OR NULLIF(v_prefix, '') IS NULL THEN
    RAISE EXCEPTION 'Save the % prefix in Admin Settings before assigning document numbers', p_document_type
      USING ERRCODE = '23514';
  END IF;

  IF (
    SELECT count(*)
    FROM public.document_number_allocations AS a
    WHERE a.document_type = p_document_type
  ) >= 9000 THEN
    RAISE EXCEPTION 'All four-digit % numbers have been used', p_document_type
      USING ERRCODE = '54000';
  END IF;

  FOR v_attempt IN 1..100000 LOOP
    v_random_bytes := pg_catalog.decode(
      pg_catalog.substr(
        pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', ''),
        1,
        8
      ),
      'hex'
    );
    v_random_value :=
      pg_catalog.get_byte(v_random_bytes, 0)::bigint * 16777216
      + pg_catalog.get_byte(v_random_bytes, 1)::bigint * 65536
      + pg_catalog.get_byte(v_random_bytes, 2)::bigint * 256
      + pg_catalog.get_byte(v_random_bytes, 3)::bigint;

    IF v_random_value >= 4294962000 THEN
      CONTINUE;
    END IF;

    v_suffix := 1000 + (v_random_value % 9000)::integer;
    v_formatted_number := v_prefix || '-' || pg_catalog.lpad(v_suffix::text, 4, '0');

    INSERT INTO public.document_number_allocations (
      document_type, number_suffix, formatted_number, user_id, allocation_source
    )
    VALUES (
      p_document_type, v_suffix, v_formatted_number, p_user_id, p_allocation_source
    )
    ON CONFLICT DO NOTHING;

    GET DIAGNOSTICS v_inserted = ROW_COUNT;
    IF v_inserted = 1 THEN
      RETURN v_formatted_number;
    END IF;
  END LOOP;

  RAISE EXCEPTION 'Could not allocate a unique % number; try again', p_document_type
    USING ERRCODE = '54000';
END;
$$;

REVOKE ALL ON FUNCTION public.allocate_document_number(text, uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.assign_profile_document_numbers()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_invoice_number text;
  v_receipt_number text;
BEGIN
  v_invoice_number := public.allocate_document_number('invoice', NEW.id, 'registration');
  v_receipt_number := public.allocate_document_number('receipt', NEW.id, 'registration');

  UPDATE public.profiles
  SET
    invoice_number = v_invoice_number,
    receipt_number = v_receipt_number,
    invoice_number_assigned_at = now(),
    receipt_number_assigned_at = now()
  WHERE id = NEW.id;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_assign_document_numbers ON public.profiles;
CREATE TRIGGER profiles_assign_document_numbers
AFTER INSERT ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.assign_profile_document_numbers();

CREATE OR REPLACE FUNCTION public.admin_get_company_billing_settings()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_settings public.company_billing_settings%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator access is required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_settings
  FROM public.company_billing_settings
  WHERE id = 1;

  RETURN pg_catalog.jsonb_build_object(
    'company_name', v_settings.company_name,
    'company_email', v_settings.company_email,
    'company_phone', v_settings.company_phone,
    'company_address_line_1', v_settings.company_address_line_1,
    'company_address_line_2', v_settings.company_address_line_2,
    'company_city', v_settings.company_city,
    'company_country', v_settings.company_country,
    'company_pin_code', v_settings.company_pin_code,
    'company_gst_number', v_settings.company_gst_number,
    'invoice_prefix', v_settings.invoice_prefix,
    'receipt_prefix', v_settings.receipt_prefix,
    'latest_invoice_number', (
      SELECT a.formatted_number
      FROM public.document_number_allocations AS a
      WHERE a.document_type = 'invoice'
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT 1
    ),
    'invoice_numbers_generated', (
      SELECT count(*) FROM public.document_number_allocations AS a
      WHERE a.document_type = 'invoice'
    ),
    'latest_receipt_number', (
      SELECT a.formatted_number
      FROM public.document_number_allocations AS a
      WHERE a.document_type = 'receipt'
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT 1
    ),
    'receipt_numbers_generated', (
      SELECT count(*) FROM public.document_number_allocations AS a
      WHERE a.document_type = 'receipt'
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_save_company_details(
  p_company_name text,
  p_company_email text,
  p_company_phone text,
  p_address_line_1 text DEFAULT NULL,
  p_address_line_2 text DEFAULT NULL,
  p_city text DEFAULT NULL,
  p_country text DEFAULT NULL,
  p_pin_code text DEFAULT NULL,
  p_gst_number text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator access is required' USING ERRCODE = '42501';
  END IF;

  IF NULLIF(pg_catalog.btrim(p_company_name), '') IS NULL
     OR pg_catalog.char_length(pg_catalog.btrim(p_company_name)) > 200 THEN
    RAISE EXCEPTION 'Enter a company name of at most 200 characters' USING ERRCODE = '22023';
  END IF;
  IF NULLIF(pg_catalog.btrim(p_company_email), '') IS NULL
     OR pg_catalog.btrim(p_company_email) !~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$'
     OR pg_catalog.char_length(pg_catalog.btrim(p_company_email)) > 320 THEN
    RAISE EXCEPTION 'Enter a valid company email address' USING ERRCODE = '22023';
  END IF;
  IF NULLIF(pg_catalog.btrim(p_company_phone), '') IS NULL
     OR pg_catalog.char_length(pg_catalog.btrim(p_company_phone)) NOT BETWEEN 5 AND 40 THEN
    RAISE EXCEPTION 'Enter a valid company phone number' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(COALESCE(p_address_line_1, '')) > 250
     OR pg_catalog.char_length(COALESCE(p_address_line_2, '')) > 250
     OR pg_catalog.char_length(COALESCE(p_city, '')) > 100
     OR pg_catalog.char_length(COALESCE(p_country, '')) > 100
     OR pg_catalog.char_length(COALESCE(p_pin_code, '')) > 20
     OR pg_catalog.char_length(COALESCE(p_gst_number, '')) > 30 THEN
    RAISE EXCEPTION 'A company address field exceeds its maximum length' USING ERRCODE = '22023';
  END IF;

  UPDATE public.company_billing_settings
  SET
    company_name = pg_catalog.btrim(p_company_name),
    company_email = pg_catalog.btrim(p_company_email),
    company_phone = pg_catalog.btrim(p_company_phone),
    company_address_line_1 = COALESCE(NULLIF(pg_catalog.btrim(p_address_line_1), ''), ''),
    company_address_line_2 = COALESCE(NULLIF(pg_catalog.btrim(p_address_line_2), ''), ''),
    company_city = COALESCE(NULLIF(pg_catalog.btrim(p_city), ''), ''),
    company_country = COALESCE(NULLIF(pg_catalog.btrim(p_country), ''), ''),
    company_pin_code = COALESCE(NULLIF(pg_catalog.btrim(p_pin_code), ''), ''),
    company_gst_number = COALESCE(NULLIF(pg_catalog.upper(pg_catalog.btrim(p_gst_number)), ''), ''),
    updated_at = now(),
    updated_by = auth.uid()
  WHERE id = 1;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_save_document_prefix(
  p_document_type text,
  p_prefix text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_prefix text := pg_catalog.upper(pg_catalog.btrim(p_prefix));
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator access is required' USING ERRCODE = '42501';
  END IF;
  IF p_document_type IS NULL OR p_document_type NOT IN ('invoice', 'receipt') THEN
    RAISE EXCEPTION 'Unsupported document number type' USING ERRCODE = '22023';
  END IF;
  IF v_prefix IS NULL OR v_prefix !~ '^[A-Z0-9]{1,10}$' THEN
    RAISE EXCEPTION 'Prefix must contain 1 to 10 letters or digits' USING ERRCODE = '22023';
  END IF;

  UPDATE public.company_billing_settings
  SET
    invoice_prefix = CASE WHEN p_document_type = 'invoice' THEN v_prefix ELSE invoice_prefix END,
    receipt_prefix = CASE WHEN p_document_type = 'receipt' THEN v_prefix ELSE receipt_prefix END,
    updated_at = now(),
    updated_by = auth.uid()
  WHERE id = 1;
END;
$$;

CREATE OR REPLACE FUNCTION public.registration_document_numbering_ready()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.company_billing_settings AS s
    WHERE s.id = 1
      AND s.invoice_prefix <> ''
      AND s.receipt_prefix <> ''
  );
$$;

CREATE OR REPLACE FUNCTION public.admin_generate_document_number(
  p_document_type text
) RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator access is required' USING ERRCODE = '42501';
  END IF;
  RETURN public.allocate_document_number(p_document_type, NULL, 'manual');
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_get_or_create_payment_receipt_number(
  p_payment_id uuid
) RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_payment public.payments%ROWTYPE;
  v_profile public.profiles%ROWTYPE;
  v_receipt_number text;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator access is required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_payment
  FROM public.payments
  WHERE id = p_payment_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_payment.payment_status <> 'succeeded' THEN
    RAISE EXCEPTION 'A receipt can only be generated for a successful payment' USING ERRCODE = '23514';
  END IF;
  IF v_payment.receipt_number IS NOT NULL THEN
    RETURN v_payment.receipt_number;
  END IF;

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = v_payment.user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment customer profile not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_profile.receipt_number IS NULL THEN
    v_receipt_number := public.allocate_document_number('receipt', v_profile.id, 'receipt');
    UPDATE public.profiles
    SET receipt_number = v_receipt_number, receipt_number_assigned_at = now()
    WHERE id = v_profile.id;
  ELSIF EXISTS (
    SELECT 1 FROM public.payments AS p
    WHERE p.user_id = v_profile.id
      AND p.receipt_number = v_profile.receipt_number
  ) THEN
    v_receipt_number := public.allocate_document_number('receipt', v_profile.id, 'receipt');
  ELSE
    v_receipt_number := v_profile.receipt_number;
  END IF;

  UPDATE public.payments
  SET receipt_number = v_receipt_number, receipt_number_assigned_at = now()
  WHERE id = p_payment_id;

  RETURN v_receipt_number;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_get_or_create_subscription_invoice(
  p_subscription_id uuid
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_subscription public.subscriptions%ROWTYPE;
  v_profile public.profiles%ROWTYPE;
  v_plan public.subscription_plans%ROWTYPE;
  v_payment_id uuid;
  v_invoice_id uuid;
  v_invoice_number text;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator access is required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_subscription
  FROM public.subscriptions
  WHERE id = p_subscription_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Subscription not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = v_subscription.user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Subscription customer profile not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT i.id INTO v_invoice_id
  FROM public.invoices AS i
  JOIN public.payments AS p ON p.id = i.payment_id
  WHERE i.user_id = v_subscription.user_id
    AND p.subscription_id = v_subscription.id
  LIMIT 1;
  IF v_invoice_id IS NOT NULL THEN
    RETURN v_invoice_id;
  END IF;

  SELECT * INTO v_plan
  FROM public.subscription_plans
  WHERE id = v_subscription.plan_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Assigned plan not found' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.payments (
    user_id, subscription_id, amount, currency, payment_status,
    payment_method, transaction_id, payment_date, transaction_reference, subscription_period
  )
  VALUES (
    v_subscription.user_id, v_subscription.id,
    COALESCE(v_plan.amount, v_plan.price, 0),
    COALESCE(v_plan.currency, 'INR'), 'pending',
    NULL, NULL, NULL, NULL,
    pg_catalog.format('%s %s', v_plan.duration_value, v_plan.duration_unit)
  )
  RETURNING id INTO v_payment_id;

  IF v_profile.invoice_number IS NULL THEN
    v_invoice_number := public.allocate_document_number('invoice', v_profile.id, 'invoice');
    UPDATE public.profiles
    SET invoice_number = v_invoice_number, invoice_number_assigned_at = now()
    WHERE id = v_profile.id;
  ELSIF EXISTS (
    SELECT 1 FROM public.invoices AS i
    WHERE i.invoice_number = v_profile.invoice_number
  ) THEN
    v_invoice_number := public.allocate_document_number('invoice', v_profile.id, 'invoice');
  ELSE
    v_invoice_number := v_profile.invoice_number;
  END IF;

  INSERT INTO public.invoices (
    payment_id, user_id, invoice_number, purchased_product,
    purchase_date, customer_name, customer_email, billing_amount,
    tax_amount, total_amount, payment_status, plan_id,
    duration_value, duration_unit, billing_company,
    billing_country, billing_city, billing_phone
  )
  VALUES (
    v_payment_id, v_subscription.user_id, v_invoice_number, v_plan.name,
    now(), v_profile.full_name, v_profile.email,
    COALESCE(v_plan.amount, v_plan.price, 0),
    0, COALESCE(v_plan.amount, v_plan.price, 0),
    'pending', v_plan.id,
    v_plan.duration_value, v_plan.duration_unit,
    v_profile.company_name, v_profile.country, v_profile.city, v_profile.phone_number
  )
  RETURNING id INTO v_invoice_id;

  INSERT INTO public.admin_audit_logs (
    admin_id, action, target_user_id, target_table, target_id, details
  )
  VALUES (
    auth.uid(), 'generate_subscription_invoice', v_subscription.user_id,
    'invoices', v_invoice_id,
    pg_catalog.jsonb_build_object('subscription_id', v_subscription.id, 'plan_id', v_plan.id)
  );

  RETURN v_invoice_id;
END;
$$;

REVOKE ALL ON FUNCTION public.assign_profile_document_numbers() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_get_company_billing_settings() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_save_company_details(text,text,text,text,text,text,text,text,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_save_document_prefix(text,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.registration_document_numbering_ready() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_generate_document_number(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_get_or_create_payment_receipt_number(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_get_or_create_subscription_invoice(uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.admin_get_company_billing_settings() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_save_company_details(text,text,text,text,text,text,text,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_save_document_prefix(text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.registration_document_numbering_ready() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_generate_document_number(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_or_create_payment_receipt_number(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_or_create_subscription_invoice(uuid) TO authenticated;

COMMIT;
