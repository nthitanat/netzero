const crypto = require('node:crypto');
const { applicationError } = require('../errors/applicationError');
const { createLineAccountService, maskAccount } = require('./LineAccountService');
const { isProductManager } = require('./CommunityAccessService');

const LINE_ID = 'U' + '0123456789abcdef'.repeat(2);
const NOW = 1800000000;

function setup({
  links = [],
  users = [],
  identity = {},
  sessionCreatedAt = NOW - 60,
  reservations = [],
  signInQuota
} = {}) {
  const events = [];
  const tx = { execute: jest.fn() };
  const linkRows = new Map(links.map((link) => [link.lineUserId, { ...link }]));
  const userRows = new Map(users.map((user) => [user.userId, { ...user }]));
  let nextUserId = 500;
  const linkModel = {
    findByLineUserId: jest.fn(async (lineUserId) => {
      events.push('links.find');
      return linkRows.get(lineUserId) ? { ...linkRows.get(lineUserId) } : null;
    }),
    findByUserId: jest.fn(async (userId) => {
      const row = [...linkRows.values()].find((link) => link.userId === userId);
      return row ? { ...row } : null;
    }),
    insert: jest.fn(async (link) => {
      events.push('links.insert');
      linkRows.set(link.lineUserId, { ...link });
    }),
    repoint: jest.fn(async (link) => {
      events.push('links.repoint');
      if (!linkRows.has(link.lineUserId)) return false;
      linkRows.set(link.lineUserId, { ...link });
      return true;
    }),
    updateDisplayName: jest.fn(async ({ lineUserId, displayName }) => {
      events.push('links.updateDisplayName');
      linkRows.get(lineUserId).displayName = displayName;
      return true;
    }),
    remove: jest.fn(async ({ lineUserId }) => {
      events.push('links.remove');
      return linkRows.delete(lineUserId);
    })
  };
  const userModel = {
    lockAuthState: jest.fn(async ({ userId }) => {
      events.push('users.lock');
      return userRows.get(userId) ? { ...userRows.get(userId) } : null;
    }),
    findById: jest.fn(async (userId) => {
      const row = userRows.get(userId);
      return row && row.isActive ? { ...row } : null;
    }),
    insert: jest.fn(async (user) => {
      events.push('users.insert');
      const userId = nextUserId++;
      userRows.set(userId, { ...user, userId, isActive: true, credentialGeneration: 0 });
      return userId;
    }),
    deactivate: jest.fn(async (userId) => {
      events.push('users.deactivate');
      userRows.get(userId).isActive = false;
      return true;
    }),
    reactivate: jest.fn(async (userId) => {
      events.push('users.reactivate');
      userRows.get(userId).isActive = true;
      return true;
    })
  };
  const reservationRows = reservations.map((row) => ({ ...row }));
  const reservationModel = {
    listIdsForCustomer: jest.fn(async (customerId) => {
      events.push('reservations.list');
      return reservationRows
        .filter((row) => row.customerId === customerId)
        .map(({ reservationId, product }) => ({ reservationId, product }));
    }),
    moveCustomer: jest.fn(async ({ reservationIds, fromUserId, toUserId }) => {
      events.push('reservations.move');
      let moved = 0;
      for (const row of reservationRows) {
        if (row.customerId === fromUserId && reservationIds.includes(row.reservationId)) {
          row.customerId = toUserId;
          moved += 1;
        }
      }
      return moved;
    })
  };
  const authSessions = {
    findCreatedAt: jest.fn(async () => sessionCreatedAt)
  };
  const changeRows = [];
  const changes = {
    insert: jest.fn(async (change) => {
      events.push('changes.insert');
      changeRows.push({ undoneAt: null, ...change });
    }),
    findById: jest.fn(async (id) => changeRows.find((row) => row.id === id) || null),
    findNewestByLineUserId: jest.fn(
      async (lineUserId) => changeRows.filter((row) => row.lineUserId === lineUserId).at(-1) || null
    ),
    markUndone: jest.fn(async ({ id, undoneAt }) => {
      const row = changeRows.find((entry) => entry.id === id && entry.undoneAt === null);
      if (!row) return false;
      row.undoneAt = undoneAt;
      return true;
    })
  };
  const communityAccess = {
    listHeadCommunityIds: jest.fn(async () => new Set()),
    isProductManager
  };
  const notifier = { connected: jest.fn(async () => {}) };
  const logger = { error: jest.fn(), warn: jest.fn() };
  const sessions = {
    revokeClientSessions: jest.fn(async () => {
      events.push('sessions.revoke');
      return 1;
    }),
    issue: jest.fn(async ({ user }) => {
      events.push('sessions.issue');
      return { accessToken: 'access', refreshToken: 'refresh', user: { userId: user.userId } };
    })
  };
  const ticket = { epoch: 4 };
  const breaker = {
    permit: jest.fn(async () => {
      events.push('breaker.permit');
      return ticket;
    }),
    record: jest.fn(async () => {
      events.push('breaker.record');
    })
  };
  const login = {
    verifyIdToken: jest.fn(async () => {
      events.push('login.verify');
      return {
        lineUserId: LINE_ID,
        displayName: 'Somchai',
        issuedAt: NOW - 10,
        expiresAt: NOW + 600,
        ...identity
      };
    })
  };
  const withTransaction = jest.fn(async (fn) => {
    events.push('tx.begin');
    return fn(tx);
  });
  const passwordHasher = {
    hash: jest.fn(async (value, rounds) => `hash(${rounds}):${value}`),
    compare: jest.fn(async (value, hash) => hash === `hash:${value}`)
  };
  const service = createLineAccountService({
    login,
    breaker,
    sessions,
    withTransaction,
    users: userModel,
    links: linkModel,
    reservations: reservationModel,
    authSessions,
    changes,
    communityAccess,
    notifier,
    logger,
    clock: () => NOW,
    passwordHasher,
    bcryptRounds: 4,
    ...(signInQuota && { signInQuota })
  });
  return {
    service,
    events,
    tx,
    ticket,
    linkRows,
    userRows,
    links: linkModel,
    users: userModel,
    sessions,
    breaker,
    login,
    withTransaction,
    passwordHasher,
    reservations: reservationModel,
    reservationRows,
    authSessions,
    changes,
    changeRows,
    communityAccess,
    notifier,
    logger
  };
}

