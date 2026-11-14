const { one } = require('../security/handoffProof');
function readAttempt(id, db, lock = false) {
  return one(db, 'SELECT * FROM handoff_attempts WHERE id=?' + (lock ? ' FOR UPDATE' : ''), [id]);
}
function readPreparation(hash, db, lock = false) {
  return one(db, 'SELECT * FROM handoff_attempts WHERE preparation_hash=?' + (lock ? ' FOR UPDATE' : ''), [hash]);
}
function readGrant(hash, db, lock = false) {
  return one(db, 'SELECT * FROM handoff_grants WHERE code_hash=?' + (lock ? ' FOR UPDATE' : ''), [hash]);
}
module.exports = { readAttempt, readPreparation, readGrant };
