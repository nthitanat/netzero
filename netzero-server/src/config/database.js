const mysql = require('mysql2/promise');
const config = require('./env');
const { createTransactionRunner, createReadRunner } = require('./withTransaction');

const pool = mysql.createPool(config.database);

async function testConnection() {
  try {
    await withDatabaseRead((tx) => tx.query('SELECT 1'));
    return true;
  } catch (error) {
    console.error('Database connection failed:', error.code || 'DATABASE_ERROR');
    return false;
  }
}

const withTransaction = createTransactionRunner(pool);
const withDatabaseRead = createReadRunner(pool);

async function closePool() {
  await pool.end();
}

module.exports = { pool, testConnection, withTransaction, withDatabaseRead, closePool };
