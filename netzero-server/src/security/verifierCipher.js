const { createCipheriv, createDecipheriv, randomBytes } = require('node:crypto');
const { fail } = require('./handoffProof');

function createVerifierCipher(key, purpose = 'netzero-asem-verifier') {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw fail('AUTH_NOT_READY');
  return {
    seal(verifier, attemptId) {
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, nonce);
      cipher.setAAD(Buffer.from(purpose + ':' + attemptId));
      const data = Buffer.concat([cipher.update(verifier, 'utf8'), cipher.final()]);
      return Buffer.concat([nonce, cipher.getAuthTag(), data]);
    },
    open(data, attemptId) {
      try {
        const cipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
        cipher.setAAD(Buffer.from(purpose + ':' + attemptId));
        cipher.setAuthTag(data.subarray(12, 28));
        const verifier = Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('utf8');
        if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) throw new Error('Invalid verifier');
        return verifier;
      } catch { throw fail('INVALID_GRANT'); }
    }
  };
}
module.exports = { createVerifierCipher };
