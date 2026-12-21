const mockStore = new Map();
jest.mock('../models/ProviderHealth', () => {
  const row = (provider) => {
    if (!mockStore.has(provider))
      mockStore.set(provider, { provider, failures: [], openUntil: 0, probeUntil: 0, probe: null, epoch: 0 });
    return mockStore.get(provider);
  };
  return {
    lockRow: jest.fn(async ({ provider }) => ({ ...row(provider), failures: [...row(provider).failures] })),
    setProbe: jest.fn(async ({ provider, probe, probeUntil }) => {
      Object.assign(row(provider), { probe, probeUntil });
    }),
    resetAfterProbe: jest.fn(async ({ provider, openUntil }) => {
      const current = row(provider);
      Object.assign(current, { failures: [], openUntil, probe: null, probeUntil: 0, epoch: current.epoch + 1 });
    }),
    openCircuit: jest.fn(async ({ provider, openUntil }) => {
      const current = row(provider);
      Object.assign(current, { failures: [], openUntil, epoch: current.epoch + 1 });
    }),
    saveFailures: jest.fn(async ({ provider, failures }) => {
      row(provider).failures = failures;
    })
  };
});
const { createProviderBreaker } = require('./ProviderBreaker');
const { createAsemBreaker } = require('./AsemBreaker');
const health = require('../models/ProviderHealth');

const withTransaction = (operation) => operation({ execute: jest.fn() });
let now;
const clock = () => now;
const make = (provider) => createProviderBreaker({ withTransaction, provider, clock });

beforeEach(() => {
  mockStore.clear();
  jest.clearAllMocks();
  now = 1_000_000;
});

async function fail(breaker, times) {
  for (let i = 0; i < times; i += 1) await breaker.record(await breaker.permit(), true);
}

test('five failures in 30 s open only that provider', async () => {
  const openai = make('openai');
  const line = make('line-messaging');
  await fail(openai, 4);
  await expect(openai.permit()).resolves.toEqual({ epoch: 0 });
  await fail(openai, 1);
  await expect(openai.permit()).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE', statusCode: 503 });
  await expect(line.permit()).resolves.toEqual({ epoch: 0 });
  expect(health.openCircuit).toHaveBeenCalledWith(
    expect.objectContaining({ provider: 'openai', openUntil: now + 30000 })
  );
  expect(health.lockRow.mock.calls.every(([arg]) => arg.tx && typeof arg.provider === 'string')).toBe(true);
});

test('failures older than 30 s do not count toward opening', async () => {
  const breaker = make('openai');
  await fail(breaker, 4);
  now += 30001;
  await fail(breaker, 1);
  await expect(breaker.permit()).resolves.toEqual({ epoch: 0 });
});

test('successes and stale tickets change nothing', async () => {
  const breaker = make('openai');
  await breaker.record(await breaker.permit(), false);
  expect(health.saveFailures).not.toHaveBeenCalled();
  await breaker.record({ epoch: 9 }, true);
  expect(mockStore.get('openai').failures).toEqual([]);
});

test('after the open window one probe is leased for 10 s, then the lease expires', async () => {
  const breaker = make('openai');
  await fail(breaker, 5);
  now += 30001;
  const ticket = await breaker.permit();
  expect(ticket.epoch).toBe(1);
  expect(ticket.probe).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(health.setProbe).toHaveBeenCalledWith(
    expect.objectContaining({ provider: 'openai', probe: ticket.probe, probeUntil: now + 10000 })
  );
  await expect(breaker.permit()).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
  now += 10001;
  await expect(breaker.permit()).resolves.toMatchObject({ epoch: 1, probe: expect.any(String) });
});

test('a successful probe closes the circuit and a failed probe reopens it for 30 s', async () => {
  const breaker = make('openai');
  await fail(breaker, 5);
  now += 30001;
  await breaker.record(await breaker.permit(), false);
  expect(mockStore.get('openai')).toMatchObject({ openUntil: 0, probe: null, probeUntil: 0, epoch: 2 });
  await expect(breaker.permit()).resolves.toEqual({ epoch: 2 });

  await fail(breaker, 5);
  now += 30001;
  await breaker.record(await breaker.permit(), true);
  expect(mockStore.get('openai').openUntil).toBe(now + 30000);
  await expect(breaker.permit()).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
});

test('a probe ticket with the wrong probe id is fenced out', async () => {
  const breaker = make('openai');
  await fail(breaker, 5);
  now += 30001;
  const ticket = await breaker.permit();
  await breaker.record({ epoch: ticket.epoch, probe: 'x'.repeat(43) }, false);
  expect(health.resetAfterProbe).not.toHaveBeenCalled();
  await breaker.record(ticket, false);
  expect(health.resetAfterProbe).toHaveBeenCalledTimes(1);
});

test('failures during an open window are ignored', async () => {
  const breaker = make('openai');
  await fail(breaker, 5);
  await breaker.record({ epoch: 1 }, true);
  expect(health.saveFailures).toHaveBeenCalledTimes(4);
});

test('asem wrapper keeps the existing behaviour', async () => {
  const breaker = createAsemBreaker({ withTransaction, clock });
  await fail(breaker, 5);
  await expect(breaker.permit()).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
  expect([...mockStore.keys()]).toEqual(['asem']);
  expect(mockStore.get('asem').openUntil).toBe(now + 30000);
});
