const express = require('express');
const http = require('node:http');
const cors = require('cors');
const helmet = require('helmet');
const config = require('./src/config/env');
const { noStore } = require('./src/middleware/authTransport');
const { createRequestLifecycle } = require('./src/middleware/requestLifecycle');

// Import configuration and middleware
const { errorHandler, notFound } = require('./src/middleware/errorHandler');
const {
  apiLimiter,
  catalogLimiter,
  imageLimiter,
  glocalSessionLimiter
} = require('./src/middleware/rateLimiter');
const { corsOptions, securityHeaders } = require('./src/middleware');

// Import routes
const eventRoutes = require('./src/routes/eventRoutes');
const connectionRoutes = require('./src/routes/connectionRoutes');
const lineAuthRoutes = require('./src/routes/lineAuthRoutes');
const lineRoutes = require('./src/routes/lineRoutes');
const lineWebhookRoutes = require('./src/routes/lineWebhookRoutes');
const authRoutes = require('./src/routes/authRoutes');
const userRoutes = require('./src/routes/userRoutes');
const userEventRoutes = require('./src/routes/userEventRoutes');
const eventProductRoutes = require('./src/routes/eventProductRoutes');
const productRoutes = require('./src/routes/productRoutes');
const communityProfileRoutes = require('./src/routes/communityProfileRoutes');
const communityRoutes = require('./src/routes/communityRoutes');
const reservationRoutes = require('./src/routes/reservationRoutes');
const chatAppRoutes = require('./src/routes/chatAppRoutes');
const surveyRoutes = require('./src/routes/surveyRoutes');
const glocalRoutes = require('./src/routes/glocalRoutes');
const glocalProductRoutes = require('./src/routes/glocalProductRoutes');
const glocalCommunityRoutes = require('./src/routes/glocalCommunityRoutes');
const glocalCourseRoutes = require('./src/routes/glocalCourseRoutes');
const courseRoutes = require('./src/routes/courseRoutes');
const systemRoutes = require('./src/routes/systemRoutes');

// Initialize Express app
const app = express();
const port = config.port;
const apiPrefix = config.apiPrefix;
const apiVersion = config.apiVersion;
app.use(createRequestLifecycle());
app.use(
  [`${apiPrefix}/${apiVersion}/auth`, `${apiPrefix}/${apiVersion}/users/:id/password`],
  noStore
);

// Trust proxy for rate limiting behind reverse proxy
app.set('trust proxy', config.isProduction ? 1 : false);

// Security middleware
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'https:']
      }
    }
  })
);

// Custom security headers
app.use(securityHeaders);

// CORS configuration
app.use(cors(corsOptions));

// Handle preflight requests for all routes
app.options('*', cors(corsOptions));

// Rate limiting
app.use(
  require('./src/middleware/apiAdmission').createApiAdmission({
    apiLimiter,
    catalogLimiter,
    imageLimiter,
    glocalSessionLimiter,
    runtime: () => require('./src/config/federation').getFederationRuntime(),
    base: `${apiPrefix}/${apiVersion}`
  })
);

// The LINE webhook reads its own raw body (64 KB) to check the signature, so it mounts before
// the JSON parser.
app.use(`${apiPrefix}/${apiVersion}/line/webhook`, lineWebhookRoutes);

// Body parsing middleware
app.use(express.json({ limit: config.bodyLimit }));
app.use(express.urlencoded({ extended: true, limit: config.bodyLimit }));

// Verified buyer-only (LINE) sessions are limited to the routes their client policy lists
app.use(
  require('./src/middleware/clientScope').createClientScope({
    base: `${apiPrefix}/${apiVersion}`
  })
);

// System routes
app.use('/', systemRoutes);

// API Routes
app.use(`${apiPrefix}/${apiVersion}/events`, eventRoutes);
app.use(`${apiPrefix}/${apiVersion}/connection`, connectionRoutes);
// LINE sign-in mounts before the general auth router; the webhook mounts before body parsing.
app.use(`${apiPrefix}/${apiVersion}/auth/line`, lineAuthRoutes);
app.use(`${apiPrefix}/${apiVersion}/auth`, authRoutes);
app.use(`${apiPrefix}/${apiVersion}/users`, userRoutes);
app.use(`${apiPrefix}/${apiVersion}/user-events`, userEventRoutes);
app.use(`${apiPrefix}/${apiVersion}/event-products`, eventProductRoutes);
app.use(`${apiPrefix}/${apiVersion}/products`, productRoutes);
// Profile editing has more path segments than the community routes' `/:slug`; it mounts first.
app.use(`${apiPrefix}/${apiVersion}/communities`, communityProfileRoutes);
app.use(`${apiPrefix}/${apiVersion}/communities`, communityRoutes);
app.use(`${apiPrefix}/${apiVersion}/reservations`, reservationRoutes);
app.use(`${apiPrefix}/${apiVersion}/line`, lineRoutes);
app.use(`${apiPrefix}/${apiVersion}/chatapps`, chatAppRoutes);
app.use(`${apiPrefix}/${apiVersion}/surveys`, surveyRoutes);
app.use(`${apiPrefix}/${apiVersion}/glocal/products`, glocalProductRoutes);
app.use(`${apiPrefix}/${apiVersion}/glocal/communities`, glocalCommunityRoutes);
app.use(`${apiPrefix}/${apiVersion}/glocal`, glocalCourseRoutes);
app.use(`${apiPrefix}/${apiVersion}/courses`, courseRoutes);
app.use(`${apiPrefix}/${apiVersion}/glocal`, glocalRoutes);

