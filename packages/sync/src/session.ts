/**
 * Session lifetime, client side. The server's tokens expire 90 days after
 * they are issued; a client renews through `POST /api/auth/refresh` once its
 * token is older than this, so a device in regular use never reaches expiry.
 */
export const SESSION_RENEW_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** Decode base64url to a string of char codes; null on a foreign character. */
function decodeBase64Url(input: string): string | null {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const ch of input.replace(/=+$/, '')) {
    const digit = BASE64URL.indexOf(ch);
    if (digit < 0) return null;
    value = (value << 6) | digit;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((value >> bits) & 0xff);
    }
  }
  return out;
}

/**
 * When a JWT was issued (its `iat`), in epoch ms; null when the token cannot
 * be read. Only the client's own scheduling depends on it — the server, not
 * this decode, decides whether a token is valid. Self-contained rather than
 * `atob`, which not every JavaScript runtime the apps run on provides.
 */
export function tokenIssuedAtMs(token: string): number | null {
  const payload = token.split('.')[1];
  if (!payload) return null;
  const json = decodeBase64Url(payload);
  if (json === null) return null;
  try {
    const iat = (JSON.parse(json) as { iat?: unknown }).iat;
    return typeof iat === 'number' && Number.isFinite(iat) ? iat * 1000 : null;
  } catch {
    return null;
  }
}
