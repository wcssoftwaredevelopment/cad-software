-- Apply after the schema, profile/dashboard/billing extensions, and manual
-- payment confirmation. user_billing_documents.sql depends on this workflow.
BEGIN;

CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS supabase_vault WITH SCHEMA vault;

DO $$
DECLARE
  v_approval_column_exists boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'profiles'
      AND column_name = 'approval_status'
  ) INTO v_approval_column_exists;

  ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS approval_status text NOT NULL DEFAULT 'PENDING',
    ADD COLUMN IF NOT EXISTS approved_by uuid REFERENCES public.profiles (id),
    ADD COLUMN IF NOT EXISTS approved_at timestamptz,
    ADD COLUMN IF NOT EXISTS rejected_by uuid REFERENCES public.profiles (id),
    ADD COLUMN IF NOT EXISTS rejected_at timestamptz,
    ADD COLUMN IF NOT EXISTS email_confirmed_at timestamptz;

  IF NOT v_approval_column_exists THEN
    UPDATE public.profiles
    SET approval_status = 'APPROVED',
        approved_at = COALESCE(approved_at, created_at)
    WHERE approval_status = 'PENDING';
  END IF;

  UPDATE public.profiles
  SET approval_status = 'APPROVED',
      approved_at = COALESCE(approved_at, created_at)
  WHERE role = 'admin'
    AND approval_status = 'PENDING';
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'profiles_approval_status_check'
      AND conrelid = 'public.profiles'::regclass
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_approval_status_check
      CHECK (approval_status IN ('PENDING', 'APPROVED', 'REJECTED'));
  END IF;
END;
$$;

UPDATE public.profiles AS p
SET email_confirmed_at = u.confirmed_at
FROM auth.users AS u
WHERE u.id = p.id
  AND p.email_confirmed_at IS DISTINCT FROM u.confirmed_at;

CREATE TABLE IF NOT EXISTS public.account_email_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  event_type text NOT NULL
    CHECK (event_type IN ('registration', 'approved', 'rejected')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  delivery_status text NOT NULL DEFAULT 'pending'
    CHECK (delivery_status IN ('pending', 'processing', 'delivered', 'failed')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz
);

CREATE INDEX IF NOT EXISTS account_email_outbox_pending_idx
  ON public.account_email_outbox (created_at)
  WHERE delivery_status IN ('pending', 'failed');

CREATE UNIQUE INDEX IF NOT EXISTS account_email_outbox_registration_once_idx
  ON public.account_email_outbox (user_id)
  WHERE event_type = 'registration';

ALTER TABLE public.account_email_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.account_email_outbox FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.account_email_outbox TO service_role;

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
      AND p.approval_status = 'APPROVED'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_approved_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles AS p
    JOIN auth.users AS u ON u.id = p.id
    WHERE p.id = (SELECT auth.uid())
      AND p.approval_status = 'APPROVED'
      AND u.confirmed_at IS NOT NULL
  );
$$;

CREATE OR REPLACE FUNCTION public.guard_profile_approval_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF ROW(
    NEW.approval_status, NEW.approved_by, NEW.approved_at, NEW.rejected_by, NEW.rejected_at
  ) IS DISTINCT FROM ROW(
    OLD.approval_status, OLD.approved_by, OLD.approved_at, OLD.rejected_by, OLD.rejected_at
  ) AND COALESCE(auth.role(), '') <> 'service_role'
    AND session_user NOT IN ('postgres', 'supabase_admin')
    AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only an authorized administrator can change account approval'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_guard_approval_change ON public.profiles;
CREATE TRIGGER profiles_guard_approval_change
BEFORE UPDATE OF approval_status, approved_by, approved_at, rejected_by, rejected_at
ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.guard_profile_approval_change();

CREATE OR REPLACE FUNCTION public.sync_auth_user_confirmation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.profiles
  SET email_confirmed_at = NEW.confirmed_at
  WHERE id = NEW.id
    AND email_confirmed_at IS DISTINCT FROM NEW.confirmed_at;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_confirmation_synced ON auth.users;
