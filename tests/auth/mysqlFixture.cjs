const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const mysql = require('../../netzero-server/node_modules/mysql2/promise');
const root = path.resolve(__dirname, '../..');

async function createDisposableDatabase() {
  const filename = process.env.FEDERATION_MYSQL_TEST_CONFIG ||
    path.join(root, '.superpowers/sdd/2026-11-10-federation-execution/mysql-test-config.json');
  if (path.basename(filename) !== 'mysql-test-config.json') throw new Error('Provide the protected disposable test configuration');
  const scratch = path.dirname(path.resolve(filename));
  const config = JSON.parse(fs.readFileSync(filename, 'utf8'));
  if (config.host !== '127.0.0.1' || config.database !== 'federation_test' ||
    !/^[a-f0-9]{64}$/.test(config.container) || path.resolve(config.passwordFile) !== path.join(scratch, 'mysql-test-password')) {
    throw new Error('Refusing a non-disposable database target');
  }
  const inspected = JSON.parse(execFileSync('docker', ['inspect', config.container], { encoding: 'utf8' }))[0];
  if (inspected.Name !== '/federation-mysql-test-20261110' || inspected.Config.Image !== 'mysql:8.4.5' ||
    inspected.NetworkSettings.Ports['3306/tcp']?.[0]?.HostPort !== String(config.port)) throw new Error('Disposable container binding changed');
  const options = { host: config.host, port: config.port, user: config.user,
    password: fs.readFileSync(config.passwordFile, 'utf8'), timezone: 'Z', connectionLimit: 12, multipleStatements: false };
  const control = await mysql.createConnection(options);
  const name = 'federation_' + crypto.randomBytes(8).toString('hex');
  await control.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
  const pool = mysql.createPool({ ...options, database: name });
  return { pool, name, options,
    async apply(relativePath) { await pool.query(fs.readFileSync(path.join(root, relativePath), 'utf8')); },
    async close() {
      await pool.end();
      if (!/^federation_[a-f0-9]{16}$/.test(name)) throw new Error('Unsafe fixture cleanup target');
      await control.query(`DROP DATABASE \`${name}\``);
      await control.end();
    }
  };
}
function bindUsers(pool) {
  const users = require('../../netzero-server/src/models/User');
  return { ...users,
    findByEmail: (email, options = {}) => users.findByEmail(email, { ...options, tx: options.tx || pool }),
    findById: (id, options = {}) => users.findById(id, { ...options, tx: options.tx || pool }),
    emailExists: (email, excluded = null, options = {}) => users.emailExists(email, excluded, { ...options, tx: options.tx || pool })
  };
}
module.exports = { createDisposableDatabase, bindUsers };
