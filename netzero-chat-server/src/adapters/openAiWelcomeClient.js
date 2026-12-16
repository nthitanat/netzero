const { fileSearchTool, Agent, Runner } = require('@openai/agents');
const config = require('../config/env');

async function generateWelcomeResponse({ userId, chatId, inputText }, { signal } = {}) {
  if (!config.openai.apiKey || !config.welcomeChat.vectorStoreId) {
    throw new Error('Welcome AI provider is not configured');
  }
  process.env.OPENAI_API_KEY = config.openai.apiKey;
  const agent = new Agent({
    name: 'Welcome Chat Agent',
    instructions:
      'Answer the user using the available knowledge tools. Be concise and summarize the answer first.',
    model: config.welcomeChat.model,
    tools: [fileSearchTool([config.welcomeChat.vectorStoreId])],
    modelSettings: {
      temperature: 1,
      topP: 1,
      maxTokens: config.welcomeChat.maxTokens,
      store: false
    }
  });
  const timeout = AbortSignal.timeout(15000);
  const runner = new Runner({ tracingDisabled: true, traceIncludeSensitiveData: false });
  const result = await runner.run(
    agent,
    [
      {
        role: 'user',
        content: [{ type: 'input_text', text: inputText }]
      }
    ],
    {
      context: { stateUserId: userId, stateChatId: chatId },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      maxTurns: 3
    }
  );
  const output = result.finalOutput;
  if (typeof output !== 'string' || !output.trim() || Buffer.byteLength(output) > 32768) {
    throw new Error('Invalid welcome provider response');
  }
  return output;
}

module.exports = { generateWelcomeResponse };
