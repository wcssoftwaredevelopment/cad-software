-- Apply after admin_platform_extension.sql, manual_subscription_payment_confirmation.sql,
-- and account_approval_workflow.sql.
-- This migration changes authorization and usage-session RPC logic only; it does not
-- update existing subscription, payment, usage, or history rows.
BEGIN;

DROP TRIGGER IF EXISTS subscriptions_activate_confirmed_entitlement
  ON public.subscriptions;
DROP FUNCTION IF EXISTS public.activate_confirmed_subscription_entitlement();

CREATE OR REPLACE FUNCTION public.current_calendar_subscription_id()
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_now timestamptz := clock_timestamp();
  v_subscription_id uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication is required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.is_approved_user()
     OR NOT EXISTS (
       SELECT 1
       FROM public.profiles AS p
       WHERE p.id = v_user_id
         AND p.role = 'user'
         AND p.software_access_status = 'ACTIVE'
     ) THEN
    RAISE EXCEPTION 'This account is not authorized to use the CAD workspace'
      USING ERRCODE = '42501';
  END IF;

  -- Active/trialing statuses are controlled by Admin-only subscription RPCs.
  SELECT s.id
  INTO v_subscription_id
  FROM public.subscriptions AS s
  WHERE s.user_id = v_user_id
    AND s.subscription_status IN ('active', 'trialing')
    AND s.start_date <= v_now
    AND s.end_date IS NOT NULL
    AND s.end_date > v_now
  ORDER BY s.start_date DESC, s.created_at DESC
  LIMIT 1
  FOR UPDATE;

  RETURN v_subscription_id;
END;
$$;

REVOKE ALL ON FUNCTION public.current_calendar_subscription_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_calendar_subscription_id() TO authenticated;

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
  v_started_at timestamptz;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication is required' USING ERRCODE = '42501';
  END IF;

  IF p_activity_description IS NOT NULL
     AND char_length(p_activity_description) > 1000 THEN
    RAISE EXCEPTION 'Activity description must be 1000 characters or fewer'
      USING ERRCODE = '22023';
  END IF;

  -- Serialize starts for this user so retries cannot race the one-open-session index.
  PERFORM p.id
  FROM public.profiles AS p
  WHERE p.id = v_user_id
  FOR UPDATE;

  v_subscription_id := public.current_calendar_subscription_id();
  IF v_subscription_id IS NULL THEN
    RAISE EXCEPTION 'An active subscription within its calendar validity period is required'
      USING ERRCODE = '55000';
  END IF;

  v_started_at := clock_timestamp();
  IF NOT EXISTS (
    SELECT 1
    FROM public.subscriptions AS s
    WHERE s.id = v_subscription_id
      AND s.user_id = v_user_id
      AND s.start_date <= v_started_at
      AND s.end_date > v_started_at
  ) THEN
    RAISE EXCEPTION 'An active subscription within its calendar validity period is required'
      USING ERRCODE = '55000';
  END IF;

  -- Reuse the existing open record; this makes retries and session restoration idempotent.
  SELECT ul.id
  INTO v_session_id
  FROM public.usage_logs AS ul
  WHERE ul.user_id = v_user_id
    AND ul.session_end IS NULL
  FOR UPDATE;

  IF v_session_id IS NOT NULL THEN
    RETURN v_session_id;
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

REVOKE ALL ON FUNCTION public.start_usage_session(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_usage_session(text) TO authenticated;

COMMIT;