const buyer = (overrides = {}) => ({
  userId: 7,
  role: 'user',
  isActive: true,
  credentialGeneration: 3,
  ...overrides
});
const linkTo = (userId, overrides = {}) => ({
  lineUserId: LINE_ID,
  userId,
  isLineOnly: false,
  credentialGeneration: 3,
  linkedAt: NOW - 100,
  ...overrides
});

describe('token verification', () => {
  test('forged, expired or wrong-audience token is refused', async () => {
    for (const code of ['INVALID_GRANT', 'VALIDATION']) {
      for (const operation of ['signIn', 'createAutomaticAccount']) {
        const fixture = setup({ links: [linkTo(7)], users: [buyer()] });
        fixture.login.verifyIdToken.mockRejectedValueOnce(applicationError(code, 'rejected'));
        await expect(fixture.service[operation]({ idToken: 'forged' })).rejects.toMatchObject({
          code: 'INVALID_GRANT',
          statusCode: 401
        });
        expect(fixture.withTransaction).not.toHaveBeenCalled();
        expect(fixture.sessions.issue).not.toHaveBeenCalled();
        expect(fixture.breaker.record).toHaveBeenCalledWith(fixture.ticket, false);
      }
    }
  });

  test('an open breaker refuses before calling LINE or opening a transaction', async () => {
    const fixture = setup({ links: [linkTo(7)], users: [buyer()] });
    fixture.breaker.permit.mockRejectedValueOnce(
      applicationError('PROVIDER_UNAVAILABLE', 'The provider is unavailable')
    );
    await expect(fixture.service.signIn({ idToken: 'token' })).rejects.toMatchObject({
      code: 'PROVIDER_UNAVAILABLE'
    });
    expect(fixture.login.verifyIdToken).not.toHaveBeenCalled();
    expect(fixture.withTransaction).not.toHaveBeenCalled();
    expect(fixture.breaker.record).not.toHaveBeenCalled();
  });

  test('only an unavailable provider counts as a breaker failure', async () => {
    for (const [code, failed] of [
      ['PROVIDER_UNAVAILABLE', true],
      ['AUTH_OVERLOADED', false],
      ['INVALID_GRANT', false]
    ]) {
      const fixture = setup();
      fixture.login.verifyIdToken.mockRejectedValueOnce(applicationError(code, 'provider'));
      await expect(fixture.service.signIn({ idToken: 'token' })).rejects.toMatchObject({
        code: code === 'PROVIDER_UNAVAILABLE' || code === 'AUTH_OVERLOADED' ? code : 'INVALID_GRANT'
      });
      expect(fixture.breaker.record).toHaveBeenCalledTimes(1);
      expect(fixture.breaker.record).toHaveBeenCalledWith(fixture.ticket, failed);
    }
    const fixture = setup({ links: [linkTo(7)], users: [buyer()] });
    await fixture.service.signIn({ idToken: 'token' });
    expect(fixture.breaker.record).toHaveBeenCalledWith(fixture.ticket, false);
  });

  test('the token is verified before any transaction opens', async () => {
    const fixture = setup({ links: [linkTo(7)], users: [buyer()] });
    await fixture.service.signIn({ idToken: 'token' });
    expect(fixture.events.slice(0, 4)).toEqual([
      'breaker.permit',
      'login.verify',
      'breaker.record',
      'tx.begin'
    ]);
    expect(fixture.login.verifyIdToken).toHaveBeenCalledWith('token');
  });
});

