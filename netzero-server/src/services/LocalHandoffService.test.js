jest.mock('./AuthOperationService', () => ({
  createAuthOperationService: () => ({ reserveAttempt: jest.fn(async () => true) })
}));

const { createHash, randomBytes } = require('node:crypto');
const { createLocalHandoffService } = require('./LocalHandoffService');

const ref = () => randomBytes(32).toString('base64url');
const standaloneCallback = 'https://netzero.example.test/netzero/';
const liffCallback = 'https://netzero.example.test/netzero/liff/';

function build(options = {}) {
  const tx = { execute: jest.fn(async () => [{}]) };
  const service = createLocalHandoffService({
    database: {},
    withTransaction: async (run) => run(tx),
    key: randomBytes(32),
    externalBase: 'https://netzero.example.test/netzero-api',
    tokenIssuer: 'https://netzero.example.test/netzero-api',
    standaloneCallback,
    ...options
  });
  return { service, tx };
}

function binding(returnTarget = 'home') {
  return {
    attemptId: ref(),
    state: ref(),
    nonce: ref(),
    codeChallenge: createHash('sha256').update(ref()).digest('base64url'),
    codeChallengeMethod: 'S256',
    returnTarget
  };
}

const insertedAttempt = (tx) => {
  const call = tx.execute.mock.calls.find(([sql]) => /INSERT INTO handoff_attempts/.test(sql));
  const [, values] = call;
  // Column order of the INSERT: id, preparation_hash, cookie_hash, browser_scope, client_id,
  // purpose, redirect_uri, ..., return_target at index 12.
  return {
    clientId: values[4],
    purpose: values[5],
    redirectUri: values[6],
    returnTarget: values[12]
  };
};

describe('startPublic return targets', () => {
  it('liff-link return lands on /liff/ with #/auth/asem-complete', async () => {
    const { service, tx } = build({ liffCallback });
    await service.startPublic({ binding: binding('liff-link'), browserProof: ref(), tx });
    expect(insertedAttempt(tx)).toEqual({
      clientId: 'netzero-public',
      purpose: 'netzero_asem_session',
      redirectUri: liffCallback,
      // The ENUM column keeps its two values; the redirect_uri records the LIFF return.
      returnTarget: 'home'
    });
  });

  it('keeps the standalone callback for home and netzero-market', async () => {
    for (const target of ['home', 'netzero-market']) {
      const { service, tx } = build({ liffCallback });
      await service.startPublic({ binding: binding(target), browserProof: ref(), tx });
      expect(insertedAttempt(tx).redirectUri).toBe(standaloneCallback);
    }
  });

  it('liff-link refused when no LIFF callback is configured', () => {
    const { service, tx } = build();
    expect(() =>
      service.startPublic({ binding: binding('liff-link'), browserProof: ref(), tx })
    ).toThrow(expect.objectContaining({ code: 'INVALID_REQUEST' }));
    expect(tx.execute).not.toHaveBeenCalled();
  });

  it('an unknown return target is still refused', () => {
    const { service, tx } = build({ liffCallback });
    expect(() =>
      service.startPublic({ binding: binding('elsewhere'), browserProof: ref(), tx })
    ).toThrow(expect.objectContaining({ code: 'INVALID_REQUEST' }));
  });

  it('liff-link is refused for the Glocal preparation path', async () => {
    const clients = {
      authenticate: async () => true,
      find: async () => ({ redirectUri: 'https://glocal.example.test/cb' })
    };
    const { service } = build({ liffCallback, clients });
    await expect(
      service.prepareLocalHandoff({
        ...binding('liff-link'),
        clientProof: { clientId: 'glocal-netzero-session', secret: ref() },
        clientId: 'glocal-netzero-session',
        redirectUri: 'https://glocal.example.test/cb',
        purpose: 'netzero_asem_session',
        mode: 'asem'
      })
    ).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  });
});
