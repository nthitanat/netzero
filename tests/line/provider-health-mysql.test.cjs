const assert = require('node:assert/strict');
const { mkdtemp } = require('node:fs/promises');
const test = require('node:test');
const { startDatabase, applyCanonicalSchema } = require('../support/isolatedMysql.cjs');

const fromMain = (relative) => require('../../netzero-server/' + relative);
const mysqld = process.env.NETZERO_TEST_MYSQLD;

test(
  'provider breaker on MySQL: line-login opens, reopens after a failed probe, closes after a good one',
  {
    skip: !mysqld && 'Set NETZERO_TEST_MYSQLD to a local MySQL server binary',
    timeout: 120000
  },
  async (t) => {
    const scratch = await mkdtemp('/tmp/netzero-provider-health-');
    const pool = await startDatabase(t, scratch);
    t.after(() => pool.end());
    await applyCanonicalSchema(pool);

    const { createTransactionRunner } = fromMain('src/config/withTransaction');
    const { createProviderBreaker } = fromMain('src/services/ProviderBreaker');
    const withTransaction = createTransactionRunner(pool);
    let now = 1_800_000_000_000;
    const breaker = createProviderBreaker({
      withTransaction,
      provider: 'line-login',
      clock: () => now
    });
    const row = async (provider) => {
      const [rows] = await pool.query(
        `SELECT CAST(provider AS CHAR) AS provider, failures, open_until AS openUntil,
                probe_until AS probeUntil, CAST(probe AS CHAR) AS probe, epoch
         FROM asem_provider_health WHERE provider = ?`,
        [provider]
      );
      return (
        rows[0] && {
          ...rows[0],
          openUntil: Number(rows[0].openUntil),
          probeUntil: Number(rows[0].probeUntil)
        }
      );
    };

    // The ASEM breaker shares the table; its row must not change.
    await pool.query(
      `INSERT INTO asem_provider_health (provider, failures, open_until, probe_until, probe, epoch)
       VALUES ('asem', JSON_ARRAY(1799999990000), 0, 0, NULL, 3)`
    );
    const asemBefore = await row('asem');

    // Four failures inside 30 s keep the breaker closed; the fifth opens it for 30 s.
    for (let failure = 1; failure <= 5; failure += 1) {
      const ticket = await breaker.permit();
      assert.equal(ticket.probe, undefined);
      await breaker.record(ticket, true);
      now += 1000;
      const current = await row('line-login');
      if (failure < 5) {
        assert.equal(current.openUntil, 0);
        assert.equal(current.failures.length, failure);
      }
    }
    const opened = await row('line-login');
    assert.equal(opened.openUntil, now - 1000 + 30000);
    assert.deepEqual(opened.failures, []);
    assert.equal(opened.epoch, 1);
    await assert.rejects(breaker.permit(), { code: 'PROVIDER_UNAVAILABLE' });

    // After the open period, one probe is allowed; a second caller is refused while it runs.
    now = opened.openUntil + 1;
    const probe = await breaker.permit();
    assert.match(probe.probe, /^[A-Za-z0-9_-]{43}$/);
    await assert.rejects(breaker.permit(), { code: 'PROVIDER_UNAVAILABLE' });
    await breaker.record(probe, true);
    const reopened = await row('line-login');
    assert.equal(reopened.openUntil, now + 30000);
    assert.equal(reopened.probe, null);
    assert.equal(reopened.probeUntil, 0);
    assert.equal(reopened.epoch, 2);
    await assert.rejects(breaker.permit(), { code: 'PROVIDER_UNAVAILABLE' });

    // A successful probe closes the breaker.
    now = reopened.openUntil + 1;
    const goodProbe = await breaker.permit();
    assert.ok(goodProbe.probe);
    await breaker.record(goodProbe, false);
    const closed = await row('line-login');
    assert.equal(closed.openUntil, 0);
    assert.deepEqual(closed.failures, []);
    assert.equal(closed.probe, null);
    assert.equal(closed.epoch, 3);
    const normal = await breaker.permit();
    assert.equal(normal.probe, undefined);

    assert.deepEqual(await row('asem'), asemBefore);
    const [providers] = await pool.query(
      'SELECT CAST(provider AS CHAR) AS provider FROM asem_provider_health ORDER BY provider'
    );
    assert.deepEqual(
      providers.map((entry) => entry.provider),
      ['asem', 'line-login']
    );
  }
);
