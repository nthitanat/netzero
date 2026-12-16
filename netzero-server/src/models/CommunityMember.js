const { pool } = require('../config/database');

const SQL_ALIAS = /^[a-z]+$/;
const HEAD_COMMUNITIES_OF_USER =
  'SELECT cm.community_id FROM community_members cm ' +
  'JOIN users u ON u.id = cm.user_id AND u.isActive = 1 ' +
  "WHERE cm.user_id = ? AND cm.role = 'head'";

// Locks only the membership rows, so a concurrent demotion or removal waits for the caller.
function lockSuffix(lock, tx) {
  if (!lock) return '';
  if (lock !== 'share') throw new Error('Unsupported membership lock');
  if (!tx || typeof tx.execute !== 'function') {
    throw new Error('Membership lock requires a transaction');
  }
  return ' FOR SHARE OF cm';
}

async function findRole({ communityId, userId }, { tx, lock } = {}) {
  const suffix = lockSuffix(lock, tx);
  const database = tx || pool;
  const [rows] = await database.execute(
    'SELECT cm.role FROM community_members cm ' +
      'JOIN users u ON u.id = cm.user_id AND u.isActive = 1 ' +
      'WHERE cm.community_id = ? AND cm.user_id = ?' +
      suffix,
    [communityId, userId]
  );
  return rows[0]?.role ?? null;
}

async function listHeadCommunityIds({ userId }, { tx, lock } = {}) {
  const suffix = lockSuffix(lock, tx);
  const database = tx || pool;
  const [rows] = await database.execute(HEAD_COMMUNITIES_OF_USER + suffix, [userId]);
  return rows.map((row) => row.community_id);
}

function checkedAlias(alias) {
  if (!SQL_ALIAS.test(alias)) throw new Error('Invalid SQL alias');
  return alias;
}

function managedProductCondition({ alias, userId }) {
  const table = checkedAlias(alias);
  return {
    clause: `(${table}.user_id = ? OR ${table}.community_id IN (${HEAD_COMMUNITIES_OF_USER}))`,
    values: [userId, userId]
  };
}

function managedEventCondition({ alias, userId }) {
  const table = checkedAlias(alias);
  return {
    clause: `(${table}.organizer_user_id = ? OR ${table}.community_id IN (${HEAD_COMMUNITIES_OF_USER}))`,
    values: [userId, userId]
  };
}

module.exports = {
  findRole,
  listHeadCommunityIds,
  managedProductCondition,
  managedEventCondition
};
