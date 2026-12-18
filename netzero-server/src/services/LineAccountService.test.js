const { applicationError } = require('../errors/applicationError');
const { createLineAccountService } = require('./LineAccountService');

const LINE_ID = 'U' + '0123456789abcdef'.repeat(2);
const NOW = 1800000000;

function setup({ links = [], users = [], identity = {} } = {}) {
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
    })
  };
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
  const passwordHasher = { hash: jest.fn(async (value, rounds) => `hash(${rounds}):${value}`) };
  const service = createLineAccountService({
    login,
    breaker,
    sessions,
    withTransaction,
    users: userModel,
    links: linkModel,
    clock: () => NOW,
    passwordHasher,
    bcryptRounds: 4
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
    passwordHasher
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
      [linkTo(7), buyer({ isActive: false }), 'ACCOUNT_LINK_REQUIRED'],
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

describe('createAutomaticAccount', () => {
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
        linkedAt: NOW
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
    expect(fixture.withTransaction).toHaveBeenCalledTimes(1);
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

  test('a stale link is repointed to the new automatic account', async () => {
    for (const [link, user] of [
      [linkTo(7, { credentialGeneration: 2 }), buyer()],
      [linkTo(7), buyer({ isActive: false })]
    ]) {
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
          linkedAt: NOW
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
    expect(fixture.withTransaction).toHaveBeenCalledTimes(2);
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
    expect(fixture.withTransaction).toHaveBeenCalledTimes(1);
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
