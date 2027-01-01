// Verifies Google Sign-In ID tokens with Google's published keys (no extra dependency).
import crypto from 'node:crypto';
import { HttpError } from './util.js';

let cache = { at: 0, keys: [] };
const url = () => process.env.GOOGLE_JWKS_URL || 'https://www.googleapis.com/oauth2/v3/certs';
const part = (s) => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));

async function keyFor(kid) {
  if (Date.now() - cache.at > 3600_000 || !cache.keys.some((k) => k.kid === kid)) {
    const res = await fetch(url(), { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new HttpError(502, "Couldn't reach Google. Try again.");
    cache = { at: Date.now(), keys: (await res.json()).keys || [] };
  }
  return cache.keys.find((k) => k.kid === kid);
}

export async function verifyGoogle(token, clientId) {
  const bad = new HttpError(401, 'Google sign-in failed. Try again.');
  const [h, p, sig] = String(token || '').split('.');
  let head;
  let claims;
  try { head = part(h); claims = part(p); } catch { throw bad; }
  if (head.alg !== 'RS256') throw bad;
  const jwk = await keyFor(head.kid);
  if (!jwk || !crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), crypto.createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(sig || '', 'base64url'))) throw bad;
  if (!['accounts.google.com', 'https://accounts.google.com'].includes(claims.iss) || claims.aud !== clientId) throw bad;
  if (!(claims.exp * 1000 > Date.now()) || !claims.sub || !claims.email || ![true, 'true'].includes(claims.email_verified)) throw bad;
  return { sub: String(claims.sub), email: String(claims.email).toLowerCase() };
}