describe('per LINE id sign-in quota', () => {
  test('the 11th sign-in in the window is AUTH_OVERLOADED and issues nothing', async () => {
    const fixture = setup({ users: [buyer()], links: [linkTo(7)] });
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await fixture.service.signIn({ idToken: 'token' });
    }
    fixture.sessions.issue.mockClear();
    await expect(fixture.service.signIn({ idToken: 'token' })).rejects.toMatchObject({
      code: 'AUTH_OVERLOADED'
    });
    expect(fixture.sessions.issue).not.toHaveBeenCalled();
  });

  test('automatic account creation counts against the same quota and creates nothing', async () => {
    const quota = { take: jest.fn(() => false) };
    const fixture = setup({ signInQuota: quota });
    await expect(
      fixture.service.createAutomaticAccount({ idToken: 'token' })
    ).rejects.toMatchObject({
      code: 'AUTH_OVERLOADED'
    });
    expect(fixture.users.insert).not.toHaveBeenCalled();
    expect(fixture.links.insert).not.toHaveBeenCalled();
    expect(quota.take).toHaveBeenCalledWith(LINE_ID);
  });

  test('the quota is checked after verification and keyed by the verified LINE id', async () => {
    const quota = { take: jest.fn(() => true) };
    const fixture = setup({ users: [buyer()], links: [linkTo(7)], signInQuota: quota });
    quota.take.mockImplementation(() => {
      fixture.events.push('quota.take');
      return true;
    });
    await fixture.service.signIn({ idToken: 'token' });
    expect(quota.take).toHaveBeenCalledWith(LINE_ID);
    expect(fixture.events.indexOf('login.verify')).toBeLessThan(
      fixture.events.indexOf('quota.take')
    );
  });

  test('a token that fails verification never spends the quota', async () => {
    const quota = { take: jest.fn(() => true) };
    const fixture = setup({ signInQuota: quota });
    fixture.login.verifyIdToken.mockRejectedValue(
      Object.assign(new Error('bad'), { code: 'INVALID_GRANT' })
    );
    await expect(fixture.service.signIn({ idToken: 'forged' })).rejects.toMatchObject({
      code: 'INVALID_GRANT'
    });
    expect(quota.take).not.toHaveBeenCalled();
  });

  test('connect and undo spend the same quota after verification and write nothing', async () => {
    for (const operation of ['connect', 'undo']) {
      const quota = { take: jest.fn(() => false) };
      const fixture = setup({
        links: [linkTo(20, { isLineOnly: true, credentialGeneration: 0 })],
        users: [
          buyer({ firstName: 'Somchai', email: 'somchai@example.com' }),
          buyer({ userId: 20, credentialGeneration: 0 })
        ],
        signInQuota: quota
      });
      quota.take.mockImplementation(() => {
        fixture.events.push('quota.take');
        return false;
      });
      const input =
        operation === 'connect'
          ? {
              actor: {
                userId: 7,
                role: 'user',
                client_id: 'netzero-public',
                sid: 'session-1',
                credential_generation: 3
              },
              idToken: 'token',
              confirm: true
            }
          : { idToken: 'token' };
      await expect(fixture.service[operation](input)).rejects.toMatchObject({
        code: 'AUTH_OVERLOADED',
        statusCode: 429
      });
      expect(quota.take).toHaveBeenCalledWith(LINE_ID);
      expect(fixture.events.indexOf('login.verify')).toBeLessThan(
        fixture.events.indexOf('quota.take')
      );
      // Nothing after the quota: no transaction for the change, no writes.
      expect(fixture.events.slice(fixture.events.indexOf('quota.take') + 1)).toEqual([]);
      expect(fixture.links.insert).not.toHaveBeenCalled();
      expect(fixture.links.repoint).not.toHaveBeenCalled();
      expect(fixture.links.remove).not.toHaveBeenCalled();
      expect(fixture.changes.insert).not.toHaveBeenCalled();
      expect(fixture.changes.markUndone).not.toHaveBeenCalled();
    }
  });

  test('a token that fails verification never spends the quota on connect or undo', async () => {
    const quota = { take: jest.fn(() => true) };
    const fixture = setup({ signInQuota: quota });
    fixture.login.verifyIdToken.mockRejectedValue(
      Object.assign(new Error('bad'), { code: 'INVALID_GRANT' })
    );
    await expect(fixture.service.undo({ idToken: 'forged' })).rejects.toMatchObject({
      code: 'INVALID_GRANT'
    });
    await expect(
      fixture.service.connect({
        actor: {
          userId: 7,
          role: 'user',
          client_id: 'netzero-public',
          sid: 'session-1',
          credential_generation: 3
        },
        idToken: 'forged',
        confirm: true
      })
    ).rejects.toMatchObject({ code: 'INVALID_GRANT' });
    expect(quota.take).not.toHaveBeenCalled();
  });

  test('another LINE id is not limited by the first one', async () => {
    const fixture = setup({ users: [buyer()], links: [linkTo(7)] });
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await fixture.service.signIn({ idToken: 'token' });
    }
    const other = 'U' + 'fedcba9876543210'.repeat(2);
    fixture.login.verifyIdToken.mockResolvedValue({
      lineUserId: other,
      displayName: 'Other',
      issuedAt: NOW - 10,
      expiresAt: NOW + 600
    });
    await expect(fixture.service.signIn({ idToken: 'token' })).rejects.toMatchObject({
      code: 'ACCOUNT_LINK_REQUIRED'
    });
  });
});

