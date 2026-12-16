const config = require('../config/env');
const { applicationError } = require('../errors/applicationError');

const MAX_MESSAGE_LENGTH = config.welcomeChat.maxMessageLength;
const MAX_CHAT_ID_LENGTH = config.welcomeChat.maxChatIdLength;

function chatIdParams(params) {
  const chatId = params.chatid;
  if (!chatId || chatId.length > MAX_CHAT_ID_LENGTH) {
    throw applicationError('VALIDATION', 'Invalid chat ID', { omitCode: true });
  }
  return { chatId };
}

function messageBody(body) {
  const message = body?.message;
  if (typeof message !== 'string' || !message.trim() || message.length > MAX_MESSAGE_LENGTH) {
    throw applicationError(
      'VALIDATION',
      'Message must be between 1 and ' + MAX_MESSAGE_LENGTH + ' characters',
      {
        omitCode: true
      }
    );
  }
  return { message };
}

module.exports = { chatIdParams, messageBody };
