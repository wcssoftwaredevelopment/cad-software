import { randomBytes, timingSafeEqual } from 'node:crypto';

const CODE_TTL_MS = 90_000;
const USED_STATE_TTL_MS = 120_000;

const safeEqual = (left, right) => {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length
    && timingSafeEqual(leftBuffer, rightBuffer);
};

export function createWincadHandoffStore({ now = Date.now, createCode = () => randomBytes(32).toString('base64url') } = {}) {
  const pendingCodes = new Map();
  const codesByState = new Map();
  const usedStates = new Map();

  const prune = () => {
    const time = now();
    for (const [code, handoff] of pendingCodes) {
      if (handoff.expiresAt <= time) {
        pendingCodes.delete(code);
        codesByState.delete(handoff.state);
      }
    }
    for (const [state, expiresAt] of usedStates) {
      if (expiresAt <= time) usedStates.delete(state);
    }
  };

  return {
    issue(state, session) {
      prune();
      if (usedStates.has(state)) return null;

      const existingCode = codesByState.get(state);
      if (existingCode) {
        const existing = pendingCodes.get(existingCode);
        return existing?.session.userId === session.userId ? existingCode : null;
      }

      let code;
      do {
        code = createCode();
      } while (pendingCodes.has(code));

      pendingCodes.set(code, {
        state,
        session,
        expiresAt: now() + CODE_TTL_MS
      });
      codesByState.set(state, code);
      return code;
    },

    consume(code, state) {
      prune();
      const handoff = pendingCodes.get(code);
      if (!handoff || !safeEqual(handoff.state, state)) return null;

      pendingCodes.delete(code);
      codesByState.delete(handoff.state);
      usedStates.set(handoff.state, now() + USED_STATE_TTL_MS);
      return handoff.session;
    }
  };
}
