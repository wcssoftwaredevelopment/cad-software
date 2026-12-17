import { createClient } from '@supabase/supabase-js';

function cleanVal(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) return '';
  if (/YOUR_PROJECT|YOUR_SUPABASE|your-project-id|your-supabase/i.test(s)) return '';
  return s;
}

function readRuntimeConfig() {
  const runtime =
    (typeof window !== 'undefined' && (window.WIN_CAD_SUPABASE || window.parent?.WIN_CAD_SUPABASE)) || {};
  const envUrl = cleanVal(import.meta.env.VITE_SUPABASE_URL);
  const envKey = cleanVal(
    import.meta.env.VITE_SUPABASE_ANON_KEY || import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
  );
  return {
    url: envUrl || cleanVal(runtime.url),
    key: envKey || cleanVal(runtime.anonKey || runtime.publishableKey),
  };
}

const { url: supabaseUrl, key: supabaseKey } = readRuntimeConfig();

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseKey);

export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    })
  : null;
