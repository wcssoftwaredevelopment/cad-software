BEGIN;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS phone_number text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'profiles_phone_number_length'
      AND conrelid = 'public.profiles'::regclass
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_phone_number_length
      CHECK (phone_number IS NULL OR char_length(phone_number) <= 40);
  END IF;
END;
$$;

ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS project_type text NOT NULL DEFAULT 'Garment Pattern',
  ADD COLUMN IF NOT EXISTS preview_path text,
  ADD COLUMN IF NOT EXISTS file_path text,
  ADD COLUMN IF NOT EXISTS last_saved_at timestamptz;

ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS plan_id uuid,
  ADD COLUMN IF NOT EXISTS duration_days integer;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'subscriptions_duration_days'
      AND conrelid = 'public.subscriptions'::regclass
  ) THEN
    ALTER TABLE public.subscriptions
      ADD CONSTRAINT subscriptions_duration_days
      CHECK (duration_days IS NULL OR duration_days > 0);
  END IF;
END;
$$;

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS subscription_id uuid,
  ADD COLUMN IF NOT EXISTS transaction_reference text,
  ADD COLUMN IF NOT EXISTS subscription_period text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'payments_subscription_fk'
      AND conrelid = 'public.payments'::regclass
  ) THEN
    ALTER TABLE public.payments
      ADD CONSTRAINT payments_subscription_fk
      FOREIGN KEY (subscription_id)
      REFERENCES public.subscriptions (id)
      ON DELETE SET NULL;
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.subscription_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  duration_days integer NOT NULL CHECK (duration_days > 0),
  price numeric(12,2) NOT NULL CHECK (price >= 0),
  currency text NOT NULL DEFAULT 'INR' CHECK (currency ~ '^[A-Z]{3}$'),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'subscriptions_plan_fk'
      AND conrelid = 'public.subscriptions'::regclass
  ) THEN
    ALTER TABLE public.subscriptions
      ADD CONSTRAINT subscriptions_plan_fk
      FOREIGN KEY (plan_id)
      REFERENCES public.subscription_plans (id)
      ON DELETE SET NULL;
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.user_login_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  session_key text NOT NULL,
  device_name text,
  device_type text,
  operating_system text,
  browser text,
  ip_address text,
  login_at timestamptz NOT NULL DEFAULT now(),
  last_active_at timestamptz NOT NULL DEFAULT now(),
  logout_at timestamptz,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'expired', 'revoked', 'logged_out')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, session_key)
);

CREATE INDEX IF NOT EXISTS user_login_sessions_user_active_idx
  ON public.user_login_sessions (user_id, status, last_active_at DESC);