describe('signIn', () => {
  test('unlinked id gets ACCOUNT_LINK_REQUIRED', async () => {
    const fixture = setup();
    await expect(fixture.service.signIn({ idToken: 'token' })).rejects.toMatchObject({
      code: 'ACCOUNT_LINK_REQUIRED',
      statusCode: 409
    });
    expect(fixture.sessions.issue).not.toHaveBeenCalled();
    expect(fixture.sessions.revokeClientSessions).not.toHaveBeenCalled();
  });

  test('stale generation, inactive or admin gets no session', async () => {
    const unlinked = setup();
    const unlinkedError = await unlinked.service.signIn({ idToken: 'token' }).catch((e) => e);
    const cases = [
      [linkTo(7, { credentialGeneration: 2 }), buyer(), 'ACCOUNT_LINK_REQUIRED'],
      // A deactivated account stays linked and blocks its LINE user (user ruling, 2026-12-18).
      [linkTo(7), buyer({ isActive: false }), 'FORBIDDEN'],
      [linkTo(7), buyer({ role: 'admin' }), 'FORBIDDEN']
    ];
    for (const [link, user, code] of cases) {
      const fixture = setup({ links: [link], users: [user] });
      const error = await fixture.service.signIn({ idToken: 'token' }).catch((e) => e);
      expect(error).toMatchObject({ code });
      // A refused link reads exactly like no link at all.
      if (code === 'ACCOUNT_LINK_REQUIRED') expect(error.message).toBe(unlinkedError.message);
      expect(fixture.sessions.issue).not.toHaveBeenCalled();
      expect(fixture.sessions.revokeClientSessions).not.toHaveBeenCalled();
    }
  });

  test('sign-in ends the earlier LINE session', async () => {
    const fixture = setup({ links: [linkTo(7)], users: [buyer()] });
    const pair = await fixture.service.signIn({ idToken: 'token' });
    expect(pair).toEqual({ accessToken: 'access', refreshToken: 'refresh', user: { userId: 7 } });
    expect(fixture.withTransaction).toHaveBeenCalledTimes(1);
    expect(fixture.links.findByLineUserId).toHaveBeenCalledWith(LINE_ID, {
      tx: fixture.tx,
      lock: true
    });
    expect(fixture.sessions.revokeClientSessions).toHaveBeenCalledWith({
      userId: 7,
      clientId: 'netzero-line-liff',
      tx: fixture.tx
    });
    expect(fixture.sessions.issue).toHaveBeenCalledWith({
      user: { userId: 7 },
      clientId: 'netzero-line-liff',
      expectedCredentialGeneration: 3,
      tx: fixture.tx
    });
    expect(fixture.events.indexOf('sessions.revoke')).toBeLessThan(
      fixture.events.indexOf('sessions.issue')
    );
  });
});

describe('the stored LINE name', () => {
  const signInAs = async (displayName, stored = 'Somchai') => {
    const fixture = setup({
      links: [linkTo(7, { displayName: stored })],
      users: [buyer()],
      identity: { displayName }
    });
    await fixture.service.signIn({ idToken: 'token' });
    return fixture;
  };

  test('sign-in refreshes a changed LINE name', async () => {
    const fixture = await signInAs('  สมชาย 🌱 ');
    expect(fixture.links.updateDisplayName.mock.calls).toEqual([
      [{ lineUserId: LINE_ID, displayName: 'สมชาย 🌱' }, { tx: fixture.tx }]
    ]);
    expect(fixture.sessions.issue).toHaveBeenCalledTimes(1);
  });

  test.each(['', '   ', 'Somchai'])(
    'sign-in keeps the stored name when LINE sends %j',
    async (displayName) => {
      const fixture = await signInAs(displayName);
      expect(fixture.links.updateDisplayName).not.toHaveBeenCalled();
      expect(fixture.sessions.issue).toHaveBeenCalledTimes(1);
    }
  );

  test('a refused sign-in does not change the name', async () => {
    const fixture = setup({
      links: [linkTo(7, { displayName: 'Old' })],
      users: [buyer({ isActive: false })]
    });
    await expect(fixture.service.signIn({ idToken: 'token' })).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    expect(fixture.links.updateDisplayName).not.toHaveBeenCalled();
  });
});