CREATE TRIGGER on_auth_user_confirmation_synced
AFTER INSERT OR UPDATE OF confirmed_at ON auth.users
FOR EACH ROW
EXECUTE FUNCTION public.sync_auth_user_confirmation();

CREATE OR REPLACE FUNCTION public.queue_registration_email_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_notification_id uuid;
  v_function_url text;
  v_api_key text;
  v_webhook_secret text;
  v_request_id bigint;
  v_profile public.profiles%ROWTYPE;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = NEW.id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cannot notify Admin because the registered user profile is missing'
      USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.account_email_outbox (user_id, event_type, payload)
  VALUES (
    NEW.id,
    'registration',
    pg_catalog.jsonb_build_object(
      'full_name', COALESCE(NULLIF(v_profile.full_name, ''), NEW.raw_user_meta_data ->> 'full_name'),
      'email', NEW.email,
      'company_name', COALESCE(v_profile.company_name, NEW.raw_user_meta_data ->> 'company_name'),
      'phone_number', COALESCE(v_profile.phone_number, NEW.raw_user_meta_data ->> 'mobile_number'),
      'country', COALESCE(v_profile.country, NEW.raw_user_meta_data ->> 'country'),
      'city', COALESCE(v_profile.city, NEW.raw_user_meta_data ->> 'city'),
      'registered_at', NEW.created_at,
      'email_verification_status',
        CASE WHEN NEW.confirmed_at IS NULL THEN 'NOT_VERIFIED' ELSE 'VERIFIED' END,
      'approval_status', v_profile.approval_status
    )
  )
  ON CONFLICT (user_id) WHERE event_type = 'registration' DO NOTHING
  RETURNING id INTO v_notification_id;

  IF v_notification_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT s.decrypted_secret
  INTO v_function_url
  FROM vault.decrypted_secrets AS s
  WHERE s.name = 'account_notification_function_url';

  SELECT s.decrypted_secret
  INTO v_webhook_secret
  FROM vault.decrypted_secrets AS s
  WHERE s.name = 'account_notification_webhook_secret';

  SELECT s.decrypted_secret
  INTO v_api_key
  FROM vault.decrypted_secrets AS s
  WHERE s.name = 'account_notification_api_key';

  IF NULLIF(v_function_url, '') IS NULL
     OR NULLIF(v_api_key, '') IS NULL
     OR NULLIF(v_webhook_secret, '') IS NULL THEN
    RAISE WARNING 'Admin registration email is queued, but its Edge Function URL or webhook credentials are not configured.';
    RETURN NEW;
  END IF;

  BEGIN
    v_request_id := net.http_post(
      url := v_function_url,
      headers := pg_catalog.jsonb_build_object(
        'Content-Type', 'application/json',
        'apikey', v_api_key,
        'x-garmentcad-notification-secret', v_webhook_secret
      ),
      body := pg_catalog.jsonb_build_object(
        'action', 'registration_notice',
        'userId', NEW.id
      ),
      timeout_milliseconds := 10000
    );
    RAISE LOG 'Scheduled account registration email webhook request %', v_request_id;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'Could not schedule admin registration email for user %: %',
      NEW.id, SQLERRM;
  END;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_registration_notification ON auth.users;
CREATE TRIGGER on_auth_user_registration_notification
AFTER INSERT ON auth.users
FOR EACH ROW
EXECUTE FUNCTION public.queue_registration_email_notification();

INSERT INTO public.account_email_outbox (user_id, event_type, payload)
SELECT
  p.id,
  'registration',
  pg_catalog.jsonb_build_object(
    'full_name', p.full_name,
    'email', p.email,
    'company_name', p.company_name,
    'phone_number', p.phone_number,
    'country', p.country,
    'city', p.city,
    'registered_at', u.created_at,
    'email_verification_status',
      CASE WHEN u.confirmed_at IS NULL THEN 'NOT_VERIFIED' ELSE 'VERIFIED' END,
    'approval_status', p.approval_status
  )
FROM public.profiles AS p
JOIN auth.users AS u ON u.id = p.id
WHERE p.role = 'user'
  AND p.approval_status = 'PENDING'
ON CONFLICT (user_id) WHERE event_type = 'registration' DO NOTHING;

