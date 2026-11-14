const { timingSafeEqual } = require('node:crypto');
const { one, isRef, hash, httpsUrl } = require('../security/handoffProof');
const CLIENT_ID = 'glocal-netzero-session';
function createAuthClients(database) {
  let registered;
  async function find(clientId, tx = database) {
    if (clientId !== CLIENT_ID) return null;
    const row = await one(tx, 'SELECT * FROM auth_clients WHERE client_id=? AND is_active=1', [clientId]);
    if (!row || !/^[a-f0-9]{64}$/.test(String(row.secret_hash))) return null;
    return { redirectUri: httpsUrl(String(row.redirect_uri)).href, secretHash: String(row.secret_hash) };
  }
  async function authenticate(proof, tx) {
    if (!isRef(proof?.secret)) return false;
    const client = await find(proof.clientId, tx);
    return Boolean(client && timingSafeEqual(Buffer.from(client.secretHash, 'hex'), Buffer.from(hash(proof.secret), 'hex')));
  }
  async function verify() {
    registered = await find(CLIENT_ID);
    return Boolean(registered);
  }
  function isRegisteredProof(proof) {
    return Boolean(registered && proof?.clientId === CLIENT_ID && isRef(proof.secret) &&
      timingSafeEqual(Buffer.from(registered.secretHash, 'hex'), Buffer.from(hash(proof.secret), 'hex')));
  }
  return { find, authenticate, verify, isRegisteredProof };
}
module.exports = { createAuthClients, CLIENT_ID };
