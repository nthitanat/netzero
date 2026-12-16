const express = require('express');
const http = require('node:http');
const cors = require('cors');
const helmet = require('helmet');
const config = require('./src/config/env');
const { createRequestLifecycle } = require('./src/middleware/requestLifecycle');

// Import configuration and middleware
const { testConnection, withDatabaseRead, closePool } = require('./src/config/database');
const { errorHandler, notFound } = require('./src/middleware/errorHandler');

// Import routes
const chatRoutes = require('./src/routes/chatRoutes');
const productSurveyRoutes = require('./src/routes/productSurveyRoutes');
const systemRoutes = require('./src/routes/systemRoutes');

// Initialize Express app
const app = express();
const port = config.port;
const apiPrefix = config.apiPrefix;
const apiVersion = config.apiVersion;

// Trust proxy for rate limiting behind reverse proxy
app.set('trust proxy', config.isProduction ? 1 : false);
app.use(createRequestLifecycle());

// Security middleware
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"]
      }
    }
  })
);

// CORS configuration
const corsOptions = {
  origin: config.cors.origins,
  credentials: true,
  optionsSuccessStatus: 200,
  exposedHeaders: ['X-Request-ID']
};

app.use(cors(corsOptions));

// Body parsing middleware
app.use(express.json({ limit: config.bodyLimit }));
app.use(express.urlencoded({ extended: true, limit: config.bodyLimit }));

// System routes
app.use('/', systemRoutes);

// API Routes
app.use(`${apiPrefix}/${apiVersion}/chat`, chatRoutes);
app.use(`${apiPrefix}/${apiVersion}/products`, productSurveyRoutes);

// 404 handler
app.use(notFound);

// Global error handler
app.use(errorHandler);

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('🛑 SIGTERM received, shutting down chat server gracefully');
  server.close(() => {
    console.log('💀 Chat server process terminated');
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  console.log('🛑 SIGINT received, shutting down chat server gracefully');
  server.close(() => {
    console.log('💀 Chat server process terminated');
    process.exit(0);
  });
});

// Start server
// Validate trusted verification material before exposing the HTTP service.
const server = http.createServer(
  { requestTimeout: 120000, headersTimeout: 15000, connectionsCheckingInterval: 1000 },
  app
);

async function startServer() {
  require('./src/config/authProfiles').getAuthProfiles();
  if (config.productSurvey.idempotencyEnabled) {
    await withDatabaseRead(async (tx) => {
      await tx.execute('SELECT operation_key, input_hash FROM products_survey_response LIMIT 0');
    });
  }
  server.listen(Number(port), '0.0.0.0', async () => {
    console.log('🚀 NetZero Chat Server Starting...');
    console.log('═══════════════════════════════════════');
    console.log(`📍 Environment: ${config.env}`);
    console.log(`🌐 Server: http://0.0.0.0:${port}`);
    console.log(`🔗 Health Check: http://localhost:${port}/health`);
    console.log(`🗄️  Database Test: http://localhost:${port}/db-test`);
    console.log(`📚 API Base: http://127.0.0.1:${port}${apiPrefix}/${apiVersion}`);
    console.log(`💬 Chat API: http://127.0.0.1:${port}${apiPrefix}/${apiVersion}/chat`);
    console.log('═══════════════════════════════════════');

    // Test database connection on startup
    console.log('🔍 Testing database connection...');
    const isConnected = await testConnection();

    if (isConnected) {
      console.log('✅ Chat Server - Database connected successfully');
    } else {
      console.log('❌ Database connection failed');
      console.log('⚠️  Chat server started but database is not available');
    }

    console.log('🎉 NetZero Chat Server is ready!');
    console.log(`💬 Ready to handle chat requests for chat applications`);
  });
}

startServer().catch(async (error) => {
  console.error('Chat startup readiness failed:', error.code || 'STARTUP_FAILED');
  try {
    await closePool();
  } finally {
    process.exitCode = 1;
  }
});

module.exports = app;
