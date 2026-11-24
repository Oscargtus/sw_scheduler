import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SignJWT, generateKeyPair, exportJWK, createLocalJWKSet } from 'jose';
import { roleFor, verifyAccessJwt, parseEmailList, teamDomainUrl, devAuthEnabled, identify, AuthError } from '../src/auth.js';

const students = [
  { id: 1, email: 'Torry@Example.edu', active: true },
  { id: 2, email: 'gone@example.edu', active: false },
  { id: 3, email: '', active: true },
  { id: 8, email: 'tofill@example.edu', active: true, isPlaceholder: true },
];

test('roleFor: admins from config and from the table win', () => {
  assert.deepEqual(roleFor('Boss@Example.edu', { bootstrapAdmins: ['boss@example.edu'], students }), { role: 'admin', studentId: null });
  assert.deepEqual(roleFor('helper@example.edu', { admins: ['helper@example.edu'], students }), { role: 'admin', studentId: null });
  assert.deepEqual(roleFor('torry@example.edu', { admins: ['torry@example.edu'], students }), { role: 'admin', studentId: 1 });
});

test('roleFor: students by email, case-insensitive; inactive, placeholder and unknown get nothing', () => {
  assert.deepEqual(roleFor(' TORRY@example.edu ', { students }), { role: 'student', studentId: 1 });
  assert.deepEqual(roleFor('gone@example.edu', { students }), { role: null, studentId: null });
  assert.deepEqual(roleFor('tofill@example.edu', { students }), { role: null, studentId: null });
  assert.deepEqual(roleFor('stranger@example.edu', { students }), { role: null, studentId: null });
  assert.deepEqual(roleFor('', { students }), { role: null, studentId: null });
});

test('config helpers', () => {
  assert.deepEqual(parseEmailList(' A@x.edu, b@y.edu  c@z.edu,'), ['a@x.edu', 'b@y.edu', 'c@z.edu']);
  assert.equal(teamDomainUrl('fao.cloudflareaccess.com/'), 'https://fao.cloudflareaccess.com');
  assert.equal(teamDomainUrl(''), '');
  const local = new URL('http://localhost:8787/api/me');
  const remote = new URL('https://sw-scheduler.example.workers.dev/api/me');
  assert.equal(devAuthEnabled({ DEV_AUTH: '1' }, local), true);
  assert.equal(devAuthEnabled({ DEV_AUTH: '1' }, remote), false);
  assert.equal(devAuthEnabled({ DEV_AUTH: '1', TEAM_DOMAIN: 'x.cloudflareaccess.com' }, local), false);
  assert.equal(devAuthEnabled({}, local), false);
});

test('verifyAccessJwt accepts only valid tokens for this app', async () => {
  const teamDomain = 'https://fao.cloudflareaccess.com';
  const audience = 'aud-123';
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const other = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' };
  const keys = createLocalJWKSet({ keys: [jwk] });
  const sign = (claims, { key = privateKey, exp = '1h' } = {}) =>
    new SignJWT({ email: 'Torry@Example.edu', ...claims })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(claims.iss ?? teamDomain)
      .setAudience(claims.aud ?? audience)
      .setIssuedAt()
      .setExpirationTime(exp)
      .sign(key);

  assert.equal(await verifyAccessJwt(await sign({}), { teamDomain, audience, keys }), 'torry@example.edu');

  const rejects = async (token, code) => {
    await assert.rejects(verifyAccessJwt(token, { teamDomain, audience, keys }), (err) => err instanceof AuthError && err.status === 401 && err.code === code);
  };
  await rejects(await sign({ aud: 'another-app' }), 'bad_token');
  await rejects(await sign({ iss: 'https://evil.cloudflareaccess.com' }), 'bad_token');
  await rejects(await sign({}, { exp: Math.floor(Date.now() / 1000) - 3600 }), 'bad_token');
  await rejects(await sign({}, { key: other.privateKey }), 'bad_token');
  await rejects(await sign({ email: '' }), 'no_email');
  await rejects('', 'no_token');
  await rejects('not-a-jwt', 'bad_token');
});

test('identify fails closed when sign-in is not configured', async () => {
  const url = new URL('http://localhost:8787/api/me');
  const req = (cookie) => new Request(url, { headers: cookie ? { cookie } : {} });
  const status = (p) => p.then(() => 200, (e) => e.status);
  assert.equal(await status(identify(req('dev_email=a@b.edu'), {}, url)), 503);
  assert.equal(await status(identify(req(), { TEAM_DOMAIN: 'x.cloudflareaccess.com' }, url)), 503);
  // Access configured: the dev cookie is ignored and a missing JWT is 401.
  assert.equal(await status(identify(req('dev_email=a@b.edu'), { TEAM_DOMAIN: 'x.cloudflareaccess.com', POLICY_AUD: 'aud', DEV_AUTH: '1' }, url)), 401);
  assert.equal(await status(identify(req(), { DEV_AUTH: '1' }, url)), 401);
  assert.equal(await identify(req('dev_email=A%40b.edu'), { DEV_AUTH: '1' }, url), 'a@b.edu');
});
