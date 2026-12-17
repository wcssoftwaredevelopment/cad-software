import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { createWincadHandoffMiddleware } from './wincadHandoff.js';
import { createWincadHandoffStore } from './wincadHandoffStore.js';

const authOrigin = 'http://127.0.0.1:5173';
const state = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';

const invokeMiddleware = async (middleware, { path, body, origin }) => {
  const request = new PassThrough();
  request.url = path;
  request.method = 'POST';
  request.headers = { host: '127.0.0.1:5173' };
  if (origin) request.headers.origin = origin;
  request.socket = { remoteAddress: '127.0.0.1' };

  const resultPromise = new Promise((resolve, reject) => {
    const response = {
      statusCode: 0,
      headersSent: false,
      setHeader() {},
      end(content) {
        this.headersSent = true;
        resolve({ status: this.statusCode, body: JSON.parse(content) });
      }
    };
    middleware(request, response, () => reject(new Error('Unexpected Vite middleware fallthrough.')));
  });
  request.end(JSON.stringify(body));
  return resultPromise;
};

const mockSupabaseFetch = (role) => async (input) => {
  const url = String(input);
  if (url.endsWith('/auth/v1/user')) {
    return {
      ok: true,
      json: async () => ({ id: 'user-id', email_confirmed_at: 'confirmed' })
    };
  }
  if (url.includes('/rest/v1/profiles')) {
    return {
      ok: true,
      json: async () => [{
        id: 'user-id',
        role,
        approval_status: 'APPROVED',
        software_access_status: 'ACTIVE'
      }]
    };
  }
  throw new Error(`Unexpected Supabase request: ${url}`);
};

test('only an approved User can receive and exchange a dashboard handoff code', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockSupabaseFetch('user');
  try {
    const store = createWincadHandoffStore({ createCode: () => 'x'.repeat(43) });
    const middleware = createWincadHandoffMiddleware({
      supabaseUrl: 'https://supabase.example',
      anonKey: 'public-key',
      authOrigin,
      store
    });
    const tokens = { accessToken: 'access-token', refreshToken: 'refresh-token', state };
    const issued = await invokeMiddleware(middleware, {
      path: '/api/wincad/dashboard-handoffs',
      body: tokens
    });

    assert.equal(issued.status, 200);
    assert.match(issued.body.code, /^[A-Za-z0-9_-]{32,128}$/);

    const exchanged = await invokeMiddleware(middleware, {
      path: '/api/wincad/handoffs/exchange',
      body: { code: issued.body.code, state }
    });
    assert.equal(exchanged.status, 200);
    assert.equal(exchanged.body.userId, 'user-id');
    assert.equal(exchanged.body.refresh_token, tokens.refreshToken);

    const replay = await invokeMiddleware(middleware, {
      path: '/api/wincad/handoffs/exchange',
      body: { code: issued.body.code, state }
    });
    assert.equal(replay.status, 401);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('an approved User can complete the one-time WinCAD desktop sign-in handoff', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockSupabaseFetch('user');
  try {
    const store = createWincadHandoffStore({ createCode: () => 'y'.repeat(43) });
    const middleware = createWincadHandoffMiddleware({
      supabaseUrl: 'https://supabase.example',
      anonKey: 'public-key',
      authOrigin,
      store
    });
    const tokens = { accessToken: 'access-token', refreshToken: 'refresh-token', state };
    const issued = await invokeMiddleware(middleware, {
      path: '/api/wincad/handoffs',
      origin: authOrigin,
      body: tokens
    });

    assert.equal(issued.status, 200);
    assert.match(issued.body.code, /^[A-Za-z0-9_-]{32,128}$/);

    const exchanged = await invokeMiddleware(middleware, {
      path: '/api/wincad/handoffs/exchange',
      body: { code: issued.body.code, state }
    });
    assert.equal(exchanged.status, 200);
    assert.equal(exchanged.body.userId, 'user-id');
    assert.equal(exchanged.body.access_token, tokens.accessToken);
    assert.equal(exchanged.body.refresh_token, tokens.refreshToken);

    const replay = await invokeMiddleware(middleware, {
      path: '/api/wincad/handoffs/exchange',
      body: { code: issued.body.code, state }
    });
    assert.equal(replay.status, 401);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('an Admin cannot receive either a WinCAD CAD or User Dashboard handoff', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockSupabaseFetch('admin');
  try {
    const middleware = createWincadHandoffMiddleware({
      supabaseUrl: 'https://supabase.example',
      anonKey: 'public-key',
      authOrigin
    });
    const body = { accessToken: 'access-token', refreshToken: 'refresh-token', state };

    const dashboard = await invokeMiddleware(middleware, {
      path: '/api/wincad/dashboard-handoffs',
      body
    });
    assert.equal(dashboard.status, 403);

    const cad = await invokeMiddleware(middleware, {
      path: '/api/wincad/handoffs',
      origin: authOrigin,
      body
    });
    assert.equal(cad.status, 403);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
