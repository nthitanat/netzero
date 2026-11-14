const { Worker, isMainThread, parentPort } = require('node:worker_threads');
const { fail } = require('./handoffProof');

if (!isMainThread) {
  const bcrypt = require('bcryptjs');
  parentPort.on('message', ({ method, input, comparison }) => {
    try {
      const result = method === 'hash' ? bcrypt.hashSync(input, comparison) : bcrypt.compareSync(input, comparison);
      parentPort.postMessage({ result });
    } catch {
      parentPort.postMessage({ failed: true });
    }
  });
}

function createHostedPasswordHasher() {
  const workers = new Set();

  function finish(entry, failure, result) {
    const job = entry.job;
    if (!job) return;
    entry.job = null;
    clearTimeout(job.timeout);
    entry.worker.unref();
    if (failure) job.reject(failure);
    else job.resolve(result);
  }
  function discard(entry, failure) {
    workers.delete(entry);
    finish(entry, failure);
    entry.worker.terminate().catch(() => {});
  }
  function createWorker() {
    const worker = new Worker(__filename);
    const entry = { worker, job: null };
    worker.on('message', message => finish(entry, message.failed ? fail('AUTH_NOT_READY') : null, message.result));
    worker.on('error', () => discard(entry, fail('AUTH_NOT_READY')));
    worker.on('exit', () => {
      workers.delete(entry);
      finish(entry, fail('AUTH_NOT_READY'));
    });
    workers.add(entry);
    return entry;
  }
  function run(method, input, comparison) {
    const idle = [...workers].find(entry => !entry.job);
    if (!idle && workers.size >= 2) return Promise.reject(fail('AUTH_OVERLOADED'));
    const entry = idle || createWorker();
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => discard(entry, fail('AUTH_NOT_READY')), 8000);
      entry.job = { timeout, resolve, reject };
      entry.worker.ref();
      try { entry.worker.postMessage({ method, input, comparison }); }
      catch { discard(entry, fail('AUTH_NOT_READY')); }
    });
  }
  return { hash: (input, rounds) => run('hash', input, rounds), compare: (input, hash) => run('compare', input, hash) };
}
module.exports = { createHostedPasswordHasher };
