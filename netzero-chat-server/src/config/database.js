const mysql = require('mysql2/promise');
const config = require('./env');
const { createTransactionRunner, createReadRunner } = require('./withTransaction');

const pool = mysql.createPool(config.database);
const withTransaction = createTransactionRunner(pool);
const withDatabaseRead = createReadRunner(pool);

// Database setup scripts use these single-statement helpers outside HTTP workflows.
async function executeQuery(query, params = []) {
  const [rows] = await pool.execute(query, params);
  return rows;
}

async function executeCommand(command, params = []) {
  const [result] = await pool.execute(command, params);
  return [result];
}

async function testConnection() {
  try {
    await withDatabaseRead((tx) => tx.query('SELECT 1'));
    return true;
  } catch (error) {
    console.error('Chat Server database connection failed:', error.code || 'DATABASE_ERROR');
    return false;
  }
}

async function closePool() {
  await pool.end();
}

module.exports = {
  pool,
  executeQuery,
  executeCommand,
  testConnection,
  withTransaction,
  withDatabaseRead,
  closePool
};
