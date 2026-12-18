const { ref, fail } = require('../security/handoffProof');
const ProviderHealth = require('../models/ProviderHealth');

const WINDOW_MS = 30000;
const PROBE_LEASE_MS = 10000;
const FAILURES_TO_OPEN = 5;

function createProviderBreaker({ withTransaction, provider, clock = Date.now }) {
  async function permit() {
    return withTransaction(async (tx) => {
      const row = await ProviderHealth.lockRow({ provider, tx });
      const now = clock();
      if (row.openUntil > now || row.probeUntil > now) throw fail('PROVIDER_UNAVAILABLE');
      const epoch = row.epoch;
      if (!row.openUntil) return { epoch };
      const probe = ref();
      await ProviderHealth.setProbe({ provider, probe, probeUntil: now + PROBE_LEASE_MS, tx });
      return { epoch, probe };
    });
  }
  async function record(ticket, availabilityFailed) {
    return withTransaction(async (tx) => {
      const row = await ProviderHealth.lockRow({ provider, tx });
      const now = clock();
      if (row.epoch !== ticket.epoch || (ticket.probe && row.probe !== ticket.probe)) return;
      if (ticket.probe) {
        await ProviderHealth.resetAfterProbe({
          provider,
          openUntil: availabilityFailed ? now + WINDOW_MS : 0,
          tx
        });
        return;
      }
      if (!availabilityFailed || row.openUntil) return;
      const failures = row.failures.filter((at) => at > now - WINDOW_MS);
      failures.push(now);
      if (failures.length >= FAILURES_TO_OPEN) {
        await ProviderHealth.openCircuit({ provider, openUntil: now + WINDOW_MS, tx });
      } else {
        await ProviderHealth.saveFailures({ provider, failures, tx });
      }
    });
  }
  return { permit, record };
}
module.exports = { createProviderBreaker };
