const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const { allowedClientIds: policyClientIds } = require('./clientPolicy');

const RANDOM_ID = /^[A-Za-z0-9_-]{43}$/;
const KEY_ID = /^[A-Za-z0-9._-]{1,64}$/;
const TOKEN_LIMIT = 16384;
const DEFAULT_ROLES = ['user', 'admin', 'seller', 'community_head'];

function authError(code) {
  const error = new Error(
    code === 'AUTH_CONFIG_INVALID'
      ? 'Invalid authentication configuration'
      : 'Invalid authentication credential'
  );
  error.code = code;
  return error;
}

function rsaKey(value, type) {
  const key =
    value instanceof crypto.KeyObject
      ? value
      : type === 'private'
        ? crypto.createPrivateKey(value)
        : crypto.createPublicKey(value);
  if (
    key.type !== type ||
    key.asymmetricKeyType !== 'rsa' ||
    key.asymmetricKeyDetails.modulusLength < 3072
  ) {
    throw authError('AUTH_CONFIG_INVALID');
  }
  return key;
}

function createJwtProfile({
  issuer,
  audience,
  tokenUse,
  verificationKeys,
  signingKey,
  actorIdClaim = 'userId',
  roles = DEFAULT_ROLES,
  allowedClientIds = policyClientIds()
}) {
  try {
    if (
      typeof issuer !== 'string' ||
      !issuer ||
      typeof audience !== 'string' ||
      !audience ||
      !['access', 'refresh'].includes(tokenUse) ||
      !['id', 'userId'].includes(actorIdClaim) ||
      !Array.isArray(roles) ||
      !roles.length ||
      roles.some((role) => typeof role !== 'string' || !role) ||
      !Array.isArray(allowedClientIds) ||
      !allowedClientIds.length ||
      allowedClientIds.some((client) => typeof client !== 'string' || !client) ||
      !verificationKeys ||
      Object.keys(verificationKeys).length < 1 ||
      Object.keys(verificationKeys).length > 3
    ) {
      throw authError('AUTH_CONFIG_INVALID');
    }
    const keys = Object.create(null);
    for (const [kid, value] of Object.entries(verificationKeys)) {
      if (!KEY_ID.test(kid)) throw authError('AUTH_CONFIG_INVALID');
      keys[kid] = rsaKey(value, 'public');
    }
    let signer;
    if (signingKey) {
      if (!KEY_ID.test(signingKey.kid) || !keys[signingKey.kid])
        throw authError('AUTH_CONFIG_INVALID');
      const key = rsaKey(signingKey.key, 'private');
      const actual = crypto.createPublicKey(key).export({ type: 'spki', format: 'der' });
      const expected = keys[signingKey.kid].export({ type: 'spki', format: 'der' });
      if (!actual.equals(expected)) throw authError('AUTH_CONFIG_INVALID');
      signer = Object.freeze({ kid: signingKey.kid, key });
    }
    return Object.freeze({
      issuer,
      audience,
      tokenUse,
      actorIdClaim,
      roles: Object.freeze([...roles]),
      allowedClientIds: Object.freeze([...allowedClientIds]),
      keys: Object.freeze(keys),
      signer,
      maxLifetimeSeconds: tokenUse === 'access' ? 900 : 604800,
      clockSkewSeconds: 30,
      typ: tokenUse === 'access' ? 'at+jwt' : 'rt+jwt'
    });
  } catch {
    throw authError('AUTH_CONFIG_INVALID');
  }
}

