const { test } = require('node:test');
const assert = require('node:assert/strict');
const { generateKeyPairSync } = require('node:crypto');
const jwt = require('jsonwebtoken');
const vectors = require('../../tests/auth/jwt-profile-vectors.json');
const keys = generateKeyPairSync('rsa', { modulusLength: 3072 });
const nowSeconds = 1800000000;
const api = () => require('../src/security/jwtProfile');
const profile = () => api().createJwtProfile({ issuer: 'urn:netzero:test', audience: 'netzero-api',
  tokenUse: 'access', actorIdClaim: 'userId', roles: ['user', 'admin', 'seller', 'community_head'],
  allowedClientIds: ['netzero-public', 'glocal-netzero-session'], verificationKeys: { 'access-1': keys.publicKey } });
const claims = () => ({ iss: 'urn:netzero:test', aud: 'netzero-api', sub: '7', userId: 7,
  email: 'buyer@example.test', role: 'user', token_use: 'access',
  sid: Buffer.alloc(32, 1).toString('base64url'), jti: Buffer.alloc(32, 2).toString('base64url'),
  client_id: 'netzero-public', credential_generation: 3, iat: nowSeconds, nbf: nowSeconds, exp: nowSeconds + 900 });
const signed = (payload = claims(), header = {}) => jwt.sign(payload, keys.privateKey, {
  algorithm: 'RS256', header: { typ: 'at+jwt', kid: 'access-1', ...header } });
test('chat accepts the same current main API actor using public verification keys only', () => {
  assert.equal(api().verifyAccessToken({ token: signed(), profile: profile(), nowSeconds }).userId, 7);
});
for (const vector of vectors) test(`chat rejects ${vector.name}`, () => {
  const payload = { ...claims(), ...vector.payload };
  for (const name of vector.remove || []) delete payload[name];
  // Rejection is asserted by safe code; a missing module is not a passing rejection test.
  const verifier = api();
  assert.throws(() => verifier.verifyAccessToken({ token: signed(payload, vector.header), profile: profile(), nowSeconds }),
    error => error.code === 'INVALID_TOKEN');
});
