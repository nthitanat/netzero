const { pool } = require('../config/database');

const PUBLIC_USER_COLUMNS = `
  id, email, firstName, lastName, role, profileImage, phoneNumber,
  address, isActive, emailVerified, lastLogin, createdAt, updatedAt
`;
const UPDATE_COLUMNS = Object.freeze({
  firstName: 'firstName',
  lastName: 'lastName',
  profileImage: 'profileImage',
  phoneNumber: 'phoneNumber',
  address: 'address'
});

function mapUser(row) {
  return {
    userId: row.id,
    email: row.email,
    firstName: row.firstName,
    lastName: row.lastName,
    role: row.role,
    profileImage: row.profileImage,
    phoneNumber: row.phoneNumber,
    address: row.address,
    isActive: Boolean(row.isActive),
    emailVerified: Boolean(row.emailVerified),
    lastLogin: row.lastLogin,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...(row.password !== undefined && { passwordHash: row.password }),
    ...(row.credential_generation !== undefined && {
      credentialGeneration: row.credential_generation
    })
  };
}

async function lockAuthState({ userId, tx }) {
  if (!tx || typeof tx.execute !== 'function')
    throw new Error('Authentication account lock requires a transaction');
  const [rows] = await tx.execute(
    `SELECT ${PUBLIC_USER_COLUMNS}, password, credential_generation
    FROM users WHERE id=? FOR UPDATE`,
    [userId]
  );
  return rows[0] ? mapUser(rows[0]) : null;
}

async function insert(user, { tx } = {}) {
  const database = tx || pool;
  const [result] = await database.execute(
    `
    INSERT INTO users (email, password, firstName, lastName, role,
      profileImage, phoneNumber, address)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `,
    [
      user.email,
      user.passwordHash,
      user.firstName,
      user.lastName,
      user.role,
      user.profileImage ?? null,
      user.phoneNumber ?? null,
      user.address ?? null
    ]
  );
  return result.insertId;
}

async function findByEmail(email, { tx, authState = false } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    `
    SELECT ${PUBLIC_USER_COLUMNS}, password${authState ? ', credential_generation' : ''} FROM users
    WHERE email = ? AND isActive = TRUE
  `,
    [email]
  );
  return rows[0] ? mapUser(rows[0]) : null;
}

async function findById(userId, { includePassword = false, authState = false, tx } = {}) {
  const database = tx || pool;
  const passwordColumn = includePassword ? ', password' : '';
  const [rows] = await database.execute(
    `
    SELECT ${PUBLIC_USER_COLUMNS}${passwordColumn}${authState ? ', credential_generation' : ''} FROM users
    WHERE id = ? AND isActive = TRUE
  `,
    [userId]
  );
  return rows[0] ? mapUser(rows[0]) : null;
}

async function updateById(userId, updates, { tx } = {}) {
  const database = tx || pool;
  const fields = Object.entries(updates).filter(([name]) => UPDATE_COLUMNS[name]);
  if (fields.length === 0) return false;
  const assignments = fields.map(([name]) => `${UPDATE_COLUMNS[name]} = ?`).join(', ');
  const values = fields.map(([, value]) => value);
  const [result] = await database.execute(
    `
    UPDATE users SET ${assignments}, updatedAt = CURRENT_TIMESTAMP
    WHERE id = ? AND isActive = TRUE
  `,
    [...values, userId]
  );
  return result.affectedRows > 0;
}

async function updatePasswordHash(userId, passwordHash, { tx, expectedGeneration } = {}) {
  if (!tx || !Number.isSafeInteger(expectedGeneration))
    throw new Error('Password mutation requires locked account generation');
  const [result] = await tx.execute(
    `
    UPDATE users SET password = ?, credential_generation = credential_generation + 1, updatedAt = CURRENT_TIMESTAMP
    WHERE id = ? AND isActive = TRUE AND credential_generation = ?
  `,
    [passwordHash, userId, expectedGeneration]
  );
  return result.affectedRows > 0;
}

async function updateLastLogin(userId, { tx } = {}) {
  const database = tx || pool;
  const [result] = await database.execute(
    `
    UPDATE users SET lastLogin = CURRENT_TIMESTAMP, updatedAt = CURRENT_TIMESTAMP
    WHERE id = ? AND isActive = TRUE
  `,
    [userId]
  );
  return result.affectedRows > 0;
}

async function deactivate(userId, { tx } = {}) {
  const database = tx || pool;
  const [result] = await database.execute(
    `
    UPDATE users SET isActive = FALSE, updatedAt = CURRENT_TIMESTAMP
    WHERE id = ? AND isActive = TRUE
  `,
    [userId]
  );
  return result.affectedRows > 0;
}

async function reactivate(userId, { tx }) {
  if (!tx || typeof tx.execute !== 'function')
    throw new Error('Account reactivation requires a transaction');
  const [result] = await tx.execute(
    `
    UPDATE users SET isActive = TRUE, updatedAt = CURRENT_TIMESTAMP
    WHERE id = ? AND isActive = FALSE
  `,
    [userId]
  );
  return result.affectedRows > 0;
}

async function emailExists(email, excludeUserId = null, { tx, includeInactive = false } = {}) {
  const database = tx || pool;
  const active = includeInactive ? '' : ' AND isActive = TRUE';
  const query =
    excludeUserId === null
      ? `SELECT id FROM users WHERE email = ?${active} LIMIT 1`
      : `SELECT id FROM users WHERE email = ? AND id <> ?${active} LIMIT 1`;
  const values = excludeUserId === null ? [email] : [email, excludeUserId];
  const [rows] = await database.execute(query, values);
  return rows.length > 0;
}

async function findAll({ limit, offset }, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    `
    SELECT ${PUBLIC_USER_COLUMNS} FROM users WHERE isActive = TRUE
    ORDER BY createdAt DESC LIMIT ? OFFSET ?
  `,
    [String(limit), String(offset)]
  );
  return rows.map(mapUser);
}

async function countActive({ tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    'SELECT COUNT(*) AS count FROM users WHERE isActive = TRUE'
  );
  return rows[0].count;
}

module.exports = {
  lockAuthState,
  insert,
  findByEmail,
  findById,
  updateById,
  updatePasswordHash,
  updateLastLogin,
  deactivate,
  reactivate,
  emailExists,
  findAll,
  countActive
};
