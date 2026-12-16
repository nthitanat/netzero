const { generateKeyPairSync } = require('node:crypto');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const jwt = require('jsonwebtoken');

jest.mock('../models/User', () => ({ findById: jest.fn() }));
const User = require('../models/User');
const middleware = require('./auth');
const { createJwtProfile, issueAccessToken } = require('../security/jwtProfile');

const ISSUER = 'urn:netzero:test';
let scratch;
let valid;
let wrong;
const held = {};

beforeAll(() => {
  const keys = generateKeyPairSync('rsa', { modulusLength: 3072 });
  scratch = mkdtempSync(path.join(os.tmpdir(), 'netzero-access-test-'));
  const keysFile = path.join(scratch, 'access.json');
  writeFileSync(
    keysFile,
    JSON.stringify([
      {
        kid: 'access',
        pem: keys.publicKey.export({ type: 'spki', format: 'pem' })
      }
    ]),
    { mode: 0o600 }
  );

  const environment = {
    JWT_ISSUER: ISSUER,
    JWT_ACCESS_VERIFY_KEYS_FILE: keysFile,
    LOCAL_REFRESH_ENABLED: 'false'
  };
  for (const [name, value] of Object.entries(environment)) {
    held[name] = process.env[name];
    process.env[name] = value;
  }
  const profile = createJwtProfile({
    issuer: ISSUER,
    audience: 'netzero-api',
    tokenUse: 'access',
    verificationKeys: { access: keys.publicKey },
    signingKey: { kid: 'access', key: keys.privateKey }
  });
  const nowSeconds = Math.floor(Date.now() / 1000);
  jest.spyOn(Date, 'now').mockReturnValue(nowSeconds * 1000);
  valid = issueAccessToken({
    actor: { userId: 7, email: 'buyer@example.test', role: 'user' },
    session: {
      id: Buffer.alloc(32, 1).toString('base64url'),
      clientId: 'netzero-public',
      credentialGeneration: 0
    },
    profile,
    nowSeconds
  });
  wrong = jwt.sign({ ...jwt.decode(valid), aud: 'asem-api' }, keys.privateKey, {
    algorithm: 'RS256',
    header: { kid: 'access', typ: 'at+jwt' }
  });
});

afterAll(() => {
  jest.restoreAllMocks();
  for (const [name, value] of Object.entries(held)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  if (scratch) rmSync(scratch, { recursive: true, force: true });
});

beforeEach(() => {
  User.findById.mockResolvedValue({ userId: 7, email: 'buyer@example.test', role: 'seller' });
});

function response() {
  return {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };
}

test('resource middleware rejects a correctly signed token for a different audience', () => {
  const req = { headers: { authorization: 'Bearer ' + wrong } };
  const res = response();
  const next = jest.fn();
  middleware.authenticateToken(req, res, next);
  expect(res.statusCode).toBe(403);
  expect(next).not.toHaveBeenCalled();
  expect(req.user).toBeUndefined();
});

test('optional authentication does not establish an actor from a wrong-profile token', async () => {
  const req = { headers: { authorization: 'Bearer ' + wrong } };
  const next = jest.fn();
  await middleware.optionalAuth(req, response(), next);
  expect(req.user).toBeUndefined();
  expect(next).toHaveBeenCalledTimes(1);
});

test('valid resource access preserves actor and optional auth reloads the current local role', async () => {
  const req = { headers: { authorization: 'Bearer ' + valid } };
  const next = jest.fn();
  const res = response();
  middleware.authenticateToken(req, res, next);
  expect(res.statusCode).toBe(200);
  expect(req.user?.userId).toBe(7);
  await middleware.optionalAuth(req, response(), next);
  expect(req.user?.role).toBe('seller');
});