describe('createAutomaticAccount', () => {
  test('optional contact details are saved with the new account', async () => {
    const fixture = setup();
    await fixture.service.createAutomaticAccount({
      idToken: 'token',
      contact: { phoneNumber: ' 0812345678 ', address: '1 Main Road', contactLineId: 'somchai.j' }
    });
    expect(fixture.users.insert.mock.calls[0][0]).toMatchObject({
      phoneNumber: '0812345678',
      address: '1 Main Road'
    });
    expect(fixture.links.insert.mock.calls[0][0]).toMatchObject({
      displayName: 'Somchai',
      contactLineId: 'somchai.j'
    });
  });

  test.each([undefined, {}, { phoneNumber: '', address: '  ', contactLineId: '' }])(
    'an account is created with no contact details (%j)',
    async (contact) => {
      const fixture = setup();
      await fixture.service.createAutomaticAccount({ idToken: 'token', contact });
      expect(fixture.users.insert.mock.calls[0][0]).toMatchObject({
        phoneNumber: null,
        address: null
      });
      expect(fixture.links.insert.mock.calls[0][0]).toMatchObject({ contactLineId: null });
    }
  );

  test('a missing LINE name is stored as none, not as the fallback name', async () => {
    const fixture = setup({ identity: { displayName: ' ' } });
    await fixture.service.createAutomaticAccount({ idToken: 'token' });
    expect(fixture.users.insert.mock.calls[0][0].firstName).toBe('LINE user');
    expect(fixture.links.insert.mock.calls[0][0].displayName).toBeNull();
  });

  test('automatic account email never contains the LINE id', async () => {
    const fixture = setup();
    await fixture.service.createAutomaticAccount({ idToken: 'token' });
    const second = setup();
    await second.service.createAutomaticAccount({ idToken: 'token' });
    const emails = [fixture, second].map((entry) => entry.users.insert.mock.calls[0][0].email);
    for (const email of emails) {
      expect(email).toMatch(/^line-[0-9a-f]{32}@line-users\.invalid$/);
      expect(email).not.toContain(LINE_ID.slice(1));
      expect(email.toLowerCase()).not.toContain(LINE_ID.toLowerCase());
    }
    expect(emails[0]).not.toBe(emails[1]);
  });

  test('creates a buyer account with a discarded random password and a line-only link', async () => {
    const fixture = setup();
    const pair = await fixture.service.createAutomaticAccount({ idToken: 'token' });
    expect(pair.user.userId).toBe(500);
    const [user, options] = fixture.users.insert.mock.calls[0];
    expect(options).toEqual({ tx: fixture.tx });
    expect(user).toMatchObject({ role: 'user', firstName: 'Somchai', lastName: '' });
    const [secret, rounds] = fixture.passwordHasher.hash.mock.calls[0];
    expect(rounds).toBe(4);
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    expect(user.passwordHash).toBe(`hash(4):${secret}`);
    expect(fixture.links.insert).toHaveBeenCalledWith(
      {
        lineUserId: LINE_ID,
        userId: 500,
        isLineOnly: true,
        credentialGeneration: 0,
        linkedAt: NOW,
        displayName: 'Somchai',
        contactLineId: null
      },
      { tx: fixture.tx }
    );
    expect(fixture.sessions.revokeClientSessions).toHaveBeenCalledWith({
      userId: 500,
      clientId: 'netzero-line-liff',
      tx: fixture.tx
    });
    expect(fixture.sessions.issue).toHaveBeenCalledWith({
      user: { userId: 500 },
      clientId: 'netzero-line-liff',
      expectedCredentialGeneration: 0,
      tx: fixture.tx
    });
    // The live-link pre-check read, then the account transaction.
    expect(fixture.withTransaction).toHaveBeenCalledTimes(2);
    expect(fixture.events.indexOf('login.verify')).toBeLessThan(fixture.events.indexOf('tx.begin'));
  });

  test('an empty or blank display name becomes LINE user', async () => {
    for (const displayName of ['', '   ']) {
      const fixture = setup({ identity: { displayName } });
      await fixture.service.createAutomaticAccount({ idToken: 'token' });
      expect(fixture.users.insert.mock.calls[0][0].firstName).toBe('LINE user');
    }
  });

  test('a live link is a conflict and creates nothing', async () => {
    for (const user of [buyer(), buyer({ role: 'admin' })]) {
      const fixture = setup({ links: [linkTo(7)], users: [user] });
      await expect(
        fixture.service.createAutomaticAccount({ idToken: 'token' })
      ).rejects.toMatchObject({ code: 'CONFLICT', statusCode: 409 });
      expect(fixture.users.insert).not.toHaveBeenCalled();
      expect(fixture.links.insert).not.toHaveBeenCalled();
      expect(fixture.links.repoint).not.toHaveBeenCalled();
      expect(fixture.sessions.issue).not.toHaveBeenCalled();
    }
  });

  test('a deactivated account blocks a new automatic account', async () => {
    const fixture = setup({ links: [linkTo(7)], users: [buyer({ isActive: false })] });
    const error = await fixture.service
      .createAutomaticAccount({ idToken: 'token' })
      .catch((e) => e);
    expect(error).toMatchObject({ code: 'FORBIDDEN' });
    // Refused by the cheap read, before any password hash is spent.
    expect(fixture.passwordHasher.hash).not.toHaveBeenCalled();
    expect(fixture.users.insert).not.toHaveBeenCalled();
    expect(fixture.links.repoint).not.toHaveBeenCalled();
    expect(fixture.links.insert).not.toHaveBeenCalled();
    expect(fixture.sessions.issue).not.toHaveBeenCalled();
    expect(fixture.linkRows.get(LINE_ID).userId).toBe(7);
  });

  test('a stale link is repointed to the new automatic account', async () => {
    for (const [link, user] of [[linkTo(7, { credentialGeneration: 2 }), buyer()]]) {
      const fixture = setup({ links: [link], users: [user] });
      const pair = await fixture.service.createAutomaticAccount({ idToken: 'token' });
      expect(pair.user.userId).toBe(500);
      expect(fixture.links.findByLineUserId).toHaveBeenCalledWith(LINE_ID, {
        tx: fixture.tx,
        lock: true
      });
      expect(fixture.links.insert).not.toHaveBeenCalled();
      expect(fixture.links.repoint).toHaveBeenCalledWith(
        {
          lineUserId: LINE_ID,
          userId: 500,
          isLineOnly: true,
          credentialGeneration: 0,
          linkedAt: NOW,
          displayName: 'Somchai',
          contactLineId: null
        },
        { tx: fixture.tx }
      );
      expect(fixture.linkRows.get(LINE_ID).userId).toBe(500);
    }
  });

  test('a lost race on the link falls through to signIn without a second LINE call', async () => {
    const fixture = setup();
    fixture.links.insert.mockImplementationOnce(async () => {
      // The other request committed its account and link first; this transaction rolls back.
      fixture.userRows.set(9, buyer({ userId: 9, credentialGeneration: 0 }));
      fixture.linkRows.set(LINE_ID, linkTo(9, { isLineOnly: true, credentialGeneration: 0 }));
      throw Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' });
    });
    const pair = await fixture.service.createAutomaticAccount({ idToken: 'token' });
    expect(pair.user.userId).toBe(9);
    expect(fixture.login.verifyIdToken).toHaveBeenCalledTimes(1);
    expect(fixture.breaker.permit).toHaveBeenCalledTimes(1);
    // Pre-check read, the rolled-back account transaction, then sign-in.
    expect(fixture.withTransaction).toHaveBeenCalledTimes(3);
    expect(fixture.sessions.issue).toHaveBeenCalledTimes(1);
    expect(fixture.sessions.issue).toHaveBeenCalledWith({
      user: { userId: 9 },
      clientId: 'netzero-line-liff',
      expectedCredentialGeneration: 0,
      tx: fixture.tx
    });
  });

  test('other database errors are not swallowed', async () => {
    const fixture = setup();
    fixture.links.insert.mockRejectedValueOnce(
      Object.assign(new Error('gone'), { code: 'ER_LOCK_WAIT_TIMEOUT' })
    );
    await expect(
      fixture.service.createAutomaticAccount({ idToken: 'token' })
    ).rejects.toMatchObject({ code: 'ER_LOCK_WAIT_TIMEOUT' });
    // Pre-check read and the account transaction; no sign-in fall-through.
    expect(fixture.withTransaction).toHaveBeenCalledTimes(2);
  });
});

