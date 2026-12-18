const LineWebhookEvent = require('../models/LineWebhookEvent');
const LineBotMessage = require('../models/LineBotMessage');
const AssistantConversation = require('../models/AssistantConversation');
const LineOrderTicket = require('../models/LineOrderTicket');
const LineLinkChange = require('../models/LineLinkChange');
const { SYSTEM_CLOCK, safeCode } = require('./LineEventRunner');

// Retention for the LINE tables (design 6.9). Each step deletes rows older than its age, 100 at a
// time; one call runs at most 10 batches in all. A table that filled a batch goes back in the
// queue, so a big backlog in one table cannot starve the others.
const BATCH = 100;
const MAX_BATCHES = 10;
const DAY = 24 * 60 * 60;
const DEFAULT_STEPS = Object.freeze([
  { name: 'events', age: DAY, remove: LineWebhookEvent.deleteReceivedBefore },
  { name: 'botMessages', age: DAY, remove: LineBotMessage.deleteSentBefore },
  { name: 'conversations', age: 7 * DAY, remove: AssistantConversation.deleteCreatedBefore },
  // Tickets are kept for a day after they expire, not after they are created.
  { name: 'tickets', age: DAY, remove: LineOrderTicket.deleteExpiredBefore },
  { name: 'linkChanges', age: 30 * DAY, remove: LineLinkChange.deleteCreatedBefore }
]);

// `withTransaction` runs on the assistant pool; `run` wraps each batch in the runtime's database
// semaphore (the default runs it straight away). `cleanup()` resolves to the number of rows
// removed and never rejects: a failure is logged as a code only and counts what was removed so far.
function createLineCleanupService({
  withTransaction,
  run = (operation) => operation(),
  clock = SYSTEM_CLOCK,
  log = () => {},
  steps = DEFAULT_STEPS
}) {
  async function cleanup() {
    let removed = 0;
    try {
      const now = Math.floor(clock.now() / 1000);
      const queue = [...steps];
      for (let batch = 0; batch < MAX_BATCHES && queue.length; batch += 1) {
        const step = queue.shift();
        const removedNow = await run(() =>
          withTransaction((tx) => step.remove(now - step.age, { limit: BATCH, tx }))
        );
        const count = Number.isSafeInteger(removedNow) && removedNow > 0 ? removedNow : 0;
        removed += count;
        if (count === BATCH) queue.push(step);
      }
    } catch (error) {
      log('warn', 'LINE cleanup failed', { code: safeCode(error) });
    }
    return removed;
  }
  return Object.freeze({ cleanup });
}

module.exports = { createLineCleanupService };