CREATE TABLE IF NOT EXISTS public.invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL UNIQUE REFERENCES public.payments (id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  invoice_number text NOT NULL UNIQUE,
  purchased_product text NOT NULL,
  purchase_date timestamptz NOT NULL,
  customer_name text NOT NULL,
  customer_email text NOT NULL,
  billing_amount numeric(12,2) NOT NULL CHECK (billing_amount >= 0),
  tax_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
  total_amount numeric(12,2) NOT NULL CHECK (total_amount >= 0),
  payment_status text NOT NULL,
  pdf_path text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS invoices_user_created_idx
  ON public.invoices (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id uuid NOT NULL REFERENCES public.profiles (id),
  action text NOT NULL,
  target_user_id uuid,
  target_table text,
  target_id uuid,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS admin_audit_logs_created_idx
  ON public.admin_audit_logs (created_at DESC);

DROP TRIGGER IF EXISTS subscription_plans_set_updated_at ON public.subscription_plans;
CREATE TRIGGER subscription_plans_set_updated_at
BEFORE UPDATE ON public.subscription_plans
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS user_login_sessions_set_updated_at ON public.user_login_sessions;
CREATE TRIGGER user_login_sessions_set_updated_at
BEFORE UPDATE ON public.user_login_sessions
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.sync_profile_phone_from_auth()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.profiles
  SET phone_number = NULLIF(btrim(NEW.raw_user_meta_data ->> 'mobile_number'), '')
  WHERE id = NEW.id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_phone_updated ON auth.users;
CREATE TRIGGER on_auth_user_phone_updated
AFTER INSERT OR UPDATE ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.sync_profile_phone_from_auth();

UPDATE public.profiles AS p
SET phone_number = NULLIF(btrim(u.raw_user_meta_data ->> 'mobile_number'), '')
FROM auth.users AS u
WHERE u.id = p.id;

ALTER TABLE public.subscription_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_login_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  public.subscription_plans,
  public.user_login_sessions,
  public.invoices,
  public.admin_audit_logs
FROM anon, authenticated;

GRANT SELECT ON public.subscription_plans TO authenticated;
GRANT SELECT ON public.user_login_sessions TO authenticated;
GRANT SELECT ON public.invoices TO authenticated;
GRANT UPDATE (phone_number) ON public.profiles TO authenticated;

DROP POLICY IF EXISTS subscription_plans_read ON public.subscription_plans;
CREATE POLICY subscription_plans_read
ON public.subscription_plans FOR SELECT TO authenticated
USING (is_active OR public.is_admin());

DROP POLICY IF EXISTS login_sessions_owner_or_admin ON public.user_login_sessions;
CREATE POLICY login_sessions_owner_or_admin
ON public.user_login_sessions FOR SELECT TO authenticated
USING (user_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS invoices_owner_or_admin ON public.invoices;
CREATE POLICY invoices_owner_or_admin
ON public.invoices FOR SELECT TO authenticated
USING (user_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS audit_admin_only ON public.admin_audit_logs;
CREATE POLICY audit_admin_only
ON public.admin_audit_logs FOR SELECT TO authenticated
USING (public.is_admin());

CREATE OR REPLACE FUNCTION public.record_login_session(
  p_session_key text,
  p_device_name text DEFAULT NULL,
  p_device_type text DEFAULT NULL,
  p_operating_system text DEFAULT NULL,
  p_browser text DEFAULT NULL,
  p_ip_address text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication is required' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.user_login_sessions (
    user_id, session_key, device_name, device_type, operating_system, browser, ip_address
  )
  VALUES (
    v_user_id, p_session_key, p_device_name, p_device_type, p_operating_system, p_browser, p_ip_address
  )
  ON CONFLICT (user_id, session_key) DO UPDATE
  SET device_name = EXCLUDED.device_name,
      device_type = EXCLUDED.device_type,
      operating_system = EXCLUDED.operating_system,
      browser = EXCLUDED.browser,
      ip_address = COALESCE(EXCLUDED.ip_address, public.user_login_sessions.ip_address),
      last_active_at = now(),
      logout_at = NULL,
      status = 'active'
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.end_login_session(p_session_key text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.user_login_sessions
  SET status = 'logged_out',
      logout_at = now(),
      last_active_at = now()
  WHERE user_id = auth.uid()
    AND session_key = p_session_key;
END;
$$;

CREATE OR REPLACE FUNCTION public.touch_login_session(p_session_key text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.user_login_sessions
  SET last_active_at = now(),
      updated_at = now()
  WHERE user_id = auth.uid()
    AND session_key = p_session_key
    AND status = 'active';
END;
$$;

REVOKE ALL ON FUNCTION public.record_login_session(text,text,text,text,text,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.end_login_session(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.touch_login_session(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_login_session(text,text,text,text,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.end_login_session(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.touch_login_session(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_update_profile(
  p_user_id uuid,
  p_full_name text DEFAULT NULL,
  p_phone_number text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator access is required' USING ERRCODE = '42501';
  END IF;
  IF p_full_name IS NOT NULL AND char_length(btrim(p_full_name)) > 200 THEN
    RAISE EXCEPTION 'Full name is too long' USING ERRCODE = '22023';
  END IF;
  IF p_phone_number IS NOT NULL AND char_length(btrim(p_phone_number)) > 40 THEN
    RAISE EXCEPTION 'Phone number is too long' USING ERRCODE = '22023';
  END IF;

  UPDATE public.profiles
  SET full_name = COALESCE(btrim(p_full_name), full_name),
      phone_number = CASE WHEN p_phone_number IS NULL THEN phone_number ELSE NULLIF(btrim(p_phone_number), '') END
  WHERE id = p_user_id;

  INSERT INTO public.admin_audit_logs (admin_id, action, target_user_id, target_table, target_id, details)
  VALUES (auth.uid(), 'update_profile', p_user_id, 'profiles', p_user_id,
          jsonb_build_object('full_name', p_full_name, 'phone_number', p_phone_number));
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_update_project(
  p_project_id uuid,
  p_project_status text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_user_id uuid;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator access is required' USING ERRCODE = '42501';
  END IF;
  IF p_project_status NOT IN ('draft', 'in_progress', 'completed', 'archived') THEN
    RAISE EXCEPTION 'Invalid project status' USING ERRCODE = '22023';
  END IF;
  UPDATE public.projects
  SET project_status = p_project_status
  WHERE id = p_project_id
  RETURNING user_id INTO v_user_id;
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Project not found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.admin_audit_logs (admin_id, action, target_user_id, target_table, target_id, details)
  VALUES (auth.uid(), 'update_project_status', v_user_id, 'projects', p_project_id,
          jsonb_build_object('project_status', p_project_status));
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_update_subscription(
  p_subscription_id uuid,
  p_status text,
  p_end_date timestamptz DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_user_id uuid;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator access is required' USING ERRCODE = '42501';
  END IF;
  IF p_status NOT IN ('trialing', 'active', 'past_due', 'canceled', 'expired') THEN
    RAISE EXCEPTION 'Invalid subscription status' USING ERRCODE = '22023';
  END IF;
  UPDATE public.subscriptions
  SET subscription_status = p_status,
      end_date = p_end_date
  WHERE id = p_subscription_id
  RETURNING user_id INTO v_user_id;
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Subscription not found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.admin_audit_logs (admin_id, action, target_user_id, target_table, target_id, details)
  VALUES (auth.uid(), 'update_subscription', v_user_id, 'subscriptions', p_subscription_id,
          jsonb_build_object('subscription_status', p_status, 'end_date', p_end_date));
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_revoke_login_session(p_session_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_user_id uuid;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator access is required' USING ERRCODE = '42501';
  END IF;
  UPDATE public.user_login_sessions
  SET status = 'revoked',
      logout_at = now(),
      last_active_at = now()
  WHERE id = p_session_id
  RETURNING user_id INTO v_user_id;
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Session not found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.admin_audit_logs (admin_id, action, target_user_id, target_table, target_id, details)
  VALUES (auth.uid(), 'revoke_login_session', v_user_id, 'user_login_sessions', p_session_id, '{}'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_update_profile(uuid,text,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_update_project(uuid,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_update_subscription(uuid,text,timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_revoke_login_session(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_profile(uuid,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_project(uuid,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_subscription(uuid,text,timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_revoke_login_session(uuid) TO authenticated;

COMMIT;
