const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

for (const app of ['netzero-server', 'netzero-chat-server']) {
  const fromApp = (path) => require(`../../${app}/src/${path}`);

  test(`${app} correlates requests and distinguishes a disconnect from successful completion`, () => {
    const { createRequestLifecycle } = fromApp('middleware/requestLifecycle');
    const middleware = createRequestLifecycle({ timeoutMs: 1000, log: () => {} });
    function openRequest() {
      const req = new EventEmitter();
      const res = new EventEmitter();
      res.setHeader = (key, value) => {
        res[key] = value;
      };
      middleware(req, res, () => {});
      return { req, res };
    }
    const first = openRequest();
    assert.match(first.res['X-Request-ID'], /^[0-9a-f-]{36}$/);
    assert.equal(first.req.executionContext.requestId, first.res['X-Request-ID']);
    first.res.writableFinished = true;
    first.res.emit('finish');
    first.res.emit('close');
    assert.equal(first.req.executionContext.signal.aborted, false);
    assert.equal(first.req.listenerCount('close'), 0);

    const second = openRequest();
    second.res.emit('close');
    assert.equal(second.req.executionContext.signal.reason.code, 'REQUEST_ABORTED');
  });

  test(`${app} releases a connection received after cancellation without executing SQL`, async () => {
    const { createTransactionRunner } = fromApp('config/withTransaction');
    const acquisition = deferred();
    const calls = [];
    const connection = {
      beginTransaction: async () => calls.push('begin'),
      commit: async () => calls.push('commit'),
      rollback: async () => calls.push('rollback'),
      release: () => calls.push('release')
    };
    const run = createTransactionRunner({ getConnection: () => acquisition.promise });
    const controller = new AbortController();
    const reason = new Error('client left');
    const result = run(
      () => {
        calls.push('work');
      },
      { signal: controller.signal }
    );
    controller.abort(reason);
    acquisition.resolve(connection);
    await assert.rejects(result, (error) => error === reason);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(calls, ['release']);
  });

  test(`${app} rolls back an active transaction cancelled before commit`, async () => {
    const { createTransactionRunner } = fromApp('config/withTransaction');
    const calls = [];
    const controller = new AbortController();
    const reason = new Error('deadline expired');
    const connection = {
      beginTransaction: async () => calls.push('begin'),
      commit: async () => calls.push('commit'),
      rollback: async () => calls.push('rollback'),
      release: () => calls.push('release')
    };
    const run = createTransactionRunner({ getConnection: async () => connection });
    const result = run(
      async () => {
        calls.push('work');
        controller.abort(reason);
      },
      { signal: controller.signal }
    );
    await assert.rejects(result, (error) => error === reason);
    assert.deepEqual(calls, ['begin', 'work', 'rollback', 'release']);
  });

  test(`${app} keeps a confirmed commit when a reply is interrupted during commit`, async () => {
    const { createTransactionRunner } = fromApp('config/withTransaction');
    const controller = new AbortController();
    const connection = {
      beginTransaction: async () => {},
      commit: async () => controller.abort(new Error('reply lost')),
      rollback: async () => assert.fail('confirmed commit should stand'),
      release: () => {}
    };
    const run = createTransactionRunner({ getConnection: async () => connection });
    assert.equal(await run(async () => 'snapshot', { signal: controller.signal }), 'snapshot');
  });

  test(`${app} evicts a stuck SQL connection without a request context`, async () => {
    const { createReadRunner } = fromApp('config/withTransaction');
    let destroyed = false;
    const connection = {
      execute: () => new Promise(() => {}),
      destroy: () => {
        destroyed = true;
      },
      release: () => assert.fail('A timed-out connection cannot be reused')
    };
    const read = createReadRunner(
      { getConnection: async () => connection },
      { commandTimeoutMs: 10 }
    );
    const fallback = AbortSignal.timeout(60);
    const deadline = new Promise((resolve) => fallback.addEventListener('abort', resolve));
    const reference = setTimeout(() => {}, 80);
    try {
      const outcome = await Promise.race([
        read((tx) => tx.execute('SELECT 1')).catch((error) => error),
        deadline
      ]);
      assert.equal(outcome?.code, 'DATABASE_TIMEOUT');
      assert.equal(destroyed, true);
    } finally {
      clearTimeout(reference);
    }
  });
}
