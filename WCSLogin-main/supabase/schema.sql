BEGIN;

CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  full_name text NOT NULL DEFAULT '',
  email text NOT NULL,
  role text NOT NULL DEFAULT 'user'
    CHECK (role IN ('admin', 'user')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT profiles_full_name_length CHECK (char_length(full_name) <= 200),
  CONSTRAINT profiles_email_length CHECK (char_length(email) <= 320)
);

CREATE UNIQUE INDEX profiles_email_lower_key
  ON public.profiles (lower(email));

CREATE TABLE public.admin_role_slots (
  slot_id smallint PRIMARY KEY CHECK (slot_id BETWEEN 1 AND 3),
  user_id uuid UNIQUE REFERENCES public.profiles (id) ON DELETE SET NULL
);

INSERT INTO public.admin_role_slots (slot_id)
VALUES (1), (2), (3);

CREATE TABLE public.subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  plan_name text NOT NULL CHECK (char_length(btrim(plan_name)) BETWEEN 1 AND 100),
  usage_limit integer NOT NULL CHECK (usage_limit >= 0),
  used_time integer NOT NULL DEFAULT 0 CHECK (used_time >= 0),
  remaining_time integer GENERATED ALWAYS AS (
    greatest(usage_limit - used_time, 0)
  ) STORED,
  subscription_status text NOT NULL
    CHECK (subscription_status IN ('trialing', 'active', 'past_due', 'canceled', 'expired')),
  start_date timestamptz NOT NULL DEFAULT now(),
  end_date timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT subscriptions_date_order CHECK (end_date IS NULL OR end_date >= start_date),
  CONSTRAINT subscriptions_id_user_id_key UNIQUE (id, user_id)
);

CREATE UNIQUE INDEX subscriptions_one_current_per_user
  ON public.subscriptions (user_id)
  WHERE subscription_status IN ('trialing', 'active');

CREATE INDEX subscriptions_user_created_idx
  ON public.subscriptions (user_id, created_at DESC);

CREATE TABLE public.usage_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  subscription_id uuid NOT NULL,
  session_start timestamptz NOT NULL DEFAULT now(),
  session_end timestamptz,
  duration_minutes integer NOT NULL DEFAULT 0 CHECK (duration_minutes >= 0),
  activity_description text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT usage_logs_subscription_user_fk
    FOREIGN KEY (subscription_id, user_id)
    REFERENCES public.subscriptions (id, user_id)
    ON DELETE RESTRICT,
  CONSTRAINT usage_logs_session_order
    CHECK (session_end IS NULL OR session_end >= session_start),
  CONSTRAINT usage_logs_description_length
    CHECK (activity_description IS NULL OR char_length(activity_description) <= 1000)
);

CREATE INDEX usage_logs_user_started_idx
  ON public.usage_logs (user_id, session_start DESC);

CREATE INDEX usage_logs_subscription_idx
  ON public.usage_logs (subscription_id);

CREATE UNIQUE INDEX usage_logs_one_open_session_per_user
  ON public.usage_logs (user_id)
  WHERE session_end IS NULL;

CREATE TABLE public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  amount numeric(12, 2) NOT NULL CHECK (amount >= 0),
  currency text NOT NULL DEFAULT 'INR' CHECK (currency ~ '^[A-Z]{3}$'),
  payment_status text NOT NULL
    CHECK (payment_status IN ('pending', 'succeeded', 'failed', 'refunded', 'canceled')),
  payment_method text,
  transaction_id text,
  payment_date timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payments_method_length
    CHECK (payment_method IS NULL OR char_length(payment_method) <= 100),
  CONSTRAINT payments_transaction_id_length
    CHECK (transaction_id IS NULL OR char_length(transaction_id) <= 255)
);

CREATE UNIQUE INDEX payments_transaction_id_key
  ON public.payments (transaction_id)
  WHERE transaction_id IS NOT NULL;

CREATE INDEX payments_user_date_idx
  ON public.payments (user_id, payment_date DESC);

