const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHostedPasswordHasher } = require('../../netzero-server/src/security/passwordWorker');

test('hosted password work uses a bounded worker pair with no password queue', async () => {
  const passwords = createHostedPasswordHasher();
  const one = passwords.hash('fixture-first', 8);
  const two = passwords.hash('fixture-second', 8);
  await assert.rejects(passwords.hash('fixture-third', 8), { code: 'AUTH_OVERLOADED' });
  const [left, right] = await Promise.all([one,two]);
  assert.equal(await passwords.compare('fixture-first', left), true);
  assert.equal(await passwords.compare('fixture-first', right), false);
});
