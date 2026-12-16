const express = require('express');
const ConnectionController = require('../controllers/ConnectionController');
const { asyncHandler } = require('../middleware/errorHandler');
const { authenticateToken, authorizeRoles } = require('../middleware/auth');
const { privateNoStore } = require('../middleware/cacheControl');

const router = express.Router();

router.get('/test', asyncHandler(ConnectionController.testConnection));
router.get('/ping', asyncHandler(ConnectionController.ping));
router.get('/database', privateNoStore, asyncHandler(ConnectionController.testDatabaseConnection));
router.get('/status', privateNoStore, asyncHandler(ConnectionController.getSystemStatus));
router.all(
  '/echo',
  privateNoStore,
  authenticateToken,
  authorizeRoles('admin'),
  asyncHandler(ConnectionController.echo)
);

module.exports = router;
