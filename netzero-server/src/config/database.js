const mysql = require('mysql2/promise');
const config = require('./env');
const { createTransactionRunner } = require('./withTransaction');

const pool = mysql.createPool(config.database);

async function testConnection() {
  try {
    const connection = await pool.getConnection();
    connection.release();
    return true;
  } catch (error) {
    console.error('Database connection failed:', error.message);
    return false;
  }
}

const withTransaction = createTransactionRunner(pool);

async function closePool() {
  await pool.end();
}

module.exports = { pool, testConnection, withTransaction, closePool };
