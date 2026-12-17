-- Apply after billing_settings_and_document_numbers.sql.
BEGIN;

ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS manual_payment_confirmed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS manual_payment_confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS manual_payment_confirmed_by uuid REFERENCES public.profiles (id),
  ADD COLUMN IF NOT EXISTS manual_receipt_number text,
  ADD COLUMN IF NOT EXISTS manual_receipt_number_assigned_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS subscriptions_manual_receipt_number_unique
  ON public.subscriptions (manual_receipt_number)
  WHERE manual_receipt_number IS NOT NULL;

CREATE OR REPLACE FUNCTION public.admin_set_manual_payment_confirmation(
  p_subscription_id uuid,
  p_confirmed boolean
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_subscription public.subscriptions%ROWTYPE;
  v_profile public.profiles%ROWTYPE;
  v_receipt_number text;
  v_receipt_number_assigned_at timestamptz;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator access is required' USING ERRCODE = '42501';
  END IF;
  IF p_confirmed IS NULL THEN
    RAISE EXCEPTION 'Payment confirmation value is required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_subscription
  FROM public.subscriptions
  WHERE id = p_subscription_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Subscription not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_subscription.manual_payment_confirmed = p_confirmed
     AND (NOT p_confirmed OR v_subscription.manual_receipt_number IS NOT NULL) THEN
    RETURN;
  END IF;

  IF p_confirmed THEN
    IF v_subscription.manual_receipt_number IS NOT NULL THEN
      v_receipt_number := v_subscription.manual_receipt_number;
      v_receipt_number_assigned_at := v_subscription.manual_receipt_number_assigned_at;
    ELSE
      SELECT p.receipt_number, p.receipt_number_assigned_at
      INTO v_receipt_number, v_receipt_number_assigned_at
      FROM public.payments AS p
      WHERE p.subscription_id = v_subscription.id
        AND p.user_id = v_subscription.user_id
        AND p.receipt_number IS NOT NULL
      ORDER BY p.created_at DESC
      LIMIT 1;

      IF v_receipt_number IS NULL THEN
        SELECT * INTO v_profile
        FROM public.profiles
        WHERE id = v_subscription.user_id
        FOR UPDATE;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Payment customer profile not found' USING ERRCODE = 'P0002';
        END IF;

        IF v_profile.receipt_number IS NOT NULL
           AND NOT EXISTS (
             SELECT 1 FROM public.payments AS p
             WHERE p.receipt_number = v_profile.receipt_number
           )
           AND NOT EXISTS (
             SELECT 1 FROM public.subscriptions AS s
             WHERE s.manual_receipt_number = v_profile.receipt_number
               AND s.id <> v_subscription.id
           ) THEN
          v_receipt_number := v_profile.receipt_number;
          v_receipt_number_assigned_at := COALESCE(v_profile.receipt_number_assigned_at, now());
        ELSE
          v_receipt_number := public.allocate_document_number('receipt', v_profile.id, 'receipt');
          v_receipt_number_assigned_at := now();
          IF v_profile.receipt_number IS NULL THEN
            UPDATE public.profiles
            SET receipt_number = v_receipt_number,
                receipt_number_assigned_at = v_receipt_number_assigned_at
            WHERE id = v_profile.id;
          END IF;
        END IF;
      END IF;

      v_receipt_number_assigned_at := COALESCE(v_receipt_number_assigned_at, now());
    END IF;
  END IF;

  UPDATE public.subscriptions
  SET
    manual_payment_confirmed = p_confirmed,
    manual_payment_confirmed_at = CASE
      WHEN p_confirmed THEN COALESCE(v_subscription.manual_payment_confirmed_at, now())
      ELSE NULL
    END,
    manual_payment_confirmed_by = CASE
      WHEN p_confirmed THEN COALESCE(v_subscription.manual_payment_confirmed_by, auth.uid())
      ELSE NULL
    END,
    manual_receipt_number = CASE
      WHEN p_confirmed THEN COALESCE(v_subscription.manual_receipt_number, v_receipt_number)
      ELSE manual_receipt_number
    END,
    manual_receipt_number_assigned_at = CASE
      WHEN p_confirmed THEN COALESCE(v_subscription.manual_receipt_number_assigned_at, v_receipt_number_assigned_at)
      ELSE manual_receipt_number_assigned_at
    END
  WHERE id = p_subscription_id;

  INSERT INTO public.admin_audit_logs (
    admin_id, action, target_user_id, target_table, target_id, details
  )
  VALUES (
    auth.uid(),
    CASE WHEN p_confirmed THEN 'confirm_subscription_payment' ELSE 'revoke_subscription_payment_confirmation' END,
    v_subscription.user_id,
    'subscriptions',
    p_subscription_id,
    pg_catalog.jsonb_build_object(
      'manual_payment_confirmed', p_confirmed,
      'receipt_number', CASE WHEN p_confirmed THEN v_receipt_number ELSE NULL END
    )
  );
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
  v_subscription public.subscriptions%ROWTYPE;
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
  IF v_payment.subscription_id IS NULL THEN
    RAISE EXCEPTION 'Payment is not associated with a subscription' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_subscription
  FROM public.subscriptions
  WHERE id = v_payment.subscription_id
    AND user_id = v_payment.user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment subscription not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT v_subscription.manual_payment_confirmed THEN
    RAISE EXCEPTION 'Confirm this subscription payment in Admin before issuing a receipt' USING ERRCODE = '23514';
  END IF;
  IF v_payment.receipt_number IS NOT NULL THEN
    RETURN v_payment.receipt_number;
  END IF;

  IF v_subscription.manual_receipt_number IS NULL THEN
    RAISE EXCEPTION 'No receipt number was assigned when payment was confirmed'
      USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.payments AS p
    WHERE p.receipt_number = v_subscription.manual_receipt_number
      AND p.id <> v_payment.id
  ) THEN
    RAISE EXCEPTION 'The assigned receipt number is already associated with another payment'
      USING ERRCODE = '23505';
  END IF;

  v_receipt_number := v_subscription.manual_receipt_number;
  UPDATE public.payments
  SET receipt_number = v_receipt_number,
      receipt_number_assigned_at = COALESCE(
        receipt_number_assigned_at,
        v_subscription.manual_receipt_number_assigned_at,
        now()
      )
  WHERE id = p_payment_id;

  RETURN v_receipt_number;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_manual_payment_confirmation(uuid, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_get_or_create_payment_receipt_number(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_manual_payment_confirmation(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_or_create_payment_receipt_number(uuid) TO authenticated;

COMMIT;