DO $$
DECLARE
  v_function_url text;
  v_api_key text;
  v_webhook_secret text;
  v_user_id uuid;
  v_request_id bigint;
BEGIN
  SELECT s.decrypted_secret INTO v_function_url
  FROM vault.decrypted_secrets AS s
  WHERE s.name = 'account_notification_function_url';

  SELECT s.decrypted_secret INTO v_api_key
  FROM vault.decrypted_secrets AS s
  WHERE s.name = 'account_notification_api_key';

  SELECT s.decrypted_secret INTO v_webhook_secret
  FROM vault.decrypted_secrets AS s
  WHERE s.name = 'account_notification_webhook_secret';

  IF NULLIF(v_function_url, '') IS NULL
     OR NULLIF(v_api_key, '') IS NULL
     OR NULLIF(v_webhook_secret, '') IS NULL THEN
    RAISE WARNING 'Pending Admin registration emails were not dispatched because the Edge Function URL or webhook credentials are not configured.';
    RETURN;
  END IF;

  FOR v_user_id IN
    SELECT n.user_id
    FROM public.account_email_outbox AS n
    JOIN public.profiles AS p ON p.id = n.user_id
    WHERE n.event_type = 'registration'
      AND n.attempt_count < 5
      AND (
        n.delivery_status IN ('pending', 'failed')
        OR (
          n.delivery_status = 'processing'
          AND n.updated_at < now() - interval '10 minutes'
        )
      )
      AND p.role = 'user'
      AND p.approval_status = 'PENDING'
  LOOP
    BEGIN
      v_request_id := net.http_post(
        url := v_function_url,
        headers := pg_catalog.jsonb_build_object(
          'Content-Type', 'application/json',
          'apikey', v_api_key,
          'x-garmentcad-notification-secret', v_webhook_secret
        ),
        body := pg_catalog.jsonb_build_object(
          'action', 'registration_notice',
          'userId', v_user_id
        ),
        timeout_milliseconds := 10000
      );
      RAISE LOG 'Scheduled pending account registration email webhook request %', v_request_id;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'Could not schedule pending admin registration email for user %: %',
        v_user_id, SQLERRM;
    END;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_account_approval(
  p_user_id uuid,
  p_status text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_event_type text;
  v_notification_id uuid;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator access is required' USING ERRCODE = '42501';
  END IF;
  IF p_user_id IS NULL OR p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Administrators cannot approve or reject their own account'
      USING ERRCODE = '42501';
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('APPROVED', 'REJECTED') THEN
    RAISE EXCEPTION 'Approval status must be APPROVED or REJECTED'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'User profile not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_profile.role <> 'user' THEN
    RAISE EXCEPTION 'Only user accounts can be approved or rejected'
      USING ERRCODE = '42501';
  END IF;
  IF v_profile.approval_status = p_status THEN
    RETURN NULL;
  END IF;

  v_event_type := CASE WHEN p_status = 'APPROVED' THEN 'approved' ELSE 'rejected' END;

  UPDATE public.profiles
  SET approval_status = p_status,
      approved_by = CASE WHEN p_status = 'APPROVED' THEN auth.uid() ELSE NULL END,
      approved_at = CASE WHEN p_status = 'APPROVED' THEN now() ELSE NULL END,
      rejected_by = CASE WHEN p_status = 'REJECTED' THEN auth.uid() ELSE NULL END,
      rejected_at = CASE WHEN p_status = 'REJECTED' THEN now() ELSE NULL END
  WHERE id = p_user_id;

  INSERT INTO public.account_email_outbox (user_id, event_type, payload)
  VALUES (
    p_user_id,
    v_event_type,
    pg_catalog.jsonb_build_object(
      'full_name', v_profile.full_name,
      'email', v_profile.email,
      'approval_status', p_status
    )
  )
  RETURNING id INTO v_notification_id;

  RETURN v_notification_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_account_email_notification(
  p_notification_id uuid DEFAULT NULL,
  p_user_id uuid DEFAULT NULL,
  p_event_type text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_notification public.account_email_outbox%ROWTYPE;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role access is required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_notification
  FROM public.account_email_outbox AS n
  WHERE (p_notification_id IS NULL OR n.id = p_notification_id)
    AND (p_user_id IS NULL OR n.user_id = p_user_id)
    AND (p_event_type IS NULL OR n.event_type = p_event_type)
    AND n.attempt_count < 5
    AND (
      n.delivery_status IN ('pending', 'failed')
      OR (n.delivery_status = 'processing' AND n.updated_at < now() - interval '10 minutes')
    )
  ORDER BY n.created_at
  LIMIT 1
  FOR UPDATE SKIP LOCKED;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  UPDATE public.account_email_outbox
  SET delivery_status = 'processing',
      attempt_count = attempt_count + 1,
      last_error = NULL,
      updated_at = now()
  WHERE id = v_notification.id
  RETURNING * INTO v_notification;

  RETURN pg_catalog.to_jsonb(v_notification);
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_account_email_notification(
  p_notification_id uuid,
  p_delivered boolean,
  p_error text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role access is required' USING ERRCODE = '42501';
  END IF;
  IF p_delivered IS NULL THEN
    RAISE EXCEPTION 'Delivery result is required' USING ERRCODE = '22023';
  END IF;

  UPDATE public.account_email_outbox
  SET delivery_status = CASE
        WHEN p_delivered THEN 'delivered'
        WHEN attempt_count >= 5 THEN 'failed'
        ELSE 'pending'
      END,
      last_error = CASE WHEN p_delivered THEN NULL ELSE left(COALESCE(p_error, 'Delivery failed'), 1000) END,
      delivered_at = CASE WHEN p_delivered THEN now() ELSE NULL END,
      updated_at = now()
  WHERE id = p_notification_id
    AND delivery_status = 'processing';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Email notification is not currently being delivered'
      USING ERRCODE = 'P0002';
  END IF;
END;
$$;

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
  IF v_user_id IS NULL OR NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'A confirmed email and approved account are required'
      USING ERRCODE = '42501';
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

CREATE OR REPLACE FUNCTION public.guard_approved_account_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF COALESCE(auth.role(), '') = 'authenticated'
     AND NOT public.is_approved_user() THEN
    RAISE EXCEPTION 'A confirmed email and approved account are required'
      USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS projects_require_approved_account ON public.projects;
CREATE TRIGGER projects_require_approved_account
BEFORE INSERT OR UPDATE OR DELETE ON public.projects
FOR EACH ROW EXECUTE FUNCTION public.guard_approved_account_write();

DROP TRIGGER IF EXISTS usage_logs_require_approved_account ON public.usage_logs;
CREATE TRIGGER usage_logs_require_approved_account
BEFORE INSERT OR UPDATE OR DELETE ON public.usage_logs
FOR EACH ROW EXECUTE FUNCTION public.guard_approved_account_write();

DROP POLICY IF EXISTS profiles_update_self ON public.profiles;
CREATE POLICY profiles_update_self
ON public.profiles FOR UPDATE TO authenticated
USING (id = (SELECT auth.uid()) AND (SELECT public.is_approved_user()))
WITH CHECK (id = (SELECT auth.uid()) AND (SELECT public.is_approved_user()));

DROP POLICY IF EXISTS subscriptions_read_owner_or_admin ON public.subscriptions;
DROP POLICY IF EXISTS subscriptions_read_confirmed_owner_or_admin ON public.subscriptions;
DROP POLICY IF EXISTS subscriptions_read_approved_owner_or_admin ON public.subscriptions;
CREATE POLICY subscriptions_read_approved_owner_or_admin
ON public.subscriptions FOR SELECT TO authenticated
USING (
  (SELECT public.is_admin())
  OR (
    user_id = (SELECT auth.uid())
    AND (SELECT public.is_approved_user())
  )
);

DROP POLICY IF EXISTS usage_logs_read_owner_or_admin ON public.usage_logs;
DROP POLICY IF EXISTS usage_logs_read_approved_owner_or_admin ON public.usage_logs;
CREATE POLICY usage_logs_read_approved_owner_or_admin
ON public.usage_logs FOR SELECT TO authenticated
USING (
  (SELECT public.is_admin())
  OR (
    user_id = (SELECT auth.uid())
    AND (SELECT public.is_approved_user())
  )
);

DROP POLICY IF EXISTS payments_read_owner_or_admin ON public.payments;
DROP POLICY IF EXISTS payments_read_owner_confirmed_or_admin ON public.payments;
DROP POLICY IF EXISTS payments_read_approved_owner_or_admin ON public.payments;
CREATE POLICY payments_read_approved_owner_or_admin
ON public.payments FOR SELECT TO authenticated
USING (
  (SELECT public.is_admin())
  OR (
    user_id = (SELECT auth.uid())
    AND (SELECT public.is_approved_user())
  )
);

DROP POLICY IF EXISTS projects_read_owner_or_admin ON public.projects;
DROP POLICY IF EXISTS projects_read_approved_owner_or_admin ON public.projects;
CREATE POLICY projects_read_approved_owner_or_admin
ON public.projects FOR SELECT TO authenticated
USING (
  (SELECT public.is_admin())
  OR (
    user_id = (SELECT auth.uid())
    AND (SELECT public.is_approved_user())
  )
);

DROP POLICY IF EXISTS projects_insert_owner ON public.projects;
DROP POLICY IF EXISTS projects_insert_approved_owner ON public.projects;
CREATE POLICY projects_insert_approved_owner
ON public.projects FOR INSERT TO authenticated
WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved_user()));

DROP POLICY IF EXISTS projects_update_owner ON public.projects;
DROP POLICY IF EXISTS projects_update_approved_owner ON public.projects;
CREATE POLICY projects_update_approved_owner
ON public.projects FOR UPDATE TO authenticated
USING (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved_user()))
WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved_user()));

