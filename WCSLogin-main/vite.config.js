import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { createWincadHandoffMiddleware } from './server/wincadHandoff.js';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const supabaseUrl = env.VITE_SUPABASE_URL;
  const anonKey = env.VITE_SUPABASE_ANON_KEY || env.VITE_SUPABASE_PUBLISHABLE_KEY;
  const authOrigin = 'http://127.0.0.1:5173';
  const callbackUrl = env.WINCAD_AUTH_CALLBACK_URL || 'http://127.0.0.1:8765/auth/callback';

  return {
    plugins: [
      react(),
      {
        name: 'wincad-local-auth-handoff',
        configureServer(server) {
          if (!supabaseUrl || !anonKey) {
            throw new Error('Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in .env.local before starting the local auth server.');
          }
          server.middlewares.use(createWincadHandoffMiddleware({
            supabaseUrl,
            anonKey,
            authOrigin,
            callbackUrl
          }));
        }
      }
    ],
    server: {
      host: '127.0.0.1',
      port: 5173,
      strictPort: true
    }
  };
});
