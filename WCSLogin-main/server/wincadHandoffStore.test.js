import test from 'node:test';
import assert from 'node:assert/strict';
import { createWincadHandoffStore } from './wincadHandoffStore.js';

test('handoff codes are state-bound, idempotent while pending, and one-time', () => {
  let codeNumber = 0;
  const store = createWincadHandoffStore({ createCode: () => `code-${++codeNumber}` });
  const session = { access_token: 'access', refresh_token: 'refresh', userId: 'user-a' };

  const code = store.issue('browser-state', session);
  assert.equal(store.issue('browser-state', session), code);
  assert.equal(store.issue('browser-state', { ...session, userId: 'user-b' }), null);
  assert.equal(store.consume(code, 'different-state'), null);
  assert.deepEqual(store.consume(code, 'browser-state'), session);
  assert.equal(store.consume(code, 'browser-state'), null);
  assert.equal(store.issue('browser-state', session), null);
});

test('expired handoff codes cannot be exchanged', () => {
  let now = 1000;
  const store = createWincadHandoffStore({
    now: () => now,
    createCode: () => 'expiring-code'
  });

  const code = store.issue('browser-state', { access_token: 'access' });
  now += 90_000;

  assert.equal(store.consume(code, 'browser-state'), null);
});
