# Account approval workflow setup

## Database

Apply `account_approval_workflow.sql` after the existing schema, profile,
dashboard, billing, manual-payment, and `user_billing_documents.sql` migrations.
Existing profiles are migrated to `APPROVED` so current users are not locked
out; new Auth users receive `PENDING`.

The migration restricts protected profile, subscription, payment, invoice,
project, usage, and session access to confirmed, approved users (and
administrators). The approval migration also guards the billing-summary,
receipt, and billing-settings RPCs.

## Calendar-day CAD subscription access

For unlimited CAD usage during a valid subscription period, apply the SQL files
in this order:

1. `schema.sql`
2. `admin_platform_extension.sql`
3. `manual_subscription_payment_confirmation.sql`
4. `user_billing_documents.sql` and any other existing billing/dashboard SQL
5. `account_approval_workflow.sql`
6. `subscription_usage_entitlement_fix.sql`

Apply the entitlement migration last, and re-apply it after any later update to
`admin_platform_extension.sql`. It replaces the CAD-session entitlement RPCs
with calendar-date checks and does not update subscription, payment, or usage
records. The legacy usage-minute columns and history remain for analytics.
Subscriptions must have an eligible `active` or `trialing` status, a start
date that has arrived, and a future expiry date. A missing expiry date is not
treated as unlimited access; set valid dates through the Admin workflow.
For an existing project, do not rerun already-applied base scripts; apply only
missing dependencies, then run `subscription_usage_entitlement_fix.sql` last.

## Email delivery

There was no email provider configured in the project. This workflow uses the
Resend API through the `account-notifications` Supabase Edge Function. The
database queues the admin notice when Supabase creates the Auth user, then
calls the Edge Function through `pg_net` without waiting for email confirmation
or account approval. A unique outbox index makes the registration notice
at-most-once.

Generate one long random webhook secret and configure it both as an Edge
Function secret and in Supabase Vault. Set the email secrets and deploy from
the project root (never put these values in Vite or `.env.local`):

```powershell
supabase secrets set ACCOUNT_NOTIFICATION_WEBHOOK_SECRET=<same-random-secret> `
  RESEND_API_KEY=<Resend API key> `
  EMAIL_FROM="GarmentCAD Pro <accounts@your-verified-domain>" `
  APP_BASE_URL=https://your-application-domain `
  APP_ALLOWED_ORIGINS=https://your-application-domain,https://your-preview-domain `
  SUPPORT_EMAIL=<optional support email>
supabase functions deploy account-notifications
```

`APP_BASE_URL` is allowed automatically. Add any additional deployed or
preview frontend origins to `APP_ALLOWED_ORIGINS` as a comma-separated list.
Local Vite development origins `http://localhost:5173` and
`http://127.0.0.1:5173` are allowed by the function.

The registration notice uses Supabase `profiles` only to identify accounts
whose role is `admin` and approval status is `APPROVED`. The Edge Function then
retrieves each account's current registered email through the Supabase Auth
Admin API using its server-side service-role key. Multiple approved Admin
accounts receive the notice; profile email values are not used as recipients,
and no Admin email address needs to be copied into an Edge Function secret.

Apply `account_approval_workflow.sql` in the Supabase SQL Editor to enable the
Vault and `pg_net` extensions and install the approval workflow. Then store the
webhook secret, Edge Function URL, and project anon/publishable key in Vault.
Replace the placeholders; use the exact same webhook secret supplied to
`supabase secrets set`. Skip any secret names already present:

```sql
select vault.create_secret(
  '<same-random-secret>',
  'account_notification_webhook_secret',
  'Authenticates the database-triggered registration notice'
);

select vault.create_secret(
  'https://<project-ref>.supabase.co/functions/v1/account-notifications',
  'account_notification_function_url',
  'Endpoint for registration approval notifications'
);

select vault.create_secret(
  '<project anon/publishable API key>',
  'account_notification_api_key',
  'Supabase API key required by the Edge Function gateway'
);
```

The database webhook sends this API key in the `apikey` header as required by
the Supabase Functions gateway, and separately sends the random webhook secret
for authentication inside the function. Use the project's anon/publishable key
here, not the service-role key. After adding this secret, re-apply
`account_approval_workflow.sql` so the installed Auth trigger sends the new
header. Re-applying also queues notices for existing pending users who do not
already have a registration outbox record, whether or not their email is
confirmed, and dispatches eligible queued notices. Existing queued notices can
also be retried from User Management.

Verify the sender domain with Resend before sending. Supabase supplies
`SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` to Edge
Functions. The service-role key must remain server-side. The function's
JWT verification is disabled in `config.toml` because the database webhook
uses the Vault secret; Admin actions still validate the caller's Supabase
access token and Admin role in the function and database.

On account creation, the Auth trigger records the user's registered details
and dispatches the notice without depending on the signup page or an Admin
opening the dashboard. The notice includes current email verification and
approval statuses; sending it does not approve the account or change the
separate email-confirmation requirement. Provider or webhook failures are
retained in the private outbox and can be retried from User Management.
Approval and rejection updates remain committed through the
administrator-only database function and their emails are sent by the same
Edge Function.

To diagnose delivery, inspect recent outbox entries and `pg_net` responses in
the Supabase SQL Editor:

```sql
select event_type, delivery_status, attempt_count, last_error, created_at
from public.account_email_outbox
order by created_at desc
limit 20;

select id, status_code, error_msg, content, created
from net._http_response
order by created desc
limit 20;
```

## Supabase Auth email confirmation

In Supabase Dashboard, open **Authentication → Providers → Email** and enable
email confirmations. Set the site's URL and allow-list the application URL.
Under **Authentication → Email Templates → Confirm signup**, set the subject
to `Confirm Your GarmentCAD Pro Account` and use
`templates/confirm-account.html` as the template body. The signup client sends
the confirmation redirect to the current application origin.

The database checks `auth.users.confirmed_at`; a profile status alone cannot
grant access. Users need both a confirmed email and `APPROVED` status.
