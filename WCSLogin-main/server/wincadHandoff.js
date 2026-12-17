import { createWincadHandoffStore } from './wincadHandoffStore.js';

const MAX_BODY_BYTES = 16 * 1024;
const HANDOFF_PATH = '/api/wincad/handoffs';
const DASHBOARD_HANDOFF_PATH = '/api/wincad/dashboard-handoffs';
const CONFIG_PATH = '/api/wincad/config';
const logAuthStage = (stage) => console.info(`[WinCAD auth] ${stage}`);

const sendJson = (response, status, value) => {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.end(JSON.stringify(value));
};

const isLoopbackRequest = (request) => {
  const address = request.socket.remoteAddress || '';
  return address === '127.0.0.1'
    || address === '::1'
    || address === '::ffff:127.0.0.1';
};

const readJsonBody = (request) => new Promise((resolve, reject) => {
  let body = '';
  request.on('data', (chunk) => {
    body += chunk;
    if (Buffer.byteLength(body) > MAX_BODY_BYTES) {
      reject(new Error('Request body is too large.'));
      request.destroy();
    }
  });
  request.on('end', () => {
    try {
      resolve(JSON.parse(body));
    } catch {
      reject(new Error('Request body must be valid JSON.'));
    }
  });
  request.on('error', reject);
});

const isLocalCallbackUrl = (value) => {
  try {
    const url = new URL(value);
    return url.protocol === 'http:'
      && url.hostname === '127.0.0.1'
      && url.pathname === '/auth/callback'
      && !url.search
      && !url.hash;
  } catch {
    return false;
  }
};

const readSessionAuthorization = async ({ supabaseUrl, anonKey, accessToken }) => {
  const headers = {
    apikey: anonKey,
    Authorization: `Bearer ${accessToken}`
  };
  const userResponse = await fetch(`${supabaseUrl}/auth/v1/user`, { headers });
  if (!userResponse.ok) {
    logAuthStage(`supabase.user_rejected_http_${userResponse.status}`);
    return null;
  }
  const user = await userResponse.json();
  if (!user?.id || !(user.email_confirmed_at || user.confirmed_at)) {
    logAuthStage('supabase.user_missing_or_unconfirmed');
    return null;
  }

  const profileUrl = new URL(`${supabaseUrl}/rest/v1/profiles`);
  profileUrl.searchParams.set('id', `eq.${user.id}`);
  profileUrl.searchParams.set(
    'select',
    'id,role,approval_status,software_access_status'
  );
  const profileResponse = await fetch(profileUrl, {
    headers: { ...headers, Accept: 'application/json' }
  });
  if (!profileResponse.ok) {
    logAuthStage(`supabase.profile_rejected_http_${profileResponse.status}`);
    return null;
  }

  const profiles = await profileResponse.json();
  const profile = Array.isArray(profiles) ? profiles[0] : null;
  const role = String(profile?.role || '').toLowerCase();
  const softwareAccessStatus = String(profile?.software_access_status || '').toUpperCase();
  if (!profile
    || profile.id !== user.id
    || String(profile.approval_status).toUpperCase() !== 'APPROVED'
    || !['admin', 'user'].includes(role)
    || role === 'user' && softwareAccessStatus !== 'ACTIVE') {
    logAuthStage('supabase.profile_authorization_denied');
    return null;
  }

  logAuthStage(`supabase.profile_authorized_role_${role}`);
  return { userId: user.id, role };
};

