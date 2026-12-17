-- Apply after profile_details_extension.sql, registration_company_address_extension.sql,
-- dashboard_extension.sql, admin_platform_extension.sql,
-- billing_settings_and_document_numbers.sql, and
-- manual_subscription_payment_confirmation.sql and account_approval_workflow.sql.
BEGIN;

ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS manual_receipt_number text,
  ADD COLUMN IF NOT EXISTS manual_receipt_number_assigned_at timestamptz;

ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS subscription_id uuid
    REFERENCES public.subscriptions (id) ON DELETE SET NULL;

UPDATE public.invoices AS i
SET subscription_id = p.subscription_id
FROM public.payments AS p
WHERE i.payment_id = p.id
  AND i.subscription_id IS NULL
  AND p.subscription_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS invoices_subscription_idx
  ON public.invoices (subscription_id, purchase_date DESC);

CREATE OR REPLACE FUNCTION public.set_invoice_subscription_id()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  SELECT p.subscription_id
  INTO NEW.subscription_id
  FROM public.payments AS p
  WHERE p.id = NEW.payment_id
    AND p.user_id = NEW.user_id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS invoices_set_subscription_id ON public.invoices;
CREATE TRIGGER invoices_set_subscription_id
BEFORE INSERT OR UPDATE OF payment_id, user_id
ON public.invoices
FOR EACH ROW
EXECUTE FUNCTION public.set_invoice_subscription_id();

CREATE OR REPLACE FUNCTION public.set_invoice_tax_totals()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.tax_amount := round(NEW.billing_amount * 0.18, 2);
  NEW.total_amount := NEW.billing_amount + NEW.tax_amount;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS invoices_set_tax_totals ON public.invoices;
CREATE TRIGGER invoices_set_tax_totals
BEFORE INSERT OR UPDATE OF billing_amount
ON public.invoices
FOR EACH ROW
EXECUTE FUNCTION public.set_invoice_tax_totals();

UPDATE public.invoices
SET tax_amount = round(billing_amount * 0.18, 2),
    total_amount = billing_amount + round(billing_amount * 0.18, 2)
WHERE tax_amount IS DISTINCT FROM round(billing_amount * 0.18, 2)
   OR total_amount IS DISTINCT FROM billing_amount + round(billing_amount * 0.18, 2);

DROP POLICY IF EXISTS payments_read_owner_or_admin ON public.payments;
DROP POLICY IF EXISTS payments_read_owner_confirmed_or_admin ON public.payments;
CREATE POLICY payments_read_owner_confirmed_or_admin
ON public.payments
FOR SELECT
TO authenticated
USING (
  (SELECT public.is_admin())
  OR (
    user_id = (SELECT auth.uid())
    AND (SELECT public.is_approved_user())
  )
);

DROP POLICY IF EXISTS subscriptions_read_owner_or_admin ON public.subscriptions;
DROP POLICY IF EXISTS subscriptions_read_confirmed_owner_or_admin ON public.subscriptions;
CREATE POLICY subscriptions_read_confirmed_owner_or_admin
ON public.subscriptions
FOR SELECT
TO authenticated
USING (
  (SELECT public.is_admin())
  OR (
    user_id = (SELECT auth.uid())
    AND (SELECT public.is_approved_user())
  )
);

