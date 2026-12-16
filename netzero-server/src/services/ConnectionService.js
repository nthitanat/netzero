const { testConnection } = require('../config/database');
const config = require('../config/env');

function getServerInfo({ timestamp = new Date().toISOString(), roundUptime = false } = {}) {
  return {
    uptime: roundUptime ? Math.floor(process.uptime()) : process.uptime(),
    environment: config.env,
    serverTime: timestamp,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone
  };
}

function getConnectionInfo({ client }) {
  return {
    message: 'Connection test successful',
    client,
    server: getServerInfo(),
    status: 'connected'
  };
}

async function checkDatabase() {
  const startedAt = Date.now();
  const isConnected = await testConnection();
  return {
    isConnected,
    connectionTime: `${Date.now() - startedAt}ms`
  };
}

async function getSystemStatus({ client }) {
  const database = await checkDatabase();
  const timestamp = new Date().toISOString();
  return {
    isHealthy: database.isConnected,
    status: database.isConnected ? 'healthy' : 'degraded',
    timestamp,
    data: {
      server: getServerInfo({ timestamp, roundUptime: true }),
      database: {
        connected: database.isConnected,
        connectionTime: database.connectionTime
      },
      client
    }
  };
}

function ping({ requestId }) {
  return {
    message: 'pong',
    timestamp: new Date().toISOString(),
    requestId,
    serverTime: Date.now()
  };
}

function echo(requestInfo) {
  return requestInfo;
}

module.exports = { getConnectionInfo, checkDatabase, getSystemStatus, ping, echo };
