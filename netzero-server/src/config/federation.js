const fs = require('node:fs');
const { isAbsolute } = require('node:path');
const mysql = require('mysql2/promise');
const config = require('./env');
const { getAuthProfiles } = require('./authProfiles');
const { createTransactionRunner } = require('./withTransaction');
const { createAuthClients } = require('../models/AuthClient');
const { createSessionService } = require('../services/SessionService');
const { createLocalHandoffService } = require('../services/LocalHandoffService');
const { createAsemLoginService } = require('../services/AsemLoginService');
const { createAsemIdentityAdapter } = require('../adapters/asemIdentityAdapter');
const { createAsemBreaker } = require('../services/AsemBreaker');
const { createHostedPasswordHasher } = require('../security/passwordWorker');
const { createVerifierCipher } = require('../security/verifierCipher');
const { httpsUrl, isRef, fail } = require('../security/handoffProof');
const { liffAppUrl } = require('./lineSecrets');

function featureFlags(env = process.env) {
  const flags = {};
  for (const [field, name] of Object.entries({
    localRefresh: 'LOCAL_REFRESH_ENABLED',
    localHandoff: 'GLOCAL_LOCAL_AUTH_ENABLED',
    asemSso: 'ASEM_SSO_ENABLED'
  })) {
    const value = env[name] ?? 'false';
    if (!['true', 'false'].includes(value)) throw fail('AUTH_NOT_READY');
    flags[field] = value === 'true';
  }
  return flags;
}

function secret(filename) {
  if (typeof filename !== 'string' || !isAbsolute(filename)) throw fail('AUTH_NOT_READY');
  const stat = fs.statSync(filename);
  if (!stat.isFile() || stat.size > 45) throw fail('AUTH_NOT_READY');
  const value = fs.readFileSync(filename, 'utf8').trim();
  if (!isRef(value) || Buffer.from(value, 'base64url').toString('base64url') !== value)
    throw fail('AUTH_NOT_READY');
  return value;
}

// The LIFF return is optional. An absent value leaves it off quietly; an invalid one turns off
// only this return, with one line that carries no value. Federation itself is never affected.
function readLiffCallback(env, logger) {
  if (!env.NETZERO_LIFF_APP_URL) return undefined;
  try {
    return liffAppUrl(env.NETZERO_LIFF_APP_URL);
  } catch {
    logger.warn('LIFF ASEM return disabled');
    return undefined;
  }
}

let runtime;
function getFederationRuntime(env = process.env, logger = console) {
  const flags = featureFlags(env);
  if (!flags.localHandoff && !flags.asemSso) return null;
  if (runtime) return runtime;
  if (
    !flags.localRefresh ||
    config.apiPrefix !== '/api' ||
    config.apiVersion !== 'v1' ||
    config.database.connectionLimit < 4
  )
    throw fail('AUTH_NOT_READY');
  const base = httpsUrl(env.NETZERO_AUTH_EXTERNAL_BASE_URL);
  const externalBase = base.href.replace(/\/$/, '');
  const keyText = secret(env.NETZERO_AUTH_OPERATION_KEY_FILE);
  let provider;
  let cipher;
  let standaloneCallback;
  let liffCallback;
  if (flags.asemSso) {
    const verifierKey = secret(env.NETZERO_SSO_VERIFIER_KEY_FILE);
    const clientSecret = secret(env.ASEM_SSO_CLIENT_SECRET_FILE);
    if (new Set([keyText, verifierKey, clientSecret]).size !== 3) throw fail('AUTH_NOT_READY');
    const asemBase = httpsUrl(env.ASEM_SSO_EXTERNAL_BASE_URL).href.replace(/\/$/, '');
    standaloneCallback = httpsUrl(env.NETZERO_STANDALONE_APP_URL).href;
    liffCallback = readLiffCallback(env, logger);
    provider = createAsemIdentityAdapter({
      issuer: asemBase + '/sso',
      asemBase,
      redirectUri: externalBase + '/api/v1/auth/sso/asem/callback',
      secret: clientSecret
    });
    cipher = createVerifierCipher(Buffer.from(verifierKey, 'base64url'));
  }
  const database = mysql.createPool({ ...config.database, connectionLimit: 2, queueLimit: 16 });
  const withTransaction = createTransactionRunner(database);
  const clients = flags.localHandoff ? createAuthClients(database) : undefined;
  const profiles = getAuthProfiles();
  const sessions = createSessionService({ profiles, clients, withTransaction });
  const bcryptRounds = config.auth.bcryptSaltRounds;
  const passwordHasher = createHostedPasswordHasher();
  const handoff = createLocalHandoffService({
    database,
    withTransaction,
    clients,
    sessions,
    key: Buffer.from(keyText, 'base64url'),
    externalBase,
    tokenIssuer: profiles.access.issuer,
    standaloneCallback,
    liffCallback,
    bcryptRounds,
    passwordHasher
  });
  const sso = flags.asemSso
    ? createAsemLoginService({
        database,
        withTransaction,
        handoff,
        provider,
        cipher,
        breaker: createAsemBreaker({ withTransaction }),
        bcryptRounds,
        passwordHasher
      })
    : undefined;
  const cookiePath = base.pathname.replace(/\/$/, '') + '/api/v1/auth/';
  const verify = async () => {
    if (clients && !(await clients.verify())) throw fail('AUTH_NOT_READY');
  };
  const cleanup = () =>
    handoff.operations.cleanup([
      'DELETE FROM handoff_grants WHERE expires_at<=? ORDER BY expires_at LIMIT 100',
      'DELETE FROM handoff_attempts WHERE expires_at<=? ORDER BY expires_at LIMIT 100'
    ]);
  runtime = {
    database,
    flags,
    origin: base.origin,
    cookiePath,
    clients,
    handoff,
    sso,
    verify,
    cleanup
  };
  return runtime;
}
module.exports = { featureFlags, getFederationRuntime };
