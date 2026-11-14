const { one } = require('../security/handoffProof');
const map = row => row && ({ issuer: String(row.issuer), subject: String(row.subject), userId: row.user_id });
async function forUser(userId, db) {
  return map(await one(db, 'SELECT * FROM identity_links WHERE user_id=?', [userId]));
}
async function bySubject({ issuer, subject }, db) {
  return map(await one(db, 'SELECT * FROM identity_links WHERE issuer=? AND subject=?', [issuer, subject]));
}
async function insert({ issuer, subject, userId }, tx) {
  await tx.execute('INSERT INTO identity_links (issuer,subject,user_id) VALUES (?,?,?)', [issuer, subject, userId]);
}
async function remove(userId, tx) {
  await tx.execute('DELETE FROM identity_links WHERE user_id=?', [userId]);
}
module.exports = { forUser, bySubject, insert, remove };