describe('resolveLinkedUser and checkRefresh', () => {
  test('resolveLinkedUser returns the live account or null', async () => {
    const live = setup({ links: [linkTo(7, { isLineOnly: true })], users: [buyer()] });
    await expect(live.service.resolveLinkedUser(LINE_ID, { tx: live.tx })).resolves.toEqual({
      userId: 7,
      role: 'user',
      credentialGeneration: 3,
      isLineOnly: true
    });
    expect(live.withTransaction).not.toHaveBeenCalled();
    for (const [link, user] of [
      [null, buyer()],
      [linkTo(7, { credentialGeneration: 4 }), buyer()],
      [linkTo(7), buyer({ isActive: false })],
      [linkTo(7), buyer({ role: 'admin' })]
    ]) {
      const fixture = setup({ links: link ? [link] : [], users: [user] });
      await expect(fixture.service.resolveLinkedUser(LINE_ID, { tx: fixture.tx })).resolves.toBe(
        null
      );
    }
  });

  test('checkRefresh is false after promotion to admin', async () => {
    const fixture = setup({ links: [linkTo(7)], users: [buyer()] });
    const input = { clientId: 'netzero-line-liff', userId: 7, tx: fixture.tx };
    await expect(fixture.service.checkRefresh(input)).resolves.toBe(true);
    expect(fixture.links.findByUserId).toHaveBeenCalledWith(7, { tx: fixture.tx });
    fixture.userRows.get(7).role = 'admin';
    await expect(fixture.service.checkRefresh(input)).resolves.toBe(false);
  });

  test('checkRefresh is false without a usable link', async () => {
    const cases = [
      [[], [buyer()]],
      [[linkTo(7, { credentialGeneration: 2 })], [buyer()]],
      [[linkTo(7)], [buyer({ isActive: false })]]
    ];
    for (const [links, users] of cases) {
      const fixture = setup({ links, users });
      await expect(fixture.service.checkRefresh({ userId: 7, tx: fixture.tx })).resolves.toBe(
        false
      );
    }
  });

  test('checkRefresh is false when the lookup throws', async () => {
    const fixture = setup({ links: [linkTo(7)], users: [buyer()] });
    fixture.links.findByUserId.mockRejectedValueOnce(new Error('connection lost'));
    await expect(fixture.service.checkRefresh({ userId: 7, tx: fixture.tx })).resolves.toBe(false);
    fixture.users.findById.mockRejectedValueOnce(new Error('connection lost'));
    await expect(fixture.service.checkRefresh({ userId: 7, tx: fixture.tx })).resolves.toBe(false);
  });
});

describe('carried sign-in fixes', () => {
  test('a live link is refused before the password hash is computed', async () => {
    const fixture = setup({ links: [linkTo(7)], users: [buyer()] });
    await expect(
      fixture.service.createAutomaticAccount({ idToken: 'token' })
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(fixture.passwordHasher.hash).not.toHaveBeenCalled();
  });

  test('a throwing breaker record does not mask the verification outcome', async () => {
    const recordFailure = () => Object.assign(new Error('health table gone'), { code: 'ER_X' });
    const passed = setup({ links: [linkTo(7)], users: [buyer()] });
    passed.breaker.record.mockRejectedValueOnce(recordFailure());
    await expect(passed.service.signIn({ idToken: 'token' })).resolves.toMatchObject({
      user: { userId: 7 }
    });
    expect(passed.logger.error).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(passed.logger.error.mock.calls)).toContain('ER_X');

    const refused = setup({ links: [linkTo(7)], users: [buyer()] });
    refused.login.verifyIdToken.mockRejectedValueOnce(applicationError('INVALID_GRANT', 'no'));
    refused.breaker.record.mockRejectedValueOnce(recordFailure());
    await expect(refused.service.signIn({ idToken: 'token' })).rejects.toMatchObject({
      code: 'INVALID_GRANT'
    });
    expect(refused.logger.error).toHaveBeenCalledTimes(1);
  });

  test('a lost race on a stale link falls through to signIn', async () => {
    const fixture = setup({
      links: [linkTo(7, { credentialGeneration: 2 })],
      users: [buyer(), buyer({ userId: 9, credentialGeneration: 0 })]
    });
    const winner = linkTo(9, { isLineOnly: true, credentialGeneration: 0 });
    const stale = linkTo(7, { credentialGeneration: 2 });
    // Plain reads still see the stale link; the locking read sees the committed winner.
    fixture.links.findByLineUserId.mockImplementation(async (lineUserId, { lock } = {}) => ({
      ...(lock ? winner : stale)
    }));
    const pair = await fixture.service.createAutomaticAccount({ idToken: 'token' });
    expect(pair.user.userId).toBe(9);
    expect(fixture.links.repoint).not.toHaveBeenCalled();
    expect(fixture.login.verifyIdToken).toHaveBeenCalledTimes(1);
    expect(fixture.sessions.issue).toHaveBeenCalledTimes(1);
  });
});

