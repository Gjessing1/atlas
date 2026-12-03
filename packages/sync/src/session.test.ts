import { describe, expect, it } from 'vitest';

import { tokenIssuedAtMs } from './session.js';

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

describe('tokenIssuedAtMs', () => {
  it('reads iat from a JWT payload, in ms', () => {
    const token = `${encode({ alg: 'HS256' })}.${encode({ sub: 'u', iat: 1_788_000_000 })}.sig`;
    expect(tokenIssuedAtMs(token)).toBe(1_788_000_000_000);
  });

  it('decodes payloads whose base64url uses - and _', () => {
    // A name that encodes to bytes needing the url-safe alphabet.
    const payload = { email: 'ø~?>~?', iat: 5 };
    const token = `h.${encode(payload)}.s`;
    expect(encode(payload)).toMatch(/[-_]/);
    expect(tokenIssuedAtMs(token)).toBe(5000);
  });

  it('returns null for anything that is not a readable token', () => {
    expect(tokenIssuedAtMs('')).toBeNull();
    expect(tokenIssuedAtMs('only-one-part')).toBeNull();
    expect(tokenIssuedAtMs('h.!!!.s')).toBeNull();
    expect(tokenIssuedAtMs(`h.${encode({ sub: 'no iat' })}.s`)).toBeNull();
  });
});