CREATE TABLE public.projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  project_name text NOT NULL
    CHECK (char_length(btrim(project_name)) BETWEEN 1 AND 200),
  description text,
  project_status text NOT NULL DEFAULT 'draft'
    CHECK (project_status IN ('draft', 'in_progress', 'completed', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT projects_description_length
    CHECK (description IS NULL OR char_length(description) <= 10000)
);

CREATE INDEX projects_user_updated_idx
  ON public.projects (user_id, updated_at DESC);

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER profiles_set_updated_at
BEFORE UPDATE ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER projects_set_updated_at
BEFORE UPDATE ON public.projects
FOR EACH ROW
EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.guard_profile_role_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.role IS DISTINCT FROM OLD.role
     AND COALESCE(auth.role(), '') <> 'service_role'
     AND session_user NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'Profile roles may only be changed by a trusted administrator'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER profiles_guard_role_change
BEFORE UPDATE OF role ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.guard_profile_role_change();

CREATE OR REPLACE FUNCTION public.sync_admin_role_slot()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_slot_id smallint;
  v_needs_slot boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_needs_slot := NEW.role = 'admin';
  ELSIF OLD.role IS DISTINCT FROM NEW.role AND NEW.role = 'admin' THEN
    v_needs_slot := true;
  ELSIF OLD.role = 'admin' AND NEW.role <> 'admin' THEN
    UPDATE public.admin_role_slots
    SET user_id = NULL
    WHERE user_id = OLD.id;
  END IF;

  IF v_needs_slot THEN
    SELECT s.slot_id
    INTO v_slot_id
    FROM public.admin_role_slots AS s
    WHERE s.user_id IS NULL
    ORDER BY s.slot_id
    LIMIT 1
    FOR UPDATE;

    IF v_slot_id IS NULL THEN
      RAISE EXCEPTION 'At most three profiles may have the admin role'
        USING ERRCODE = '23514';
    END IF;

    UPDATE public.admin_role_slots
    SET user_id = NEW.id
    WHERE slot_id = v_slot_id;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER profiles_sync_admin_role_slot
AFTER INSERT OR UPDATE ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.sync_admin_role_slot();

CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_full_name text;
BEGIN
  v_full_name := left(
    COALESCE(btrim(NEW.raw_user_meta_data ->> 'full_name'), ''),
    200
  );

  INSERT INTO public.profiles (id, full_name, email)
  VALUES (NEW.id, v_full_name, NEW.email);

  RETURN NEW;
END;
$$;

CREATE TRIGGER on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW
EXECUTE FUNCTION public.handle_new_auth_user();

CREATE OR REPLACE FUNCTION public.sync_auth_user_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.email IS DISTINCT FROM OLD.email THEN
    UPDATE public.profiles
    SET email = NEW.email
    WHERE id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER on_auth_user_email_updated
AFTER UPDATE OF email ON auth.users
FOR EACH ROW
EXECUTE FUNCTION public.sync_auth_user_email();

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles AS p
    WHERE p.id = (SELECT auth.uid())
      AND p.role = 'admin'
  );
