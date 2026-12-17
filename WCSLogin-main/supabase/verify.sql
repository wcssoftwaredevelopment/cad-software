-- Check RLS status of application tables
SELECT
    c.relname AS tablename,
    c.relrowsecurity AS rls_enabled,
    c.relforcerowsecurity AS rls_forced
FROM pg_class c
JOIN pg_namespace n
    ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
AND c.relkind = 'r'
AND c.relname IN (
    'profiles',
    'admin_role_slots',
    'subscriptions',
    'usage_logs',
    'payments',
    'projects'
)
ORDER BY c.relname;

SELECT
  conrelid::regclass AS table_name,
  conname AS constraint_name,
  pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE contype = 'f'
  AND connamespace = 'public'::regnamespace
ORDER BY conrelid::regclass::text, conname;

SELECT
  schemaname,
  tablename,
  policyname,
  roles,
  cmd,
  qual,
  with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('profiles', 'subscriptions', 'usage_logs', 'payments', 'projects')
ORDER BY tablename, policyname;

SELECT
  event_object_schema,
  event_object_table,
  trigger_name,
  action_timing,
  event_manipulation,
  action_statement
FROM information_schema.triggers
WHERE (event_object_schema = 'public'
       AND event_object_table IN ('profiles', 'projects'))
   OR (event_object_schema = 'auth' AND event_object_table = 'users')
ORDER BY event_object_schema, event_object_table, trigger_name;

SELECT
  routine_name,
  routine_type,
  security_type,
  data_type AS return_type
FROM information_schema.routines
WHERE routine_schema = 'public'
  AND routine_name IN (
    'set_updated_at',
    'guard_profile_role_change',
    'sync_admin_role_slot',
    'handle_new_auth_user',
    'sync_auth_user_email',
    'is_admin',
    'current_calendar_subscription_id',
    'start_usage_session',
    'end_usage_session'
  )
ORDER BY routine_name;

SELECT
  has_column_privilege('authenticated', 'public.profiles', 'role', 'UPDATE')
    AS authenticated_can_change_role,
  has_table_privilege('authenticated', 'public.subscriptions', 'INSERT')
    AS authenticated_can_insert_subscription,
  has_table_privilege('authenticated', 'public.usage_logs', 'INSERT')
    AS authenticated_can_insert_usage_log,
  has_table_privilege('authenticated', 'public.payments', 'INSERT')
    AS authenticated_can_insert_payment,
  has_any_column_privilege('authenticated', 'public.projects', 'INSERT')
    AS authenticated_can_insert_project,
  has_table_privilege('authenticated', 'public.admin_role_slots', 'SELECT')
    AS authenticated_can_read_admin_slots,
  has_table_privilege('service_role', 'public.admin_role_slots', 'SELECT')
    AS service_role_can_read_admin_slots;

SELECT
  (SELECT count(*) FROM public.profiles WHERE role = 'admin') AS admin_profile_count,
  (SELECT count(*) FROM public.admin_role_slots) AS admin_slot_count,
  (
    SELECT count(*)
    FROM public.profiles AS p
    WHERE p.role = 'admin'
      AND NOT EXISTS (
        SELECT 1
        FROM public.admin_role_slots AS s
        WHERE s.user_id = p.id
      )
  ) AS admins_without_slots,
  (
    SELECT count(*)
    FROM public.admin_role_slots AS s
    LEFT JOIN public.profiles AS p ON p.id = s.user_id
    WHERE s.user_id IS NOT NULL
      AND (p.id IS NULL OR p.role <> 'admin')
  ) AS slots_assigned_to_non_admins;

SELECT count(*) AS auth_users_missing_profiles
FROM auth.users AS u
LEFT JOIN public.profiles AS p ON p.id = u.id
WHERE p.id IS NULL;

-- Verify dashboard extension objects
SELECT
    c.relname AS tablename,
    c.relrowsecurity AS rls_enabled
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
AND c.relkind = 'r'
AND c.relname IN (
    'subscription_plans',
    'user_login_sessions',
    'invoices',
    'admin_audit_logs'
)
ORDER BY c.relname;

SELECT policyname, tablename, cmd
FROM pg_policies
WHERE schemaname = 'public'
AND tablename IN (
    'subscription_plans',
    'user_login_sessions',
    'invoices',
    'admin_audit_logs'
)
ORDER BY tablename, policyname;

-- Verify registered profile and company address storage
SELECT
  column_name,
  data_type,
  is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'profiles'
  AND column_name IN (
    'full_name',
    'email',
    'phone_number',
    'company_name',
    'country',
    'city',
    'address_line_1',
    'address_line_2',
    'pin_code',
    'gst_number'
  )
ORDER BY column_name;

