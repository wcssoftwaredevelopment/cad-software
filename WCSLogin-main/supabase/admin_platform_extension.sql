BEGIN;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS software_access_status text NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN IF NOT EXISTS software_access_reason text,
  ADD COLUMN IF NOT EXISTS software_access_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS software_access_updated_by uuid REFERENCES public.profiles (id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'profiles_software_access_status_check'
      AND conrelid = 'public.profiles'::regclass
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_software_access_status_check
      CHECK (software_access_status IN ('ACTIVE', 'PAUSED'));
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.software_access_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  admin_id uuid NOT NULL REFERENCES public.profiles (id),
  action text NOT NULL CHECK (action IN ('PAUSE', 'RESUME')),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS software_access_audit_user_created_idx
  ON public.software_access_audit (user_id, created_at DESC);

ALTER TABLE public.subscription_plans
  ADD COLUMN IF NOT EXISTS duration_value integer,
  ADD COLUMN IF NOT EXISTS duration_unit text,
  ADD COLUMN IF NOT EXISTS amount numeric(12,2),
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES public.profiles (id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'subscription_plans_duration_unit_check'
      AND conrelid = 'public.subscription_plans'::regclass
  ) THEN
    ALTER TABLE public.subscription_plans
      ADD CONSTRAINT subscription_plans_duration_unit_check
      CHECK (duration_unit IS NULL OR duration_unit IN ('Days', 'Months', 'Years'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'subscription_plans_status_check'
      AND conrelid = 'public.subscription_plans'::regclass
  ) THEN
    ALTER TABLE public.subscription_plans
      ADD CONSTRAINT subscription_plans_status_check
      CHECK (status IN ('ACTIVE', 'INACTIVE'));
  END IF;
END;
$$;

UPDATE public.subscription_plans
SET
  duration_value = COALESCE(duration_value,
    CASE WHEN duration_days > 0 THEN duration_days END),
  duration_unit = COALESCE(duration_unit, 'Days'),
  amount = COALESCE(amount, price),
  status = CASE WHEN is_active THEN 'ACTIVE' ELSE 'INACTIVE' END;

ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS assigned_by uuid REFERENCES public.profiles (id),
  ADD COLUMN IF NOT EXISTS assignment_reason text,
  ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'pending';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'subscriptions_payment_status_check'
      AND conrelid = 'public.subscriptions'::regclass
  ) THEN
    ALTER TABLE public.subscriptions
      ADD CONSTRAINT subscriptions_payment_status_check
      CHECK (payment_status IN ('pending', 'active', 'failed', 'refunded'));
  END IF;
END;
$$;

ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS plan_id uuid REFERENCES public.subscription_plans (id),
  ADD COLUMN IF NOT EXISTS duration_value integer,
  ADD COLUMN IF NOT EXISTS duration_unit text,
  ADD COLUMN IF NOT EXISTS tax_amount numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS billing_company text,
  ADD COLUMN IF NOT EXISTS billing_country text,
  ADD COLUMN IF NOT EXISTS billing_city text,
  ADD COLUMN IF NOT EXISTS billing_phone text;

ALTER TABLE public.software_access_audit ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.software_access_audit FROM anon, authenticated;
GRANT SELECT ON TABLE public.software_access_audit TO authenticated;

DROP POLICY IF EXISTS software_access_audit_admin_or_owner ON public.software_access_audit;
CREATE POLICY software_access_audit_admin_or_owner
ON public.software_access_audit FOR SELECT TO authenticated
USING (user_id = auth.uid() OR public.is_admin());

CREATE OR REPLACE FUNCTION public.admin_set_software_access(
  p_user_id uuid,
  p_action text,
  p_reason text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_status text;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator access is required' USING ERRCODE = '42501';
  END IF;

  IF p_action NOT IN ('PAUSE', 'RESUME') THEN
    RAISE EXCEPTION 'Action must be PAUSE or RESUME' USING ERRCODE = '22023';
  END IF;

  IF p_reason IS NOT NULL AND char_length(p_reason) > 1000 THEN
    RAISE EXCEPTION 'Reason is too long' USING ERRCODE = '22023';
  END IF;

  v_status := CASE WHEN p_action = 'PAUSE' THEN 'PAUSED' ELSE 'ACTIVE' END;

  UPDATE public.profiles
  SET software_access_status = v_status,
      software_access_reason = NULLIF(btrim(p_reason), ''),
      software_access_updated_at = now(),
      software_access_updated_by = auth.uid()
  WHERE id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.software_access_audit (
    user_id, admin_id, action, reason
  )
  VALUES (p_user_id, auth.uid(), p_action, NULLIF(btrim(p_reason), ''));

  INSERT INTO public.admin_audit_logs (
    admin_id, action, target_user_id, target_table, target_id, details
  )
  VALUES (
    auth.uid(),
    CASE WHEN p_action = 'PAUSE' THEN 'pause_software_access' ELSE 'resume_software_access' END,
    p_user_id,
    'profiles',
    p_user_id,
    jsonb_build_object('software_access_status', v_status, 'reason', p_reason)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_upsert_subscription_plan(
  p_plan_id uuid DEFAULT NULL,
  p_name text DEFAULT NULL,
  p_duration_value integer DEFAULT NULL,
  p_duration_unit text DEFAULT NULL,
  p_amount numeric DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_plan_id uuid;
  v_duration_days integer;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator access is required' USING ERRCODE = '42501';
  END IF;

  IF p_duration_value IS NULL OR p_duration_value <= 0 THEN
    RAISE EXCEPTION 'Duration must be positive' USING ERRCODE = '22023';
  END IF;
  IF p_duration_unit NOT IN ('Days', 'Months', 'Years') THEN
    RAISE EXCEPTION 'Invalid duration unit' USING ERRCODE = '22023';
  END IF;
  IF p_amount IS NULL OR p_amount < 0 THEN
    RAISE EXCEPTION 'Amount must be zero or greater' USING ERRCODE = '22023';
  END IF;
  IF p_name IS NULL OR char_length(btrim(p_name)) = 0 THEN
    RAISE EXCEPTION 'Plan name is required' USING ERRCODE = '22023';
  END IF;

  v_duration_days := CASE p_duration_unit
    WHEN 'Days' THEN p_duration_value
    WHEN 'Months' THEN p_duration_value * 30
    ELSE p_duration_value * 365
  END;

  IF p_plan_id IS NULL THEN
    INSERT INTO public.subscription_plans (
      name, duration_days, duration_value, duration_unit,
      price, amount, currency, is_active, status, created_by
    )
    VALUES (
      btrim(p_name), v_duration_days, p_duration_value, p_duration_unit,
      p_amount, p_amount, 'INR', true, 'ACTIVE', auth.uid()
    )
    RETURNING id INTO v_plan_id;
  ELSE
    UPDATE public.subscription_plans
    SET name = btrim(p_name),
        duration_days = v_duration_days,
        duration_value = p_duration_value,
        duration_unit = p_duration_unit,
        price = p_amount,
        amount = p_amount,
        updated_at = now()
    WHERE id = p_plan_id
    RETURNING id INTO v_plan_id;
  END IF;

  IF v_plan_id IS NULL THEN
    RAISE EXCEPTION 'Plan not found' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.admin_audit_logs (
    admin_id, action, target_table, target_id, details
  )
  VALUES (
    auth.uid(),
    CASE WHEN p_plan_id IS NULL THEN 'create_subscription_plan' ELSE 'edit_subscription_plan' END,
    'subscription_plans',
    v_plan_id,
    jsonb_build_object(
      'name', p_name,
      'duration_value', p_duration_value,
      'duration_unit', p_duration_unit,
      'amount', p_amount
    )
  );

  RETURN v_plan_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_deactivate_subscription_plan(p_plan_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator access is required' USING ERRCODE = '42501';
  END IF;

  UPDATE public.subscription_plans
  SET is_active = false,
      status = 'INACTIVE',
      updated_at = now()
  WHERE id = p_plan_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Plan not found' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.admin_audit_logs (
    admin_id, action, target_table, target_id, details
  )
  VALUES (
    auth.uid(), 'deactivate_subscription_plan',
    'subscription_plans', p_plan_id, '{}'::jsonb
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_assign_subscription(
  p_user_id uuid,
  p_plan_id uuid
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_plan public.subscription_plans%ROWTYPE;
  v_subscription_id uuid;
  v_end_date timestamptz;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator access is required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_plan
  FROM public.subscription_plans
  WHERE id = p_plan_id
    AND is_active = true
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active plan not found' USING ERRCODE = 'P0002';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id) THEN
    RAISE EXCEPTION 'User not found' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.subscriptions
  SET subscription_status = 'expired'
  WHERE user_id = p_user_id
    AND subscription_status IN ('trialing', 'active');

  v_end_date := clock_timestamp() +
    make_interval(days => COALESCE(v_plan.duration_days, 1));

  INSERT INTO public.subscriptions (
    user_id, plan_id, plan_name, usage_limit, used_time,
    subscription_status, start_date, end_date, duration_days,
    assigned_by, payment_status
  )
  VALUES (
    p_user_id, v_plan.id, v_plan.name, 0, 0,
    'trialing', clock_timestamp(), v_end_date,
    v_plan.duration_days, auth.uid(), 'pending'
  )
  RETURNING id INTO v_subscription_id;

  INSERT INTO public.admin_audit_logs (
    admin_id, action, target_user_id, target_table, target_id, details
  )
  VALUES (
    auth.uid(), 'assign_subscription', p_user_id,
    'subscriptions', v_subscription_id,
    jsonb_build_object(
      'plan_id', v_plan.id,
      'plan_name', v_plan.name,
      'duration_days', v_plan.duration_days,
      'amount', v_plan.amount,
      'payment_status', 'pending'
    )
  );

  RETURN v_subscription_id;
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
  WHERE id = v_subscription.user_id;

  SELECT i.id INTO v_invoice_id
  FROM public.invoices i
  JOIN public.payments p ON p.id = i.payment_id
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
    format('%s %s', v_plan.duration_value, v_plan.duration_unit)
  )
  RETURNING id INTO v_payment_id;

  v_invoice_number := 'INV-' || to_char(now(), 'YYYYMMDD') || '-' || substr(replace(v_payment_id::text, '-', ''), 1, 8);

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
    jsonb_build_object('subscription_id', v_subscription.id, 'plan_id', v_plan.id)
  );

  RETURN v_invoice_id;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_software_access(uuid,text,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_upsert_subscription_plan(uuid,text,integer,text,numeric) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_deactivate_subscription_plan(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_assign_subscription(uuid,uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_get_or_create_subscription_invoice(uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.admin_set_software_access(uuid,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_upsert_subscription_plan(uuid,text,integer,text,numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_deactivate_subscription_plan(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_assign_subscription(uuid,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_or_create_subscription_invoice(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.guard_paused_software_access()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF COALESCE(auth.role(), '') = 'authenticated'
     AND NOT public.is_admin()
     AND EXISTS (
       SELECT 1
       FROM public.profiles
       WHERE id = auth.uid()
         AND software_access_status = 'PAUSED'
     ) THEN
    RAISE EXCEPTION 'Software access is paused' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS projects_guard_software_access ON public.projects;
CREATE TRIGGER projects_guard_software_access
BEFORE INSERT OR UPDATE OR DELETE ON public.projects
FOR EACH ROW EXECUTE FUNCTION public.guard_paused_software_access();

REVOKE ALL ON FUNCTION public.guard_paused_software_access() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.guard_paused_software_access() TO authenticated;

CREATE OR REPLACE FUNCTION public.start_usage_session(p_activity_description text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_subscription_id uuid;
  v_session_id uuid;
  v_started_at timestamptz := clock_timestamp();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication is required' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = v_user_id AND software_access_status = 'PAUSED'
  ) THEN
    RAISE EXCEPTION 'Software access is paused' USING ERRCODE = '42501';
  END IF;
  IF p_activity_description IS NOT NULL AND char_length(p_activity_description) > 1000 THEN
    RAISE EXCEPTION 'Activity description must be 1000 characters or fewer' USING ERRCODE = '22023';
  END IF;
  SELECT s.id INTO v_subscription_id
  FROM public.subscriptions s
  WHERE s.user_id = v_user_id
    AND s.subscription_status IN ('trialing', 'active')
    AND s.start_date <= v_started_at
    AND s.end_date > v_started_at
  ORDER BY s.start_date DESC, s.created_at DESC
  LIMIT 1
  FOR UPDATE;
  IF v_subscription_id IS NULL THEN
    RAISE EXCEPTION 'An active subscription within its calendar validity period is required' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.usage_logs (user_id, subscription_id, session_start, activity_description)
  VALUES (v_user_id, v_subscription_id, v_started_at, p_activity_description)
  RETURNING id INTO v_session_id;
  RETURN v_session_id;
END;
$$;

REVOKE ALL ON FUNCTION public.start_usage_session(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_usage_session(text) TO authenticated;

COMMIT;
