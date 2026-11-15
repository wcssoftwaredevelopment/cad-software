// Copy to supabase-config.js and fill in before building or running locally.
// The anon (publishable) key is client-safe when RLS is enforced; never put the service_role key here.
window.WIN_CAD_SUPABASE = {
  url: "https://YOUR_PROJECT.supabase.co",
  anonKey: "YOUR_SUPABASE_ANON_OR_PUBLISHABLE_KEY",
  allowPublicRegistration: false,
  requireInviteCode: true,
};