DROP POLICY IF EXISTS projects_delete_owner ON public.projects;
DROP POLICY IF EXISTS projects_delete_approved_owner ON public.projects;
CREATE POLICY projects_delete_approved_owner
ON public.projects FOR DELETE TO authenticated
USING (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved_user()));

DROP POLICY IF EXISTS subscription_plans_read ON public.subscription_plans;
CREATE POLICY subscription_plans_read
ON public.subscription_plans FOR SELECT TO authenticated
USING ((SELECT public.is_approved_user()) AND (is_active OR (SELECT public.is_admin())));

DROP POLICY IF EXISTS login_sessions_owner_or_admin ON public.user_login_sessions;
DROP POLICY IF EXISTS login_sessions_approved_owner_or_admin ON public.user_login_sessions;
CREATE POLICY login_sessions_approved_owner_or_admin
ON public.user_login_sessions FOR SELECT TO authenticated
USING (
  (SELECT public.is_admin())
  OR (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved_user()))
);

DROP POLICY IF EXISTS invoices_owner_or_admin ON public.invoices;
DROP POLICY IF EXISTS invoices_approved_owner_or_admin ON public.invoices;
CREATE POLICY invoices_approved_owner_or_admin
ON public.invoices FOR SELECT TO authenticated
USING (
  (SELECT public.is_admin())
  OR (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved_user()))
);

DROP POLICY IF EXISTS software_access_audit_admin_or_owner ON public.software_access_audit;
DROP POLICY IF EXISTS software_access_audit_approved_owner_or_admin ON public.software_access_audit;
CREATE POLICY software_access_audit_approved_owner_or_admin
ON public.software_access_audit FOR SELECT TO authenticated
USING (
  (SELECT public.is_admin())
  OR (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved_user()))
);

DROP POLICY IF EXISTS audit_admin_only ON public.admin_audit_logs;
CREATE POLICY audit_admin_only
ON public.admin_audit_logs FOR SELECT TO authenticated
USING ((SELECT public.is_admin()));

REVOKE ALL ON FUNCTION public.is_approved_user() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.guard_profile_approval_change() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_auth_user_confirmation() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.queue_registration_email_notification() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_set_account_approval(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.claim_account_email_notification(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_account_email_notification(uuid, boolean, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_approved_account_write() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_login_session(text,text,text,text,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_approved_user() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_set_account_approval(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_account_email_notification(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_account_email_notification(uuid, boolean, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_login_session(text,text,text,text,text,text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