// 404 handler
app.use(notFound);

// Global error handler
app.use(errorHandler);

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('🛑 SIGTERM received, shutting down gracefully');
  if (!server) return process.exit(0);
  server.close(() => {
    console.log('💀 Process terminated');
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  console.log('🛑 SIGINT received, shutting down gracefully');
  if (!server) return process.exit(0);
  server.close(() => {
    console.log('💀 Process terminated');
    process.exit(0);
  });
});

let server;
async function startServer() {
  const profiles = require('./src/config/authProfiles').getAuthProfiles();
  const { featureFlags, getFederationRuntime } = require('./src/config/federation');
  const { withDatabaseRead } = require('./src/config/database');
  const { verifyPipelineReadiness } = require('./src/config/pipelineReadiness');
  const { verifyAuthReadiness } = require('./src/config/authReadiness');
  await withDatabaseRead(async (tx) => {
    await verifyPipelineReadiness({
      tx,
      imageRetirementEnabled:
        config.imageRetirementEnabled || config.productImages.retirementEnabled
    });
    await verifyAuthReadiness({ database: tx, features: featureFlags() });
  });
  const federation = getFederationRuntime();
  if (federation) await federation.verify();
  // A broken LINE setup turns off only the LINE feature: this resolves to null and never throws.
  const line = await require('./src/config/lineRuntime').initLineRuntime({
    env: config,
    database: require('./src/config/database').pool,
    logger: console
  });
  if (federation || profiles.localRefreshEnabled || line) {
    const cleanup = setInterval(async () => {
      try {
        const local = profiles.localRefreshEnabled
          ? await require('./src/services/SessionCleanup').cleanupLocalSessions(
              require('./src/config/database').pool
            )
          : 0;
        const removed = local + (federation ? await federation.cleanup() : 0);
        if (removed) console.log('Expired sign-in records cleaned:', removed);
      } catch {
        console.warn('Sign-in cleanup deferred');
      }
      try {
        const removed = line ? await line.cleanup() : 0;
        if (removed) console.log('Expired LINE records cleaned:', removed);
      } catch {
        console.warn('LINE cleanup deferred');
      }
    }, 60000);
    cleanup.unref();
  }
  server = http.createServer(
    { requestTimeout: 120000, headersTimeout: 15000, connectionsCheckingInterval: 1000 },
    app
  );
  server.listen(Number(port), process.env.HTTP_HOST || '0.0.0.0', () => {
    console.log('🚀 NetZero API Server Starting...');
    console.log('═══════════════════════════════════════');
    console.log(`📍 Environment: ${config.env}`);
    console.log(`🌐 Server: http://0.0.0.0:${port}`);
    console.log(`🌐 Server (localhost): http://localhost:${port}`);
    console.log(`🔗 Health Check: http://localhost:${port}/health`);
    console.log(`🗄️  Database Test: http://localhost:${port}/db-test`);
    console.log(`📚 API Base: http://localhost:${port}${apiPrefix}/${apiVersion}`);
    console.log(`📋 Events API: http://localhost:${port}${apiPrefix}/${apiVersion}/events`);
    console.log(`🔐 Auth API: http://localhost:${port}${apiPrefix}/${apiVersion}/auth`);
    console.log(`👤 Users API: http://localhost:${port}${apiPrefix}/${apiVersion}/users`);
    console.log(`🛍️  Products API: http://localhost:${port}${apiPrefix}/${apiVersion}/products`);
    console.log(
      `📝 Reservations API: http://localhost:${port}${apiPrefix}/${apiVersion}/reservations`
    );
    console.log('═══════════════════════════════════════');
    console.log('🎉 NetZero API Server is ready!');
  });

  // Error handling for server startup
  server.on('error', (error) => {
    console.error('❌ Server startup error:', error.message);
    if (error.code === 'EADDRINUSE') {
      console.error(
        `💥 Port ${port} is already in use. Please try a different port or stop the process using this port.`
      );
    }
    process.exit(1);
  });
}
startServer().catch(async (error) => {
  console.error('NetZero startup readiness failed:', error.code || 'STARTUP_FAILED');
  try {
    await require('./src/config/database').closePool();
  } finally {
    process.exitCode = 1;
  }
});

module.exports = app;
