const express = require('express');
const AuthController = require('../controllers/AuthController');
const { authenticateToken, optionalAuth } = require('../middleware/auth');
const { noStore, requireAuthJson, readClientProof } = require('../middleware/authTransport');
const { authLimiter } = require('../middleware/rateLimiter');
const { asyncHandler } = require('../middleware/errorHandler');
const { validateRequest } = require('../middleware/validateRequest');
const { registerBody, loginBody, refreshProofBody } = require('../validators/authValidator');

const router = express.Router();

router.use(noStore);
router.use(require('./federationRoutes').createFederationRouter());
router.post('/register', requireAuthJson, authLimiter, validateRequest({ body: registerBody }), asyncHandler(AuthController.register));
router.post('/login', requireAuthJson, authLimiter, validateRequest({ body: loginBody }), asyncHandler(AuthController.login));
router.get('/verify', authenticateToken, asyncHandler(AuthController.verifyToken));
router.post('/refresh', requireAuthJson, readClientProof, validateRequest({ body: refreshProofBody }), asyncHandler(AuthController.refreshToken));
router.post('/logout', requireAuthJson, readClientProof, validateRequest({ body: refreshProofBody }), optionalAuth, asyncHandler(AuthController.logout));

module.exports = router;