const AUTOMATIC_ID = 20;
const webActor = (overrides = {}) => ({
  userId: 7,
  role: 'user',
  client_id: 'netzero-public',
  sid: 'session-1',
  credential_generation: 3,
  ...overrides
});
const target = (overrides = {}) =>
  buyer({ firstName: 'Somchai', email: 'somchai@example.com', ...overrides });
const automaticSetup = (options = {}) =>
  setup({
    links: [linkTo(AUTOMATIC_ID, { isLineOnly: true, credentialGeneration: 0 })],
    users: [target(), buyer({ userId: AUTOMATIC_ID, credentialGeneration: 0 })],
    reservations: [
      { reservationId: 31, customerId: AUTOMATIC_ID, product: { ownerId: 99, communityId: null } }
    ],
    ...options
  });
const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('connect', () => {
  const expectNothingWritten = (fixture) => {
    expect(fixture.links.insert).not.toHaveBeenCalled();
    expect(fixture.links.repoint).not.toHaveBeenCalled();
    expect(fixture.reservations.moveCustomer).not.toHaveBeenCalled();
    expect(fixture.users.deactivate).not.toHaveBeenCalled();
    expect(fixture.changes.insert).not.toHaveBeenCalled();
    expect(fixture.notifier.connected).not.toHaveBeenCalled();
  };

  test('connect without confirm is refused', async () => {
    for (const confirm of [undefined, false, 'true', 1]) {
      const fixture = automaticSetup();
      await expect(
        fixture.service.connect({ actor: webActor(), idToken: 'token', confirm })
      ).rejects.toMatchObject({ code: 'VALIDATION', statusCode: 400 });
      expect(fixture.login.verifyIdToken).not.toHaveBeenCalled();
      expectNothingWritten(fixture);
    }
  });

  test('connect with a session older than 10 minutes is refused', async () => {
    for (const sessionCreatedAt of [NOW - 601, null]) {
      const fixture = automaticSetup({ sessionCreatedAt });
      await expect(
        fixture.service.connect({ actor: webActor(), idToken: 'token', confirm: true })
      ).rejects.toMatchObject({ code: 'REAUTHENTICATION_REQUIRED', statusCode: 401 });
      expect(fixture.authSessions.findCreatedAt).toHaveBeenCalledWith({
        sessionId: 'session-1',
        userId: 7,
        clientId: 'netzero-public',
        tx: fixture.tx
      });
      expect(fixture.login.verifyIdToken).not.toHaveBeenCalled();
      expectNothingWritten(fixture);
    }
    const fresh = automaticSetup({ sessionCreatedAt: NOW - 600 });
    await expect(
      fresh.service.connect({ actor: webActor(), idToken: 'token', confirm: true })
    ).resolves.toEqual({ linkedAt: NOW, movedReservationCount: 1 });
  });

  test('connect is refused when the password changed after the session token was issued', async () => {
    const fixture = automaticSetup({
      users: [
        target({ credentialGeneration: 4 }),
        buyer({ userId: AUTOMATIC_ID, credentialGeneration: 0 })
      ]
    });
    await expect(
      fixture.service.connect({ actor: webActor(), idToken: 'token', confirm: true })
    ).rejects.toMatchObject({ code: 'REAUTHENTICATION_REQUIRED', statusCode: 401 });
    expectNothingWritten(fixture);
    expect(fixture.sessions.revokeClientSessions).not.toHaveBeenCalled();
    expect(fixture.links.remove).not.toHaveBeenCalled();
  });

  test('the session is checked again under the account lock, after LINE verifies', async () => {
    for (const later of [null, NOW - 601]) {
      const fixture = automaticSetup();
      fixture.authSessions.findCreatedAt
        .mockResolvedValueOnce(NOW - 60)
        .mockImplementationOnce(async () => {
          fixture.events.push('sessions.recheck');
          return later;
        });
      await expect(
        fixture.service.connect({ actor: webActor(), idToken: 'token', confirm: true })
      ).rejects.toMatchObject({ code: 'REAUTHENTICATION_REQUIRED', statusCode: 401 });
      expectNothingWritten(fixture);
      expect(fixture.sessions.revokeClientSessions).not.toHaveBeenCalled();
      expect(fixture.authSessions.findCreatedAt).toHaveBeenLastCalledWith({
        sessionId: 'session-1',
        userId: 7,
        clientId: 'netzero-public',
        tx: fixture.tx,
        lock: true
      });
      expect(fixture.events.lastIndexOf('users.lock')).toBeLessThan(
        fixture.events.indexOf('sessions.recheck')
      );
      expect(fixture.events.indexOf('login.verify')).toBeLessThan(
        fixture.events.indexOf('sessions.recheck')
      );
    }
  });

  test('connect with an ID token older than 5 minutes is refused', async () => {
    for (const issuedAt of [NOW - 301, undefined]) {
      const fixture = automaticSetup({ identity: { issuedAt } });
      await expect(
        fixture.service.connect({ actor: webActor(), idToken: 'token', confirm: true })
      ).rejects.toMatchObject({ code: 'INVALID_GRANT', statusCode: 401 });
      expectNothingWritten(fixture);
    }
    const fresh = automaticSetup({ identity: { issuedAt: NOW - 300 } });
    await expect(
      fresh.service.connect({ actor: webActor(), idToken: 'token', confirm: true })
    ).resolves.toMatchObject({ linkedAt: NOW });
  });

  test('connect from a LINE session is refused', async () => {
    for (const clientId of ['netzero-line-liff', 'glocal-web', undefined]) {
      const fixture = automaticSetup();
      await expect(
        fixture.service.connect({
          actor: webActor({ client_id: clientId }),
          idToken: 'token',
          confirm: true
        })
      ).rejects.toMatchObject({ code: 'REAUTHENTICATION_REQUIRED' });
      expect(fixture.login.verifyIdToken).not.toHaveBeenCalled();
      expectNothingWritten(fixture);
    }
  });

  test('connect to an admin is refused', async () => {
    const byToken = automaticSetup();
    await expect(
      byToken.service.connect({
        actor: webActor({ role: 'admin' }),
        idToken: 'token',
        confirm: true
      })
    ).rejects.toMatchObject({ code: 'FORBIDDEN', statusCode: 403 });
    expect(byToken.login.verifyIdToken).not.toHaveBeenCalled();
    expectNothingWritten(byToken);

    // Promoted after the token was issued: the locked row decides.
    const byRow = automaticSetup({
      users: [target({ role: 'admin' }), buyer({ userId: AUTOMATIC_ID, credentialGeneration: 0 })]
    });
    await expect(
      byRow.service.connect({ actor: webActor(), idToken: 'token', confirm: true })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expectNothingWritten(byRow);
  });

  test('a LINE user whose linked account is deactivated cannot connect elsewhere', async () => {
    const fixture = automaticSetup({
      users: [target(), buyer({ userId: AUTOMATIC_ID, credentialGeneration: 0, isActive: false })]
    });
    await expect(
      fixture.service.connect({ actor: webActor(), idToken: 'token', confirm: true })
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expectNothingWritten(fixture);
  });

  test('notice failure does not fail the connect', async () => {
    for (const failure of ['reject', 'throw']) {
      const fixture = automaticSetup();
      fixture.notifier.connected.mockImplementation((notice) => {
        fixture.events.push('notifier.connected');
        const error = Object.assign(new Error(`push for ${notice.lineUserId}`), {
          code: 'PROVIDER_UNAVAILABLE'
        });
        if (failure === 'throw') throw error;
        return Promise.reject(error);
      });
      await expect(
        fixture.service.connect({ actor: webActor(), idToken: 'token', confirm: true })
      ).resolves.toEqual({ linkedAt: NOW, movedReservationCount: 1 });
      await flush();
      const [notice] = fixture.notifier.connected.mock.calls[0];
      expect(notice).toEqual({
        lineUserId: LINE_ID,
        undoId: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
        maskedAccount: 'Somchai (s***@example.com)'
      });
      const [change] = fixture.changeRows;
      expect(change.id).toBe(crypto.createHash('sha256').update(notice.undoId).digest('hex'));
      expect(change).toMatchObject({
        lineUserId: LINE_ID,
        fromUserId: AUTOMATIC_ID,
        toUserId: 7,
        movedReservationIds: [31],
        createdAt: NOW,
        expiresAt: NOW + 604800
      });
      expect(fixture.events.indexOf('notifier.connected')).toBeGreaterThan(
        fixture.events.indexOf('changes.insert')
      );
      expect(fixture.logger.error).toHaveBeenCalledTimes(1);
      const logged = JSON.stringify(fixture.logger.error.mock.calls);
      expect(logged).toContain('PROVIDER_UNAVAILABLE');
      for (const secret of [LINE_ID, notice.undoId, 'somchai@example.com']) {
        expect(logged).not.toContain(secret);
      }
    }
  });

  test("a connect record is always newer than the LINE id's earlier ones", async () => {
    const fixture = automaticSetup();
    fixture.changeRows.push({
      id: 'earlier',
      lineUserId: LINE_ID,
      fromUserId: null,
      toUserId: 7,
      movedReservationIds: [],
      createdAt: NOW,
      expiresAt: NOW + 604800,
      undoneAt: NOW
    });
    await fixture.service.connect({ actor: webActor(), idToken: 'token', confirm: true });
    const created = fixture.changeRows.at(-1);
    expect(created.createdAt).toBe(NOW + 1);
    expect(created.expiresAt).toBe(NOW + 1 + 604800);
  });

  test('masked account never contains the full email', () => {
    expect(maskAccount({ firstName: 'Somchai', email: 'somchai@example.com' })).toBe(
      'Somchai (s***@example.com)'
    );
    for (const email of ['ab@example.com', 'x@y.co', 'long.name+tag@mail.example.org']) {
      const masked = maskAccount({ firstName: 'Anna', email });
      expect(masked).not.toContain(email);
      const local = email.split('@')[0];
      if (local.length > 1) expect(masked).not.toContain(local);
      expect(masked).toBe(`Anna (${email[0]}***@${email.split('@')[1]})`);
    }
    expect(maskAccount({ firstName: '', email: 'somchai@example.com' })).toBe('s***@example.com');
    expect(maskAccount({ firstName: 'Somchai', email: 'not-an-email' })).toBe('Somchai (***)');
  });
});
