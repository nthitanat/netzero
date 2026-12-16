const { version } = require('../../package.json');

const { createProviderAdmission } = require('../config/providerAdmission');

const ANONYMOUS_USER_ID = 'anonymous';

function createChatService({ welcomeClient, getUptime = process.uptime } = {}) {
  const provider = welcomeClient || require('../adapters/openAiWelcomeClient');

  const withWelcomeAdmission = createProviderAdmission(4);

  async function getWelcome({ actor, chatId, message }, context) {
    context?.signal?.throwIfAborted();
    const userId = actor ? (actor.userId ?? actor.id) : ANONYMOUS_USER_ID;
    const inputText = message || `Generate a welcome message for user ${userId} in chat ${chatId}`;
    try {
      const welcomeMessage = await withWelcomeAdmission(
        () => provider.generateWelcomeResponse({ userId, chatId, inputText }, context),
        context
      );
      return { chatId, userId, welcomeMessage };
    } catch (error) {
      context?.signal?.throwIfAborted();
      console.warn('Welcome AI provider unavailable', { requestId: context?.requestId });
      return { chatId, userId, welcomeMessage: `Welcome to ${chatId}! How can I help you today?` };
    }
  }

  function getHealth() {
    return {
      service: 'netzero-chat-server',
      status: 'healthy',
      version,
      uptime: getUptime(),
      timestamp: new Date().toISOString()
    };
  }

  return { getWelcome, getHealth };
}

module.exports = { ...createChatService(), createChatService };