CREATE OR REPLACE FUNCTION public.user_get_subscription_billing_summary()
RETURNS TABLE (
  subscription_id uuid,
  plan_id uuid,
  plan_name text,
  duration_days integer,
  duration_value integer,
  duration_unit text,
  amount numeric,
  currency text,
  subscription_status text,
  payment_status text,
  usage_limit integer,
  used_time integer,
  remaining_time integer,
  start_date timestamptz,
  end_date timestamptz,
  manual_payment_confirmed boolean,
  manual_payment_confirmed_at timestamptz,
  payment_id uuid
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'A confirmed email and approved account are required'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    s.id,
    s.plan_id,
    COALESCE(s.plan_name, sp.name),
    COALESCE(s.duration_days, sp.duration_days),
    sp.duration_value,
    sp.duration_unit,
    COALESCE(p.amount, sp.amount, sp.price, 0),
    COALESCE(p.currency, sp.currency, 'INR'),
    s.subscription_status,
    CASE WHEN s.manual_payment_confirmed THEN 'paid' ELSE 'pending' END,
    s.usage_limit,
    s.used_time,
    s.remaining_time,
    s.start_date,
    s.end_date,
    s.manual_payment_confirmed,
    s.manual_payment_confirmed_at,
    p.id
  FROM public.subscriptions AS s
  LEFT JOIN public.subscription_plans AS sp ON sp.id = s.plan_id
  LEFT JOIN LATERAL (
    SELECT payment.id, payment.amount, payment.currency
    FROM public.payments AS payment
    WHERE payment.subscription_id = s.id
      AND payment.user_id = s.user_id
    ORDER BY payment.created_at DESC
    LIMIT 1
  ) AS p ON true
  WHERE s.user_id = auth.uid()
  ORDER BY s.created_at DESC;
END;
$$;

CREATE OR REPLACE FUNCTION public.user_get_subscription_receipt(
  p_subscription_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_subscription public.subscriptions%ROWTYPE;
  v_payment public.payments%ROWTYPE;
  v_invoice public.invoices%ROWTYPE;
  v_profile public.profiles%ROWTYPE;
  v_settings public.company_billing_settings%ROWTYPE;
  v_receipt_number text;
BEGIN
  IF NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'A confirmed email and approved account are required'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_subscription
  FROM public.subscriptions AS s
  WHERE s.id = p_subscription_id
    AND s.user_id = auth.uid();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Subscription not found' USING ERRCODE = '42501';
  END IF;
  IF NOT v_subscription.manual_payment_confirmed
     OR v_subscription.manual_payment_confirmed_at IS NULL THEN
    RAISE EXCEPTION 'Receipt is available only after Admin payment confirmation'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_payment
  FROM public.payments AS p
  WHERE p.subscription_id = v_subscription.id
    AND p.user_id = auth.uid()
  ORDER BY p.created_at DESC
  LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment record not found for this subscription' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_invoice
  FROM public.invoices AS i
  WHERE i.payment_id = v_payment.id
    AND i.subscription_id = v_subscription.id
    AND i.user_id = auth.uid()
  ORDER BY i.created_at DESC
  LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice record not found for this subscription' USING ERRCODE = 'P0002';
  END IF;

  -- Older installations may have the assigned number only on the payment row.
  v_receipt_number := COALESCE(
    pg_catalog.to_jsonb(v_subscription) ->> 'manual_receipt_number',
    v_payment.receipt_number
  );
  IF NULLIF(v_receipt_number, '') IS NULL THEN
    RAISE EXCEPTION 'The assigned receipt number is unavailable' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_profile
  FROM public.profiles AS p
  WHERE p.id = auth.uid();
  SELECT * INTO v_settings
  FROM public.company_billing_settings AS s
  WHERE s.id = 1;

  RETURN pg_catalog.jsonb_build_object(
    'profile', pg_catalog.jsonb_build_object(
      'id', v_profile.id,
      'full_name', v_profile.full_name,
      'email', v_profile.email,
      'phone_number', v_profile.phone_number,
      'company_name', v_profile.company_name,
      'country', v_profile.country,
      'city', v_profile.city,
      'address_line_1', v_profile.address_line_1,
      'address_line_2', v_profile.address_line_2,
      'pin_code', v_profile.pin_code,
      'gst_number', v_profile.gst_number
    ),
    'subscription', pg_catalog.jsonb_build_object(
      'id', v_subscription.id,
      'user_id', v_subscription.user_id,
      'plan_id', v_subscription.plan_id,
      'plan_name', v_subscription.plan_name,
      'duration_days', v_subscription.duration_days,
      'subscription_status', v_subscription.subscription_status,
      'start_date', v_subscription.start_date,
      'end_date', v_subscription.end_date,
      'manual_payment_confirmed', true,
      'manual_payment_confirmed_at', v_subscription.manual_payment_confirmed_at
    ),
    'plan', pg_catalog.jsonb_build_object(
      'id', v_invoice.plan_id,
      'name', v_invoice.purchased_product,
      'duration_days', v_subscription.duration_days,
      'duration_value', v_invoice.duration_value,
      'duration_unit', v_invoice.duration_unit,
      'price', v_invoice.billing_amount,
      'amount', v_invoice.billing_amount
    ),
    'payment', pg_catalog.jsonb_build_object(
      'id', v_payment.id,
      'user_id', v_payment.user_id,
      'subscription_id', v_payment.subscription_id,
      'amount', v_payment.amount,
      'currency', v_payment.currency,
      'payment_date', v_payment.payment_date,
      'receipt_number', v_receipt_number,
      'receipt_number_assigned_at', COALESCE(
        NULLIF(
          pg_catalog.to_jsonb(v_subscription) ->> 'manual_receipt_number_assigned_at',
          ''
        )::timestamptz,
        v_payment.receipt_number_assigned_at
      ),
      'payment_status', 'paid',
      'manual_payment_confirmed', true
    ),
    'companySettings', pg_catalog.jsonb_build_object(
      'company_name', v_settings.company_name,
      'company_email', v_settings.company_email,
      'company_phone', v_settings.company_phone,
      'company_address_line_1', v_settings.company_address_line_1,
      'company_address_line_2', v_settings.company_address_line_2,
      'company_city', v_settings.company_city,
      'company_country', v_settings.company_country,
      'company_pin_code', v_settings.company_pin_code,
      'company_gst_number', v_settings.company_gst_number
    ),
    'generatedAt', v_subscription.manual_payment_confirmed_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.user_get_company_billing_settings()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT pg_catalog.jsonb_build_object(
    'company_name', s.company_name,
    'company_email', s.company_email,
    'company_phone', s.company_phone,
    'company_address_line_1', s.company_address_line_1,
    'company_address_line_2', s.company_address_line_2,
    'company_city', s.company_city,
    'company_country', s.company_country,
    'company_pin_code', s.company_pin_code,
    'company_gst_number', s.company_gst_number
  )
  FROM public.company_billing_settings AS s
  WHERE s.id = 1
    AND public.is_approved_user();
$$;

CREATE OR REPLACE FUNCTION public.create_invoice_for_assigned_subscription()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.assigned_by IS NOT NULL THEN
    PERFORM public.admin_get_or_create_subscription_invoice(NEW.id);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS subscriptions_create_assigned_invoice ON public.subscriptions;
CREATE TRIGGER subscriptions_create_assigned_invoice
AFTER INSERT ON public.subscriptions
FOR EACH ROW
EXECUTE FUNCTION public.create_invoice_for_assigned_subscription();

DO $$
DECLARE
  v_subscription record;
  v_payment_id uuid;
  v_invoice_number text;
  v_invoice_prefix text;
BEGIN
  SELECT s.invoice_prefix
  INTO v_invoice_prefix
  FROM public.company_billing_settings AS s
  WHERE s.id = 1;

  FOR v_subscription IN
    SELECT
      s.id AS subscription_id,
      s.user_id,
      s.plan_id,
      p.full_name,
      p.email,
      p.company_name,
      p.country,
      p.city,
      p.phone_number,
      sp.name AS plan_name,
      sp.duration_value,
      sp.duration_unit,
      sp.duration_days,
      COALESCE(sp.amount, sp.price, 0) AS plan_amount,
      COALESCE(sp.currency, 'INR') AS plan_currency,
      p.invoice_number
    FROM public.subscriptions AS s
    JOIN public.profiles AS p ON p.id = s.user_id
    JOIN public.subscription_plans AS sp ON sp.id = s.plan_id
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.invoices AS i
      JOIN public.payments AS existing_payment ON existing_payment.id = i.payment_id
      WHERE existing_payment.subscription_id = s.id
        AND i.user_id = s.user_id
    )
    ORDER BY s.created_at
  LOOP
    v_invoice_number := v_subscription.invoice_number;
    IF v_invoice_number IS NULL OR EXISTS (
      SELECT 1 FROM public.invoices AS existing_invoice
      WHERE existing_invoice.invoice_number = v_invoice_number
    ) THEN
      IF NULLIF(v_invoice_prefix, '') IS NULL THEN
        CONTINUE;
      END IF;
      v_invoice_number := public.allocate_document_number(
        'invoice',
        v_subscription.user_id,
        'invoice'
      );
    END IF;

    SELECT payment.id
    INTO v_payment_id
    FROM public.payments AS payment
    WHERE payment.subscription_id = v_subscription.subscription_id
      AND payment.user_id = v_subscription.user_id
    ORDER BY payment.created_at DESC
    LIMIT 1;

    IF v_payment_id IS NULL THEN
      INSERT INTO public.payments (
        user_id, subscription_id, amount, currency, payment_status, subscription_period
      )
      VALUES (
        v_subscription.user_id,
        v_subscription.subscription_id,
        v_subscription.plan_amount,
        v_subscription.plan_currency,
        'pending',
        pg_catalog.format('%s %s', v_subscription.duration_value, v_subscription.duration_unit)
      )
      RETURNING id INTO v_payment_id;
    END IF;

    INSERT INTO public.invoices (
      payment_id, user_id, invoice_number, purchased_product, purchase_date,
      customer_name, customer_email, billing_amount, tax_amount, total_amount,
      payment_status, plan_id, duration_value, duration_unit, billing_company,
      billing_country, billing_city, billing_phone
    )
    VALUES (
      v_payment_id,
      v_subscription.user_id,
      v_invoice_number,
      v_subscription.plan_name,
      now(),
      v_subscription.full_name,
      v_subscription.email,
      v_subscription.plan_amount,
      0,
      v_subscription.plan_amount,
      'pending',
      v_subscription.plan_id,
      v_subscription.duration_value,
      v_subscription.duration_unit,
      v_subscription.company_name,
      v_subscription.country,
      v_subscription.city,
      v_subscription.phone_number
    )
    ON CONFLICT (payment_id) DO NOTHING;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.set_invoice_subscription_id() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_invoice_tax_totals() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_invoice_for_assigned_subscription() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.user_get_subscription_billing_summary() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.user_get_subscription_receipt(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.user_get_company_billing_settings() FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.user_get_subscription_billing_summary() TO authenticated;
GRANT EXECUTE ON FUNCTION public.user_get_subscription_receipt(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.user_get_company_billing_settings() TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
