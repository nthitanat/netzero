const { createHash, randomBytes, timingSafeEqual } = require('node:crypto');
const { applicationError } = require('../errors/applicationError');

const ref = () => randomBytes(32).toString('base64url');
const refPattern = /^[A-Za-z0-9_-]{43}$/;
const isRef = value => typeof value === 'string' && refPattern.test(value);
const hash = value => createHash('sha256').update(value).digest('hex');
const equal = (stored, value) => String(stored) === value;
const sec = value => Math.floor(Number(value) / 1000);
const fail = (code, message = 'Sign-in request could not proceed') => applicationError(code, message);
const challengeFor = verifier => createHash('sha256').update(verifier, 'ascii').digest('base64url');
function verifyCsrf(expected, value) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value) ||
    !timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(value, 'hex'))) throw fail('CSRF_REJECTED');
}
function httpsUrl(value, { allowHash = false } = {}) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || (!allowHash && url.hash) || url.href !== value) {
    throw fail('AUTH_NOT_READY');
  }
  return url;
}
async function one(database, sql, args) {
  const [rows] = await database.execute(sql, args);
  return rows[0];
}
module.exports = { ref, isRef, hash, equal, sec, fail, challengeFor, verifyCsrf, httpsUrl, one };
