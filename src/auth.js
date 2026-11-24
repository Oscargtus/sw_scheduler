// Sign-in. In production Cloudflare Access sits in front of the Worker, asks for
// a one-time code by email and forwards a signed JWT in Cf-Access-Jwt-Assertion.
// We verify that JWT ourselves (signature, issuer, audience, expiry) so a request
// that bypasses Access gets nothing. Roles come from our own data:
//   admin   – email in the admins table or in ADMIN_EMAILS
//   student – email matches an active student's profile email
// Locally (no Access) DEV_AUTH=1 enables a cookie-based "sign in as" for testing.

import { createRemoteJWKSet, jwtVerify } from 'jose';

export class AuthError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const normalizeEmail = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : '');

export function parseEmailList(value) {
  return String(value || '')
    .split(/[,\s]+/)
    .map(normalizeEmail)
    .filter(Boolean);
}

export function teamDomainUrl(value) {
  const raw = String(value || '').trim().replace(/\/+$/, '');
  if (!raw) return '';
  return raw.startsWith('https://') ? raw : `https://${raw.replace(/^http:\/\//, '')}`;
}

const keySets = new Map();
function remoteKeys(teamDomain) {
  if (!keySets.has(teamDomain)) keySets.set(teamDomain, createRemoteJWKSet(new URL(`${teamDomain}/cdn-cgi/access/certs`)));
  return keySets.get(teamDomain);
}

/** Verifies a Cloudflare Access JWT and returns the email in it. `keys` is injectable for tests. */
export async function verifyAccessJwt(token, { teamDomain, audience, keys }) {
  if (!token) throw new AuthError(401, 'Sign in required.', 'no_token');
  try {
    const { payload } = await jwtVerify(token, keys || remoteKeys(teamDomain), {
      issuer: teamDomain,
      audience,
      algorithms: ['RS256'],
      clockTolerance: 30,
    });
    const email = normalizeEmail(payload.email);
    if (!email) throw new AuthError(401, 'This sign-in has no email.', 'no_email');
    return email;
  } catch (err) {
    if (err instanceof AuthError) throw err;
    throw new AuthError(401, 'Your sign-in is not valid or has expired. Reload the page to sign in again.', 'bad_token');
  }
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Dev sign-in is allowed only with DEV_AUTH=1, on localhost, and when Access is not configured. */
export function devAuthEnabled(env, url) {
  return env.DEV_AUTH === '1' && !teamDomainUrl(env.TEAM_DOMAIN) && LOCAL_HOSTS.has(url.hostname);
}

export function readCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return '';
}

/** Returns the signed-in email or throws AuthError. */
export async function identify(request, env, url) {
  const teamDomain = teamDomainUrl(env.TEAM_DOMAIN);
  if (teamDomain) {
    if (!env.POLICY_AUD) throw new AuthError(503, 'Sign-in is not fully configured (POLICY_AUD is missing).', 'not_configured');
    return verifyAccessJwt(request.headers.get('cf-access-jwt-assertion'), { teamDomain, audience: env.POLICY_AUD });
  }
  if (devAuthEnabled(env, url)) {
    const email = normalizeEmail(readCookie(request, 'dev_email'));
    if (!email) throw new AuthError(401, 'Sign in required.', 'dev_login');
    return email;
  }
  throw new AuthError(503, 'Sign-in is not configured.', 'not_configured');
}

/**
 * Pure role decision.
 * @param {string} email
 * @param {{ admins: string[], bootstrapAdmins: string[], students: { id: number, email: string, active: boolean, isPlaceholder?: boolean }[] }} data
 * @returns {{ role: 'admin' | 'student' | null, studentId: number | null }}
 */
export function roleFor(email, { admins = [], bootstrapAdmins = [], students = [] }) {
  const e = normalizeEmail(email);
  const student = e ? students.find((s) => !s.isPlaceholder && normalizeEmail(s.email) === e) : null;
  if (e && (bootstrapAdmins.includes(e) || admins.includes(e))) return { role: 'admin', studentId: student?.id ?? null };
  if (student && student.active) return { role: 'student', studentId: student.id };
  return { role: null, studentId: null };
}
