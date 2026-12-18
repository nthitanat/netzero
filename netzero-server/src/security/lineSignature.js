const { createHmac, timingSafeEqual } = require('node:crypto');

// x-line-signature is base64(HMAC-SHA256(channel secret, raw body)): 32 bytes, 44 characters.
const SIGNATURE = /^[A-Za-z0-9+/]{43}=$/;
const DIGEST_BYTES = 32;

// Returns a checker that holds the channel secret in its closure. It never throws: a missing,
// garbled or wrong-length header, or a body that is not raw bytes, is simply false.
function createLineSignatureVerifier(channelSecret) {
  if (typeof channelSecret !== 'string' || channelSecret === '') {
    throw new Error('A LINE channel secret is required');
  }
  return function verifyLineSignature(rawBody, signature) {
    if (!Buffer.isBuffer(rawBody) || typeof signature !== 'string') return false;
    if (!SIGNATURE.test(signature)) return false;
    const received = Buffer.from(signature, 'base64');
    const expected = createHmac('sha256', channelSecret).update(rawBody).digest();
    if (received.length !== DIGEST_BYTES || received.length !== expected.length) return false;
    return timingSafeEqual(received, expected);
  };
}

module.exports = { createLineSignatureVerifier };
