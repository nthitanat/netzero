const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createJwtProfile } = require('../security/jwtProfile');
const VERIFIER_ONLY = false;

function configurationError() {
  const error = new Error('Authentication keys and profiles are not ready');
  error.code = 'AUTH_CONFIG_INVALID';
  return error;
}

function readProtectedFile(filename) {
  if (typeof filename !== 'string' || !path.isAbsolute(filename)) throw configurationError();
  const stat = fs.statSync(filename);
  if (!stat.isFile() || stat.size > 65536) throw configurationError();
  return fs.readFileSync(filename, 'utf8');
}

function readVerificationKeys(filename) {
  const entries = JSON.parse(readProtectedFile(filename));
  // An array preserves duplicate IDs so they can be rejected rather than silently overwritten by JSON.parse.
  if (!Array.isArray(entries) || !entries.length || entries.length > 3) throw configurationError();
  const keys = Object.create(null);
  for (const entry of entries) {
    if (!entry || typeof entry.kid !== 'string' || typeof entry.pem !== 'string' || Object.hasOwn(keys, entry.kid)) {
      throw configurationError();
    }
    keys[entry.kid] = entry.pem;
  }
  return keys;
}

function loadAuthProfiles({ env = process.env, verifierOnly = VERIFIER_ONLY } = {}) {
  try {
    const issuer = (verifierOnly && env.CHAT_JWT_ISSUER) || env.JWT_ISSUER;
    if (typeof issuer !== 'string' || !issuer ||
      (env.NODE_ENV !== 'test' && (new URL(issuer).protocol !== 'https:' || new URL(issuer).username ||
        new URL(issuer).password || new URL(issuer).search || new URL(issuer).hash))) throw configurationError();
    if (env.LOCAL_REFRESH_ENABLED !== undefined && !['true', 'false'].includes(env.LOCAL_REFRESH_ENABLED)) {
      throw configurationError();
    }
    const localRefreshEnabled = !verifierOnly && env.LOCAL_REFRESH_ENABLED === 'true';
    const accessFile = (verifierOnly && env.CHAT_JWT_ACCESS_VERIFY_KEYS_FILE) || env.JWT_ACCESS_VERIFY_KEYS_FILE;
    const accessKeys = readVerificationKeys(accessFile);
    const make = (purpose, verificationKeys, shouldSign) => createJwtProfile({
      issuer, audience: purpose === 'ACCESS' ? 'netzero-api' : 'netzero-refresh',
      tokenUse: purpose.toLowerCase(), verificationKeys,
      signingKey: shouldSign ? { kid: env[`JWT_${purpose}_KID`],
        key: readProtectedFile(env[`JWT_${purpose}_PRIVATE_KEY_FILE`]) } : undefined
    });
    const access = make('ACCESS', accessKeys, localRefreshEnabled);
    let refresh = null;
    if (localRefreshEnabled) {
      refresh = make('REFRESH', readVerificationKeys(env.JWT_REFRESH_VERIFY_KEYS_FILE), true);
      const fingerprints = new Set(Object.values(access.keys).map(key => crypto.createHash('sha256')
        .update(key.export({ type: 'spki', format: 'der' })).digest('hex')));
      for (const key of Object.values(refresh.keys)) {
        if (fingerprints.has(crypto.createHash('sha256').update(key.export({ type: 'spki', format: 'der' })).digest('hex'))) {
          throw configurationError();
        }
      }
    }
    return Object.freeze({ access, refresh, localRefreshEnabled });
  } catch {
    throw configurationError();
  }
}

let cached;
function getAuthProfiles() {
  if (!cached) cached = loadAuthProfiles();
  return cached;
}

module.exports = { loadAuthProfiles, getAuthProfiles };