-- Verify complete admin platform objects
SELECT c.relname AS tablename, c.relrowsecurity AS rls_enabled
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind = 'r'
  AND c.relname IN (
    'software_access_audit',
    'subscription_plans',
    'invoices',
    'subscriptions',
    'payments'
  )
ORDER BY c.relname;

SELECT routine_name, security_type
FROM information_schema.routines
WHERE routine_schema = 'public'
  AND routine_name IN (
    'admin_set_software_access',
    'admin_upsert_subscription_plan',
    'admin_deactivate_subscription_plan',
    'admin_assign_subscription',
    'admin_get_or_create_subscription_invoice',
    'current_calendar_subscription_id',
    'start_usage_session',
    'guard_paused_software_access'
  )
ORDER BY routine_name;

SELECT column_name
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'profiles'
  AND column_name IN (
    'software_access_status',
    'software_access_reason',
    'software_access_updated_at',
    'software_access_updated_by'
  )
ORDER BY column_name;

-- Verify company billing settings and document number allocation
SELECT
  table_name,
  column_name,
  data_type,
  is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND (
    (table_name = 'profiles' AND column_name IN (
      'invoice_number',
      'receipt_number',
      'invoice_number_assigned_at',
      'receipt_number_assigned_at'
    ))
    OR (table_name = 'payments' AND column_name IN (
      'receipt_number',
      'receipt_number_assigned_at'
    ))
  )
ORDER BY table_name, column_name;

SELECT
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled
FROM pg_class AS c
JOIN pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('company_billing_settings', 'document_number_allocations')
ORDER BY c.relname;

SELECT
  routine_name,
  security_type,
  data_type AS return_type
FROM information_schema.routines
WHERE routine_schema = 'public'
  AND routine_name IN (
    'admin_get_company_billing_settings',
    'admin_save_company_details',
    'admin_save_document_prefix',
    'admin_generate_document_number',
    'registration_document_numbering_ready',
    'admin_get_or_create_payment_receipt_number',
    'assign_profile_document_numbers',
    'allocate_document_number'
  )
ORDER BY routine_name;

-- Verify manual per-subscription payment confirmation is admin controlled
SELECT
  column_name,
  data_type,
  is_nullable,
  column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'subscriptions'
  AND column_name IN (
    'manual_payment_confirmed',
    'manual_payment_confirmed_at',
    'manual_payment_confirmed_by',
    'manual_receipt_number',
    'manual_receipt_number_assigned_at'
  )
ORDER BY column_name;

SELECT
  routine_name,
  security_type,
  data_type AS return_type
FROM information_schema.routines
WHERE routine_schema = 'public'
  AND routine_name = 'admin_set_manual_payment_confirmation';

SELECT
  has_column_privilege(
    'authenticated',
    'public.subscriptions',
    'manual_payment_confirmed',
    'UPDATE'
  ) AS authenticated_can_change_manual_payment_confirmation;

-- Verify user billing document access and the admin-only subscription read path.
SELECT
  routine_name,
  security_type,
  data_type AS return_type
FROM information_schema.routines
WHERE routine_schema = 'public'
  AND routine_name IN (
    'user_get_subscription_billing_summary',
    'user_get_subscription_receipt',
    'user_get_company_billing_settings'
  )
ORDER BY routine_name;

SELECT
  tablename,
  policyname,
  cmd,
  qual
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('subscriptions', 'payments', 'invoices')
ORDER BY tablename, policyname;

-- Verify account approval schema, backend gates, and email delivery queue.
SELECT
  column_name,
  data_type,
  is_nullable,
  column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'profiles'
  AND column_name IN (
    'approval_status',
    'approved_by',
    'approved_at',
    'rejected_by',
    'rejected_at',
    'email_confirmed_at'
  )
ORDER BY column_name;

SELECT
  routine_name,
  security_type,
  data_type AS return_type
FROM information_schema.routines
WHERE routine_schema = 'public'
  AND routine_name IN (
    'is_approved_user',
    'admin_set_account_approval',
    'claim_account_email_notification',
    'finish_account_email_notification',
    'record_login_session'
  )
ORDER BY routine_name;

SELECT
  tablename,
  policyname,
  cmd,
  qual,
  with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN (
    'profiles',
    'subscriptions',
    'payments',
    'invoices',
    'projects',
    'usage_logs',
    'user_login_sessions',
    'subscription_plans',
    'software_access_audit',
    'admin_audit_logs',
    'account_email_outbox'
  )
ORDER BY tablename, policyname;

SELECT
  event_type,
  delivery_status,
  count(*) AS notification_count,
  max(attempt_count) AS max_attempts
FROM public.account_email_outbox
GROUP BY event_type, delivery_status
ORDER BY event_type, delivery_status;

SELECT
  table_name,
  column_name,
  data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'invoices'
  AND column_name = 'subscription_id';