function verifyToken({ token, profile, nowSeconds = Math.floor(Date.now() / 1000) }, expectedUse) {
  try {
    if (
      !profile ||
      profile.tokenUse !== expectedUse ||
      typeof token !== 'string' ||
      token.length > TOKEN_LIMIT ||
      !Number.isSafeInteger(nowSeconds)
    )
      throw authError('INVALID_TOKEN');
    const decoded = jwt.decode(token, { complete: true });
    const header = decoded && decoded.header;
    if (
      !header ||
      header.alg !== 'RS256' ||
      header.typ !== profile.typ ||
      typeof header.kid !== 'string' ||
      !Object.hasOwn(profile.keys, header.kid) ||
      ['jku', 'jwk', 'x5u', 'x5c', 'crit'].some((name) => Object.hasOwn(header, name))
    ) {
      throw authError('INVALID_TOKEN');
    }
    const payload = jwt.verify(token, profile.keys[header.kid], {
      algorithms: ['RS256'],
      issuer: profile.issuer,
      audience: profile.audience,
      clockTimestamp: nowSeconds,
      clockTolerance: profile.clockSkewSeconds,
      maxAge: profile.maxLifetimeSeconds + profile.clockSkewSeconds
    });
    const id = payload[profile.actorIdClaim];
    if (
      typeof payload !== 'object' ||
      !Number.isSafeInteger(id) ||
      id <= 0 ||
      payload.sub !== String(id) ||
      payload.iss !== profile.issuer ||
      payload.aud !== profile.audience ||
      payload.token_use !== expectedUse ||
      !Number.isSafeInteger(payload.iat) ||
      !Number.isSafeInteger(payload.exp) ||
      payload.exp <= payload.iat ||
      payload.exp - payload.iat > profile.maxLifetimeSeconds ||
      payload.iat > nowSeconds + profile.clockSkewSeconds ||
      nowSeconds - payload.iat > profile.maxLifetimeSeconds + profile.clockSkewSeconds ||
      (payload.nbf !== undefined &&
        (!Number.isSafeInteger(payload.nbf) || payload.nbf >= payload.exp)) ||
      typeof payload.sid !== 'string' ||
      !RANDOM_ID.test(payload.sid) ||
      typeof payload.jti !== 'string' ||
      !RANDOM_ID.test(payload.jti) ||
      typeof payload.client_id !== 'string' ||
      !profile.allowedClientIds.includes(payload.client_id) ||
      !Number.isSafeInteger(payload.credential_generation) ||
      payload.credential_generation < 0 ||
      typeof payload.email !== 'string' ||
      !payload.email ||
      payload.email.length > 254 ||
      typeof payload.role !== 'string' ||
      !profile.roles.includes(payload.role)
    ) {
      throw authError('INVALID_TOKEN');
    }
    if (
      profile.actorIdClaim === 'id' &&
      (typeof payload.username !== 'string' ||
        !payload.username ||
        typeof payload.emailVerified !== 'boolean')
    )
      throw authError('INVALID_TOKEN');
    return payload;
  } catch {
    throw authError('INVALID_TOKEN');
  }
}

function issueToken(
  { actor, session, profile, nowSeconds = Math.floor(Date.now() / 1000), expiresAtSeconds },
  use
) {
  if (
    !profile ||
    profile.tokenUse !== use ||
    !profile.signer ||
    !Number.isSafeInteger(nowSeconds)
  ) {
    throw authError('AUTH_CONFIG_INVALID');
  }
  const exp = Math.min(
    nowSeconds + profile.maxLifetimeSeconds,
    expiresAtSeconds === undefined ? Infinity : expiresAtSeconds
  );
  const payload = {
    [profile.actorIdClaim]: actor[profile.actorIdClaim],
    email: actor.email,
    role: actor.role,
    sub: String(actor[profile.actorIdClaim]),
    sid: session.id,
    client_id: session.clientId,
    credential_generation: session.credentialGeneration,
    jti: crypto.randomBytes(32).toString('base64url'),
    token_use: use,
    iat: nowSeconds,
    nbf: nowSeconds,
    exp
  };
  if (profile.actorIdClaim === 'id') {
    payload.username = actor.username;
    payload.emailVerified = actor.emailVerified;
  }
  const token = jwt.sign(payload, profile.signer.key, {
    algorithm: 'RS256',
    issuer: profile.issuer,
    audience: profile.audience,
    header: { typ: profile.typ, kid: profile.signer.kid }
  });
  // Issuance must obey the same actor/types/time contract every consumer enforces.
  verifyToken({ token, profile, nowSeconds }, use);
  return token;
}

module.exports = {
  createJwtProfile,
  verifyAccessToken: (input) => verifyToken(input, 'access'),
  verifyRefreshToken: (input) => verifyToken(input, 'refresh'),
  issueAccessToken: (input) => issueToken(input, 'access'),
  issueRefreshToken: (input) => issueToken(input, 'refresh')
};
