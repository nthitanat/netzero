/**
 * Environment Configuration Helper
 * Reads variables injected by the selected Compose environment file.
 */

const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { getPublicApiBase } = require('./publicApiBase');

const DEPLOYMENT_MODE = process.env.NODE_ENV || 'development';
const isProduction = DEPLOYMENT_MODE === 'production';
const isDevelopment = DEPLOYMENT_MODE === 'development';
const databasePasswordFile = isDevelopment && process.env.DB_PASSWORD_FILE;

console.log(`🌍 Environment Mode: ${DEPLOYMENT_MODE.toUpperCase()}`);

/**
 * Get an environment variable or its application default.
 * @param {string} key - The variable name
 * @param {*} defaultValue - Default value if not found
 * @returns {*} The environment variable value
 */
function getEnvVar(key, defaultValue = undefined) {
  return process.env[key] ?? defaultValue;
}

// A switch is exactly 'true' or 'false'; unset or empty (as Compose passes it) is false and any
// other value is null, which the feature treats as a configuration error.
function strictSwitch(value) {
  if (value === undefined || value === '' || value === 'false') return false;
  return value === 'true' ? true : null;
}

// Export configuration object
const config = {
  // Environment info
  env: DEPLOYMENT_MODE,
  isProduction,
  isDevelopment,

  // Server configuration
  port: process.env.PORT || 3001,
  apiPrefix: process.env.API_PREFIX || '/api',
  apiVersion: process.env.API_VERSION || 'v1',
  bodyLimit: getEnvVar('HTTP_BODY_LIMIT', '10mb'),

  pagination: {
    defaultPageSize: Number(getEnvVar('DEFAULT_PAGE_SIZE', '50')),
    userPageSize: Number(getEnvVar('USER_PAGE_SIZE', '20')),
    maxPageSize: Number(getEnvVar('MAX_PAGE_SIZE', '100'))
  },

  cache: {
    imageMaxAgeSeconds: Number(getEnvVar('IMAGE_CACHE_SECONDS', '86400'))
  },

  // Set false for the first image-metadata rollout, then true after backfill/audit.
  imageMetadataReadsEnabled:
    getEnvVar('IMAGE_METADATA_READS_ENABLED', isProduction ? 'false' : 'true') !== 'false',
  imageMetadataUploadsEnabled:
    getEnvVar('IMAGE_METADATA_UPLOADS_ENABLED', isProduction ? 'false' : 'true') !== 'false',
  // Records replaced and deleted image files for delayed removal. Off until the image_retirements
  // table exists; PRODUCT_IMAGE_RETIREMENT_ENABLED overrides it for products.
  imageRetirementEnabled: getEnvVar('IMAGE_RETIREMENT_ENABLED', 'false') === 'true',

  // Database configuration
  database: {
    host: getEnvVar('DB_HOST', 'localhost'),
    port: parseInt(getEnvVar('DB_PORT', '3306')),
    user: getEnvVar('DB_USER', 'netzeroadmin'),
    password: databasePasswordFile
      ? readFileSync(resolve(__dirname, '../../..', databasePasswordFile), 'utf8').replace(
          /\r?\n$/,
          ''
        )
      : getEnvVar('DB_PASSWORD'),
    database: getEnvVar('DB_NAME', 'netzero'),
    waitForConnections: true,
    connectionLimit: 10,
    connectTimeout: 5000,
    queueLimit: 60
  },

  auth: {
    bcryptSaltRounds: Number(getEnvVar('BCRYPT_SALT_ROUNDS', '12')),
    localRefreshEnabled: getEnvVar('LOCAL_REFRESH_ENABLED', 'false') === 'true',
    localHandoffEnabled: getEnvVar('GLOCAL_LOCAL_AUTH_ENABLED', 'false') === 'true',
    asemSsoEnabled: getEnvVar('ASEM_SSO_ENABLED', 'false') === 'true'
  },

  // LINE product assistant. Only file paths here: config/lineRuntime.js reads and checks the
  // secret files, and a bad setting turns off only this feature.
  line: {
    enabled: strictSwitch(getEnvVar('LINE_ASSISTANT_ENABLED')),
    liffId: getEnvVar('LINE_LIFF_ID') || '',
    liffAppUrl: getEnvVar('NETZERO_LIFF_APP_URL') || '',
    channelSecretFile: getEnvVar('LINE_CHANNEL_SECRET_FILE') || '',
    channelAccessTokenFile: getEnvVar('LINE_CHANNEL_ACCESS_TOKEN_FILE') || '',
    loginChannelIdFile: getEnvVar('LINE_LOGIN_CHANNEL_ID_FILE') || '',
    openAiKeyFile: getEnvVar('OPENAI_API_KEY_FILE') || '',
    logHashKeyFile: getEnvVar('LINE_LOG_HASH_KEY_FILE') || '',
    assistantModel: getEnvVar('ASSISTANT_MODEL') || '',
    assistantDailyLimit: Number(getEnvVar('ASSISTANT_DAILY_LIMIT') || '2000'),
    assistantMaxActive: Number(getEnvVar('ASSISTANT_MAX_ACTIVE') || '8'),
    // To be confirmed against LINE's reply-token lifetime (design 7.8).
    replyDeadlineMs: Number(getEnvVar('LINE_REPLY_DEADLINE_MS') || '25000')
  },

  rateLimit: {
    apiWindowMs: Number(getEnvVar('RATE_LIMIT_WINDOW_MS', '900000')),
    apiMax: Number(getEnvVar('RATE_LIMIT_MAX_REQUESTS', '100')),
    devApiMax: Number(getEnvVar('RATE_LIMIT_DEV_MAX_REQUESTS', '1000')),
    catalogMax: Number(getEnvVar('CATALOG_RATE_LIMIT_MAX_REQUESTS', '600')),
    glocalSessionMax: Number(getEnvVar('GLOCAL_SESSION_RATE_LIMIT_MAX', '600')),
    imageMax: Number(getEnvVar('IMAGE_RATE_LIMIT_MAX', '2000')),
    authWindowMs: Number(getEnvVar('AUTH_RATE_LIMIT_WINDOW_MS', '900000')),
    authMax: Number(getEnvVar('AUTH_RATE_LIMIT_MAX_REQUESTS', '5')),
    lineWindowMs: Number(getEnvVar('LINE_RATE_LIMIT_WINDOW_MS', '900000')),
    lineAuthMax: Number(getEnvVar('LINE_AUTH_RATE_LIMIT_MAX_REQUESTS', '60')),
    lineTicketMax: Number(getEnvVar('LINE_TICKET_RATE_LIMIT_MAX_REQUESTS', '120')),
    // One budget for all LINE webhook deliveries, spent only after the signature check.
    lineWebhookWindowMs: Number(getEnvVar('LINE_WEBHOOK_RATE_LIMIT_WINDOW_MS', '60000')),
    lineWebhookMax: Number(getEnvVar('LINE_WEBHOOK_RATE_LIMIT_MAX_REQUESTS', '1200'))
  },

  survey: {
    analyticsTextLimit: Number(getEnvVar('SURVEY_ANALYTICS_TEXT_LIMIT', '50')),
    maxPageSize: Number(getEnvVar('SURVEY_MAX_PAGE_SIZE', '1000'))
  },

  // File upload configuration
  upload: {
    dir: process.env.UPLOAD_DIR || (isProduction ? '/srv/netzero' : './files'),
    maxSize: Number(getEnvVar('MAX_FILE_SIZE', '104857600')),
    maxFiles: Number(getEnvVar('MAX_UPLOAD_FILES', '10'))
  },

  // CORS configuration
  cors: {
    origin: getEnvVar('CORS_ORIGIN', 'http://localhost:3000')
      .split(',')
      .map((origin) => origin.trim()),
    maxAgeSeconds: Number(getEnvVar('CORS_MAX_AGE_SECONDS', '86400'))
  },

  // SurveyMonkey / Glocal check-in configuration
  surveyMonkey: {
    accessToken: getEnvVar('SURVEYMONKEY_ACCESS_TOKEN'),
    surveyId: getEnvVar('SURVEYMONKEY_SURVEY_ID'),
    redirectUrl: getEnvVar('SURVEYMONKEY_SURVEY_REDIRECT_URL'),
    webhookSecret: getEnvVar('SURVEYMONKEY_WEBHOOK_SECRET'),
    baseUrl: getEnvVar('SURVEYMONKEY_BASE_URL', 'https://api.surveymonkey.com/v3'),
    syncTtlMs: Number(getEnvVar('SURVEYMONKEY_SYNC_TTL_MS', '60000')),
    emailScanPageSize: Number(getEnvVar('SURVEYMONKEY_EMAIL_SCAN_PAGE_SIZE', '100')),
    emailScanMaxPages: Number(getEnvVar('SURVEYMONKEY_EMAIL_SCAN_MAX_PAGES', '10'))
  }
};