$$;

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

  IF p_activity_description IS NOT NULL
     AND char_length(p_activity_description) > 1000 THEN
    RAISE EXCEPTION 'Activity description must be 1000 characters or fewer'
      USING ERRCODE = '22001';
  END IF;

  SELECT s.id
  INTO v_subscription_id
  FROM public.subscriptions AS s
  WHERE s.user_id = v_user_id
    AND s.subscription_status IN ('trialing', 'active')
    AND s.start_date <= v_started_at
    AND s.end_date > v_started_at
  ORDER BY s.start_date DESC, s.created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF v_subscription_id IS NULL THEN
    RAISE EXCEPTION 'An active subscription within its calendar validity period is required'
      USING ERRCODE = '55000';
  END IF;

  INSERT INTO public.usage_logs (
    user_id,
    subscription_id,
    session_start,
    activity_description
  )
  VALUES (
    v_user_id,
    v_subscription_id,
    v_started_at,
    p_activity_description
  )
  RETURNING id INTO v_session_id;

  RETURN v_session_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.end_usage_session(p_session_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_session public.usage_logs%ROWTYPE;
  v_finished_at timestamptz := clock_timestamp();
  v_duration_minutes integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication is required' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_session
  FROM public.usage_logs AS ul
  WHERE ul.id = p_session_id
    AND ul.user_id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Usage session not found' USING ERRCODE = '42501';
  END IF;

  IF v_session.session_end IS NOT NULL THEN
    RAISE EXCEPTION 'Usage session is already closed' USING ERRCODE = '55000';
  END IF;

  v_duration_minutes := greatest(
    0,
    ceil(extract(epoch FROM (v_finished_at - v_session.session_start)) / 60)::integer
  );

  UPDATE public.usage_logs
  SET session_end = v_finished_at,
      duration_minutes = v_duration_minutes
  WHERE id = v_session.id;

  UPDATE public.subscriptions
  SET used_time = used_time + v_duration_minutes
  WHERE id = v_session.subscription_id
    AND user_id = v_user_id;

  RETURN v_duration_minutes;
END;
$$;

REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_profile_role_change() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.sync_admin_role_slot() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.handle_new_auth_user() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.sync_auth_user_email() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.start_usage_session(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.end_usage_session(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.start_usage_session(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.end_usage_session(uuid) TO authenticated;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_role_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usage_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  public.profiles,
  public.admin_role_slots,
  public.subscriptions,
  public.usage_logs,
  public.payments,
  public.projects
FROM anon, authenticated;

REVOKE ALL ON TABLE public.admin_role_slots FROM PUBLIC, service_role;

GRANT SELECT ON TABLE
  public.profiles,
  public.subscriptions,
  public.usage_logs,
  public.payments,
  public.projects
TO authenticated;

GRANT UPDATE (full_name) ON public.profiles TO authenticated;

GRANT INSERT (user_id, project_name, description, project_status),
      UPDATE (project_name, description, project_status),
      DELETE ON public.projects TO authenticated;

GRANT ALL ON TABLE
  public.profiles,
  public.subscriptions,
  public.usage_logs,
  public.payments,
  public.projects
TO service_role;

CREATE POLICY profiles_read_self_or_admin
ON public.profiles
FOR SELECT
TO authenticated
USING (id = (SELECT auth.uid()) OR (SELECT public.is_admin()));

CREATE POLICY profiles_update_self
ON public.profiles
FOR UPDATE
TO authenticated
USING (id = (SELECT auth.uid()))
WITH CHECK (id = (SELECT auth.uid()));

CREATE POLICY subscriptions_read_owner_or_admin
ON public.subscriptions
FOR SELECT
TO authenticated
USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin()));

CREATE POLICY usage_logs_read_owner_or_admin
ON public.usage_logs
FOR SELECT
TO authenticated
USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin()));

CREATE POLICY payments_read_owner_or_admin
ON public.payments
FOR SELECT
TO authenticated
USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin()));

CREATE POLICY projects_read_owner_or_admin
ON public.projects
FOR SELECT
TO authenticated
USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin()));

CREATE POLICY projects_insert_owner
ON public.projects
FOR INSERT
TO authenticated
WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY projects_update_owner
ON public.projects
FOR UPDATE
TO authenticated
USING (user_id = (SELECT auth.uid()))
WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY projects_delete_owner
ON public.projects
FOR DELETE
TO authenticated
USING (user_id = (SELECT auth.uid()));

INSERT INTO public.profiles (id, full_name, email)
SELECT
  u.id,
  left(COALESCE(btrim(u.raw_user_meta_data ->> 'full_name'), ''), 200),
  u.email
FROM auth.users AS u
WHERE u.email IS NOT NULL
ON CONFLICT (id) DO NOTHING;

COMMIT;
