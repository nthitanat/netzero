const express = require('express');
const ChatController = require('../controllers/ChatController');
const { optionalAuth, chatRateLimit } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const { validateRequest } = require('../middleware/validateRequest');
const { privateNoStore } = require('../middleware/cacheControl');
const { chatIdParams, messageBody } = require('../validators/chatValidator');

const router = express.Router();
router.get('/health', asyncHandler(ChatController.getHealthCheck));
router.use(chatRateLimit);
router.get(
  '/:chatid',
  privateNoStore,
  optionalAuth,
  validateRequest({ params: chatIdParams }),
  asyncHandler(ChatController.getChatWelcome)
);
router.post(
  '/:chatid/message',
  privateNoStore,
  optionalAuth,
  validateRequest({ params: chatIdParams, body: messageBody }),
  asyncHandler(ChatController.sendMessage)
);

module.exports = router;