config.publicApiBase = getPublicApiBase(config);
config.upload.maxProductRequestBytes = Number(
  process.env.PRODUCT_UPLOAD_MAX_BYTES || config.upload.maxSize + 1048576
);
if (
  !Number.isSafeInteger(config.upload.maxProductRequestBytes) ||
  config.upload.maxProductRequestBytes < 1
) {
  throw new Error('PRODUCT_UPLOAD_MAX_BYTES must be a positive safe integer');
}
config.productPagination = {
  maxOffset: Number(process.env.PRODUCT_MAX_OFFSET || Number.MAX_SAFE_INTEGER)
};
if (
  !Number.isSafeInteger(config.productPagination.maxOffset) ||
  config.productPagination.maxOffset < 0
) {
  throw new Error('PRODUCT_MAX_OFFSET must be a nonnegative safe integer');
}
config.productImages = {
  retirementEnabled:
    getEnvVar('PRODUCT_IMAGE_RETIREMENT_ENABLED') === 'true' ||
    (getEnvVar('PRODUCT_IMAGE_RETIREMENT_ENABLED') !== 'false' && config.imageRetirementEnabled),
  readsEnabled:
    getEnvVar('PRODUCT_IMAGE_METADATA_READS_ENABLED') === 'true' ||
    (getEnvVar('PRODUCT_IMAGE_METADATA_READS_ENABLED') !== 'false' &&
      config.imageMetadataReadsEnabled),
  uploadsEnabled:
    getEnvVar('PRODUCT_IMAGE_METADATA_UPLOADS_ENABLED') === 'true' ||
    (getEnvVar('PRODUCT_IMAGE_METADATA_UPLOADS_ENABLED') !== 'false' &&
      config.imageMetadataUploadsEnabled)
};
config.communityImages = {
  retirementEnabled: config.imageRetirementEnabled,
  // Falls back to IMAGE_METADATA_UPLOADS_ENABLED, like the product switch.
  uploadsEnabled:
    getEnvVar('COMMUNITY_IMAGE_UPLOADS_ENABLED') === 'true' ||
    (getEnvVar('COMMUNITY_IMAGE_UPLOADS_ENABLED') !== 'false' && config.imageMetadataUploadsEnabled)
};

// P9: switched on after the community data exists; until then events may have no community.
config.events = {
  communityRequired: getEnvVar('EVENT_COMMUNITY_REQUIRED', 'false') === 'true'
};

// Validate required configuration
function validateConfig() {
  const required = ['database.password'];

  const missing = [];

  for (const path of required) {
    const keys = path.split('.');
    let value = config;

    for (const key of keys) {
      value = value[key];
      if (value === undefined) {
        missing.push(path);
        break;
      }
    }
  }

  if (missing.length > 0) {
    console.error('❌ Missing required environment variables:');
    missing.forEach((key) => console.error(`   - ${key}`));
    if (isProduction) {
      throw new Error('Missing required production environment variables');
    } else {
      console.warn('⚠️  Using development mode with missing variables');
    }
  }
}

// Validate on load
validateConfig();

// Log configuration (hide sensitive data)
console.log('📋 Configuration loaded:', {
  env: config.env,
  port: config.port,
  database: {
    host: config.database.host,
    port: config.database.port,
    user: config.database.user,
    database: config.database.database,
    password: config.database.password ? '***' : 'NOT SET'
  },
  cors: config.cors.origin
});

module.exports = config;
