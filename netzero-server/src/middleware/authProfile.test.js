const { generateKeyPairSync } = require('node:crypto');
const jwt = require('jsonwebtoken');
jest.mock('../config/env', () => ({ jwt: {}, surveyMonkey: {} }));
jest.mock('../config/authProfiles', () => ({ getAuthProfiles: jest.fn() }), { virtual: true });
jest.mock('../models/User', () => ({ findById: jest.fn() }));
const config = require('../config/env');
const { getAuthProfiles } = require('../config/authProfiles');
const User = require('../models/User');
const middleware = require('./auth');
const { createJwtProfile, issueAccessToken } = require('../security/jwtProfile');
const keys = generateKeyPairSync('rsa', { modulusLength: 3072 });
const now = Math.floor(Date.now() / 1000);
const profile = createJwtProfile({ issuer: 'urn:netzero:test', audience: 'netzero-api', tokenUse: 'access',
  verificationKeys: { access: keys.publicKey }, signingKey: { kid: 'access', key: keys.privateKey } });
const valid = issueAccessToken({ actor: { userId: 7, email: 'buyer@example.test', role: 'user' },
  session: { id: Buffer.alloc(32, 1).toString('base64url'), clientId: 'netzero-public', credentialGeneration: 0 },
  profile, nowSeconds: now });
const wrong = jwt.sign({ ...jwt.decode(valid), aud: 'asem-api' }, keys.privateKey,
  { algorithm: 'RS256', header: { kid: 'access', typ: 'at+jwt' } });
function response() { return { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } }; }
beforeEach(() => {
  config.jwt.secret = keys.publicKey.export({ type: 'spki', format: 'pem' });
  getAuthProfiles.mockReturnValue({ access: profile });
  User.findById.mockResolvedValue({ userId: 7, email: 'buyer@example.test', role: 'seller' });
});
test('resource middleware rejects a correctly signed token for a different audience', () => {
  const req = { headers: { authorization: `Bearer ${wrong}` } }; const res = response(); const next = jest.fn();
  middleware.authenticateToken(req, res, next);
  expect(res.statusCode).toBe(403); expect(next).not.toHaveBeenCalled(); expect(req.user).toBeUndefined();
});
test('optional authentication does not establish an actor from a wrong-profile token', async () => {
  const req = { headers: { authorization: `Bearer ${wrong}` } }; const next = jest.fn();
  await middleware.optionalAuth(req, response(), next);
  expect(req.user).toBeUndefined(); expect(next).toHaveBeenCalledTimes(1);
});
test('valid resource access preserves actor and optional auth reloads the current local role', async () => {
  const req = { headers: { authorization: `Bearer ${valid}` } }; const next = jest.fn();
  middleware.authenticateToken(req, response(), next); expect(req.user.userId).toBe(7);
  await middleware.optionalAuth(req, response(), next); expect(req.user.role).toBe('seller');
});
