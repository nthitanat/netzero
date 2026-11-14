import { createSessionCoordinator, emptySession } from './sessionCoordinator';

const fixturePair = (label, accessTokenExpiresAt = 1200) => ({
  token: label + '-access', accessToken: label + '-access', refreshToken: label + '-refresh',
  accessTokenExpiresAt, refreshTokenExpiresAt: 3000, sessionId: 'a'.repeat(43), tokenType: 'Bearer'
});
const buyer = { id: 7, role: 'user' };
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}
function fixture(options = {}) {
  let record = emptySession(), counter = 0, queue = Promise.resolve();
  const store = {
    durable: true,
    async read() { return record; },
    async update(change) { record = change(record); return record; }
  };
  const locks = { request(name, work) {
    const result = queue.then(work);
    queue = result.catch(() => {});
    return result;
  } };
  const requestRefresh = jest.fn().mockResolvedValue({ ...fixturePair('next', 1900), user: buyer });
  const requestLogout = jest.fn().mockResolvedValue({ revocation: 'confirmed' });
  const create = extra => createSessionCoordinator({ store, locks, requestRefresh, requestLogout,
    id: () => 'test-' + ++counter, now: () => 1300, ...options, ...extra });
  return { create, store, requestRefresh, requestLogout };
}
async function signIn(session, pair = fixturePair('original'), user = buyer) {
  const attempt = await session.beginSignIn();
  return session.installSession({ pair, user, ...attempt });
}
test('two tabs share a single refresh and replacement pair after startup expiry', async () => {
  const shared = fixture(), first = shared.create(), second = shared.create();
  await signIn(first, fixturePair('original', 1400));
  const existing = await first.current();
  const outcomes = await Promise.all([
    first.renewSession({ expected: existing, force: true }), second.renewSession({ expected: existing, force: true })
  ]);
  expect(shared.requestRefresh).toHaveBeenCalledTimes(1);
  expect(outcomes.map(state => state.pair.refreshToken)).toEqual(['next-refresh', 'next-refresh']);
  expect((await shared.create().current()).pair.accessToken).toBe('next-access');
});
test('an abandoned dispatch survives restart and the original proof is never resent', async () => {
  const shared = fixture(), first = shared.create();
  await signIn(first, fixturePair('original', 1400));
  await shared.store.update(state => ({ ...state, dispatch: 'abandoned' }));
  await expect(shared.create().renewSession({ force: true })).rejects.toMatchObject({ code: 'REAUTHENTICATION_REQUIRED' });
  expect(shared.requestRefresh).not.toHaveBeenCalled();
  expect((await first.current()).pair).toBeNull();
});
test('logout clears locally before its response and late refresh cannot replace a new login', async () => {
  const shared = fixture(), first = shared.create(), other = shared.create();
  await signIn(first, fixturePair('original', 1400));
  const entered = deferred(), response = deferred();
  shared.requestRefresh.mockImplementation(() => { entered.resolve(); return response.promise; });
  const pending = first.renewSession({ force: true }).catch(error => error);
  await entered.promise;
  await expect(other.signOut()).resolves.toMatchObject({ revocation: 'confirmed' });
  await signIn(other, fixturePair('other', 2200), { id: 9, role: 'user' });
  response.resolve({ ...fixturePair('late', 1900), user: buyer });
  expect((await pending).code).toBe('SESSION_SUPERSEDED');
  expect((await first.current()).user.id).toBe(9);
});
test('late sign-in and failed upstream logout cannot clear or restore a newer generation', async () => {
  const shared = fixture(), first = shared.create(), other = shared.create();
  await signIn(first, fixturePair('original', 1400));
  const stale = await first.beginSignIn();
  shared.requestLogout.mockRejectedValue(new Error('timeout'));
  await expect(other.signOut()).resolves.toMatchObject({ revocation: 'unconfirmed' });
  await expect(first.installSession({ pair: fixturePair('late', 2100), user: buyer, ...stale }))
    .rejects.toMatchObject({ code: 'SESSION_SUPERSEDED' });
  expect((await first.current()).pair).toBeNull();
});
test('a browser without locks requires reauthentication instead of unsafe refresh', async () => {
  const shared = fixture({ locks: null }), session = shared.create();
  await signIn(session, fixturePair('original', 1400));
  await expect(session.renewSession({ force: true })).rejects.toMatchObject({ code: 'REAUTHENTICATION_REQUIRED' });
  expect(shared.requestRefresh).not.toHaveBeenCalled();
});
test('an uncertain refresh failure clears only its own session and does not repeat dispatch', async () => {
  const shared = fixture(), session = shared.create();
  await signIn(session, fixturePair('original', 1400));
  shared.requestRefresh.mockRejectedValue(new Error('connection lost'));
  await expect(session.renewSession({ force: true })).rejects.toMatchObject({ code: 'REAUTHENTICATION_REQUIRED' });
  await expect(shared.create().renewSession({ force: true })).rejects.toMatchObject({ code: 'REAUTHENTICATION_REQUIRED' });
  expect(shared.requestRefresh).toHaveBeenCalledTimes(1);
});
