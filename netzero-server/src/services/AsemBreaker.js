const { one, ref, fail } = require('../security/handoffProof');

function createAsemBreaker({ withTransaction, clock = Date.now }) {
  const windowMs = 30000;
  async function lock(tx) {
    await tx.execute(`INSERT INTO asem_provider_health (provider,failures) VALUES ('asem',JSON_ARRAY())
      ON DUPLICATE KEY UPDATE provider=provider`);
    return one(tx, "SELECT * FROM asem_provider_health WHERE provider='asem' FOR UPDATE", []);
  }
  async function permit() {
    return withTransaction(async tx => {
      const row = await lock(tx);
      const now = clock();
      if (row.open_until > now || row.probe_until > now) throw fail('PROVIDER_UNAVAILABLE');
      const epoch = Number(row.epoch);
      if (!Number(row.open_until)) return { epoch };
      const probe = ref();
      await tx.execute("UPDATE asem_provider_health SET probe=?,probe_until=? WHERE provider='asem'", [probe, now + 10000]);
      return { epoch, probe };
    });
  }
  async function record(ticket, availabilityFailed) {
    return withTransaction(async tx => {
      const row = await lock(tx);
      const now = clock();
      if (Number(row.epoch) !== ticket.epoch || (ticket.probe && String(row.probe) !== ticket.probe)) return;
      if (ticket.probe) {
        await tx.execute(`UPDATE asem_provider_health SET failures=JSON_ARRAY(),open_until=?,probe=NULL,
          probe_until=0,epoch=epoch+1 WHERE provider='asem'`, [availabilityFailed ? now + windowMs : 0]);
        return;
      }
      if (!availabilityFailed || Number(row.open_until)) return;
      const failures = (typeof row.failures === 'string' ? JSON.parse(row.failures) : row.failures).filter(at => at > now - windowMs);
      failures.push(now);
      if (failures.length >= 5) {
        await tx.execute("UPDATE asem_provider_health SET failures=JSON_ARRAY(),open_until=?,epoch=epoch+1 WHERE provider='asem'", [now + windowMs]);
      } else {
        await tx.execute("UPDATE asem_provider_health SET failures=? WHERE provider='asem'", [JSON.stringify(failures)]);
      }
    });
  }
  return { permit, record };
}
module.exports = { createAsemBreaker };