export function createWincadHandoffMiddleware({
  supabaseUrl,
  anonKey,
  authOrigin = 'http://127.0.0.1:5173',
  callbackUrl = 'http://127.0.0.1:8765/auth/callback',
  store = createWincadHandoffStore()
}) {
  if (!supabaseUrl || !anonKey) {
    throw new Error('VITE_SUPABASE_URL and a publishable/anon key are required for WinCAD auth handoff.');
  }
  if (!isLocalCallbackUrl(callbackUrl)) {
    throw new Error('The WinCAD callback must be a loopback /auth/callback URL in local development.');
  }

  return async (request, response, next) => {
    const requestUrl = new URL(request.url || '/', authOrigin);
    if (!requestUrl.pathname.startsWith('/api/wincad/')) {
      next();
      return;
    }

    if (!isLoopbackRequest(request) || request.headers.host !== new URL(authOrigin).host) {
      sendJson(response, 403, { error: 'Local WinCAD authentication endpoint only.' });
      return;
    }

    if (requestUrl.pathname === CONFIG_PATH && request.method === 'GET') {
      logAuthStage('config.requested');
      sendJson(response, 200, {
        supabaseUrl,
        anonKey,
        callbackUrl
      });
      return;
    }

    if (requestUrl.pathname === HANDOFF_PATH && request.method === 'POST') {
      logAuthStage('handoff.issue_received');
      if (request.headers.origin !== authOrigin) {
        logAuthStage('handoff.issue_origin_rejected');
        sendJson(response, 403, { error: 'The authentication origin is not allowed.' });
        return;
      }

      try {
        const body = await readJsonBody(request);
        if (typeof body.state !== 'string'
          || !/^[A-Za-z0-9_-]{32,128}$/.test(body.state)
          || typeof body.accessToken !== 'string'
          || body.accessToken.length > 8192
          || typeof body.refreshToken !== 'string'
          || body.refreshToken.length > 8192) {
          logAuthStage('handoff.issue_payload_rejected');
          sendJson(response, 400, { error: 'The authentication handoff request is invalid.' });
          return;
        }

        const authorization = await readSessionAuthorization({
          supabaseUrl,
          anonKey,
          accessToken: body.accessToken
        });
        if (!authorization || authorization.role !== 'user') {
          logAuthStage('handoff.issue_authorization_denied');
          sendJson(response, 403, { error: 'This account is not authorized to open WinCAD.' });
          return;
        }

        const code = store.issue(body.state, {
          access_token: body.accessToken,
          refresh_token: body.refreshToken,
          userId: authorization.userId
        });
        if (!code) {
          logAuthStage('handoff.issue_code_creation_denied');
          sendJson(response, 409, { error: 'This WinCAD sign-in request has already been used.' });
          return;
        }

        logAuthStage('handoff.one_time_code_issued');
        sendJson(response, 200, { code, callbackUrl });
      } catch (error) {
        logAuthStage(`handoff.issue_failed_${error instanceof Error ? error.name : 'unknown'}`);
        if (!response.headersSent) {
          sendJson(response, 400, { error: error.message || 'Could not create the WinCAD handoff.' });
        }
      }
      return;
    }

    if (requestUrl.pathname === DASHBOARD_HANDOFF_PATH && request.method === 'POST') {
      logAuthStage('dashboard_handoff.received');
      try {
        const body = await readJsonBody(request);
        if (typeof body.state !== 'string'
          || !/^[A-Za-z0-9_-]{32,128}$/.test(body.state)
          || typeof body.accessToken !== 'string'
          || body.accessToken.length > 8192
          || typeof body.refreshToken !== 'string'
          || body.refreshToken.length > 8192) {
          sendJson(response, 400, { error: 'The dashboard handoff request is invalid.' });
          return;
        }

        const authorization = await readSessionAuthorization({
          supabaseUrl,
          anonKey,
          accessToken: body.accessToken
        });
        if (!authorization || authorization.role !== 'user') {
          sendJson(response, 403, { error: 'Only an approved User account may open the User Dashboard.' });
          return;
        }

        const code = store.issue(body.state, {
          access_token: body.accessToken,
          refresh_token: body.refreshToken,
          userId: authorization.userId
        });
        if (!code) {
          sendJson(response, 409, { error: 'This dashboard request has already been used.' });
          return;
        }

        sendJson(response, 200, { code });
      } catch (error) {
        if (!response.headersSent) {
          sendJson(response, 400, { error: error.message || 'Could not create the User Dashboard handoff.' });
        }
      }
      return;
    }

    if (requestUrl.pathname === `${HANDOFF_PATH}/exchange` && request.method === 'POST') {
      logAuthStage('handoff.exchange_received');
      try {
        const body = await readJsonBody(request);
        if (typeof body.code !== 'string'
          || !/^[A-Za-z0-9_-]{32,128}$/.test(body.code)
          || typeof body.state !== 'string'
          || !/^[A-Za-z0-9_-]{32,128}$/.test(body.state)) {
          logAuthStage('handoff.exchange_payload_rejected');
          sendJson(response, 400, { error: 'The one-time handoff code is invalid.' });
          return;
        }

        const session = store.consume(body.code, body.state);
        if (!session) {
          logAuthStage('handoff.exchange_expired_or_replayed');
          sendJson(response, 401, { error: 'The one-time handoff code expired or was already used.' });
          return;
        }

        logAuthStage('handoff.exchange_succeeded');
        sendJson(response, 200, session);
      } catch (error) {
        logAuthStage(`handoff.exchange_failed_${error instanceof Error ? error.name : 'unknown'}`);
        if (!response.headersSent) {
          sendJson(response, 400, { error: error.message || 'Could not exchange the WinCAD handoff.' });
        }
      }
      return;
    }

    sendJson(response, 404, { error: 'Unknown WinCAD authentication endpoint.' });
  };
}
