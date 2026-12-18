const { generateKeyPairSync } = require('node:crypto');
const jwt = require('jsonwebtoken');
const vectors = require('../../../tests/auth/jwt-profile-vectors.json');

// Removing profile/claim validation must let a forged recipient/purpose through and fail these tests.
const nowSeconds = 1800000000;
let keys;
beforeAll(() => { keys = generateKeyPairSync('rsa', { modulusLength: 3072 }); });
const api = () => require('./jwtProfile');
const profile = () => api().createJwtProfile({
  issuer: 'urn:netzero:test', audience: 'netzero-api', tokenUse: 'access',
  actorIdClaim: 'userId', roles: ['user', 'admin', 'seller', 'community_head'],
  allowedClientIds: ['netzero-public', 'glocal-netzero-session'],
  verificationKeys: { 'access-1': keys.publicKey },
  signingKey: { kid: 'access-1', key: keys.privateKey }
});
const claims = () => ({
  iss: 'urn:netzero:test', aud: 'netzero-api', sub: '7', userId: 7,
  email: 'buyer@example.test', role: 'user', token_use: 'access',
  sid: Buffer.alloc(32, 1).toString('base64url'), jti: Buffer.alloc(32, 2).toString('base64url'),
  client_id: 'netzero-public', credential_generation: 3,
  iat: nowSeconds, nbf: nowSeconds, exp: nowSeconds + 900
});
const signed = (payload = claims(), header = {}) => jwt.sign(payload, keys.privateKey, {
  algorithm: 'RS256', header: { typ: 'at+jwt', kid: 'access-1', ...header }
});

test('accepts the intended actor and preserves business claims', () => {
  expect(api().verifyAccessToken({ token: signed(), profile: profile(), nowSeconds })).toMatchObject({
    userId: 7, role: 'user', email: 'buyer@example.test', sub: '7'
  });
});
test.each(vectors)('rejects $name before establishing an actor', vector => {
  const payload = { ...claims(), ...vector.payload };
  for (const name of vector.remove || []) delete payload[name];
  expect(() => api().verifyAccessToken({ token: signed(payload, vector.header), profile: profile(), nowSeconds })).toThrow();
});
test('never accepts unsigned or HMAC tokens as RSA access credentials', () => {
  const hmac = jwt.sign(claims(), 'untrusted-test-hmac-key', { algorithm: 'HS256' });
  const unsigned = jwt.sign(claims(), null, { algorithm: 'none' });
  for (const token of [hmac, unsigned]) {
    expect(() => api().verifyAccessToken({ token, profile: profile(), nowSeconds })).toThrow();
  }
});
test('expires access and cannot authorize a refresh with the access profile', () => {
  expect(() => api().verifyAccessToken({ token: signed(), profile: profile(), nowSeconds: nowSeconds + 931 })).toThrow();
  expect(() => api().verifyRefreshToken({ token: signed(), profile: profile(), nowSeconds })).toThrow();
});
test('same-second issuance has unique credentials and complete actor/session fields', () => {
  const input = { actor: { userId: 7, email: 'buyer@example.test', role: 'user' },
    session: { id: claims().sid, clientId: 'netzero-public', credentialGeneration: 3 }, profile: profile(), nowSeconds };
  const first = api().issueAccessToken(input);
  const second = api().issueAccessToken(input);
  expect(first).not.toBe(second);
  const actor = api().verifyAccessToken({ token: first, profile: profile(), nowSeconds });
  expect(actor).toMatchObject({ userId: 7, role: 'user', credential_generation: 3, exp: 1800000900 });
});
test('rejects weak or symmetric verification material at configuration time', () => {
  expect(() => api().createJwtProfile({ issuer: 'urn:netzero:test', audience: 'netzero-api', tokenUse: 'access',
    verificationKeys: { wrong: 'placeholder' } })).toThrow();
  const weak = generateKeyPairSync('rsa', { modulusLength: 2048 });
  expect(() => api().createJwtProfile({ issuer: 'urn:netzero:test', audience: 'netzero-api', tokenUse: 'access',
    verificationKeys: { weak: weak.publicKey } })).toThrow();
});
test('default profile accepts netzero-line-liff tokens', () => {
  const defaults = api().createJwtProfile({ issuer: 'urn:netzero:test', audience: 'netzero-api', tokenUse: 'access',
    verificationKeys: { 'access-1': keys.publicKey }, signingKey: { kid: 'access-1', key: keys.privateKey } });
  const token = signed({ ...claims(), client_id: 'netzero-line-liff' });
  expect(api().verifyAccessToken({ token, profile: defaults, nowSeconds })).toMatchObject({ client_id: 'netzero-line-liff' });
  expect(() => api().verifyAccessToken({ token: signed({ ...claims(), client_id: 'netzero-other' }), profile: defaults, nowSeconds }))
    .toThrow();
});
