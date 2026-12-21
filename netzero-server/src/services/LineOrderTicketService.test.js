const { createHash } = require('node:crypto');
const { applicationError } = require('../errors/applicationError');
const { createLineOrderTicketService } = require('./LineOrderTicketService');

const NOW = 1800000000;
const OWNER = 'U' + 'a'.repeat(32);
const OTHER = 'U' + 'b'.repeat(32);
const TICKET_ID = 'T'.repeat(43);
const hash = (value) => createHash('sha256').update(value).digest('hex');
const EXPIRED = {
  code: 'ORDER_TICKET_EXPIRED',
  message: 'This order form has expired. Ask the bot again.'
};
const NOT_YOURS = {
  code: 'ORDER_TICKET_NOT_YOURS',
  message: 'This order form was made for someone else. Tag the bot to get your own.'
};

const LIVE_USER = { userId: 9, role: 'user', isActive: true, credentialGeneration: 2 };

function setup({
  ticket,
  link = { lineUserId: OWNER, userId: 9, credentialGeneration: 2 },
  user = LIVE_USER
} = {}) {
  const events = [];
  const tx = { execute: jest.fn() };
  const stored = ticket === undefined ? null : ticket;
  const fixture = {
    events,
    tx,
    withTransaction: jest.fn(async (operation) => {
      events.push('tx');
      return operation(tx);
    }),
    tickets: {
      insert: jest.fn(async () => events.push('tickets.insert')),
      findById: jest.fn(async (id, options) => {
        events.push(options?.lock ? 'tickets.lock' : 'tickets.read');
        return stored && id === stored.id ? { ...stored } : null;
      }),
      markUsed: jest.fn(async () => {
        events.push('tickets.markUsed');
        return true;
      })
    },
    links: {
      findByUserId: jest.fn(async (userId, options) => {
        events.push(options?.lock ? 'links.lock' : 'links.read');
        return link && link.userId === userId ? { ...link } : null;
      })
    },
    users: {
      lockAuthState: jest.fn(async ({ userId }) => {
        events.push('users.lock');
        return user && user.userId === userId ? { ...user } : null;
      })
    },
    login: {
      verifyIdToken: jest.fn(async (idToken) => {
        events.push('login.verify');
        if (idToken === 'owner-token') return { lineUserId: OWNER };
        if (idToken === 'other-token') return { lineUserId: OTHER };
        throw applicationError('INVALID_GRANT', 'LINE sign-in could not be verified');
      })
    },
    randomBytes: jest.fn(() => Buffer.alloc(32, 7)),
    clock: () => NOW
  };
  fixture.service = createLineOrderTicketService(fixture);
  return fixture;
}

const liveTicket = (overrides = {}) => ({
  id: hash(TICKET_ID),
  lineUserId: OWNER,
  productId: 2,
  quantity: 3,
  expiresAt: NOW + 60,
  usedAt: null,
  ...overrides
});

describe('createTicket', () => {
  test('stores only the hash of a 43-character id that lasts 30 minutes', async () => {
    const fixture = setup();
    const result = await fixture.service.createTicket({
      lineUserId: OWNER,
      productId: 2,
      quantity: 3
    });
    const expectedId = Buffer.alloc(32, 7).toString('base64url');
    expect(result).toEqual({ ticketId: expectedId, expiresAt: NOW + 1800 });
    expect(result.ticketId).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(fixture.randomBytes).toHaveBeenCalledWith(32);
    expect(fixture.tickets.insert).toHaveBeenCalledWith(
      {
        id: hash(expectedId),
        lineUserId: OWNER,
        productId: 2,
        quantity: 3,
        expiresAt: NOW + 1800
      },
      { tx: fixture.tx }
    );
    expect(JSON.stringify(fixture.tickets.insert.mock.calls)).not.toContain(expectedId);
    expect(fixture.withTransaction).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['an empty LINE id', { lineUserId: '', productId: 2, quantity: 1 }],
    ['a product id of zero', { lineUserId: OWNER, productId: 0, quantity: 1 }],
    ['a fractional quantity', { lineUserId: OWNER, productId: 2, quantity: 1.5 }],
    ['a zero quantity', { lineUserId: OWNER, productId: 2, quantity: 0 }]
  ])('refuses %s', async (name, input) => {
    const fixture = setup();
    await expect(fixture.service.createTicket(input)).rejects.toMatchObject({
      code: 'VALIDATION'
    });
    expect(fixture.tickets.insert).not.toHaveBeenCalled();
  });
});

describe('checkTicket', () => {
  test('the owner gets the product and quantity after the ID token is verified', async () => {
    const fixture = setup({ ticket: liveTicket() });
    await expect(
      fixture.service.checkTicket({ ticketId: TICKET_ID, idToken: 'owner-token' })
    ).resolves.toEqual({ productId: 2, quantity: 3, expiresAt: NOW + 60 });
    expect(fixture.events).toEqual(['login.verify', 'tx', 'tickets.read']);
    expect(fixture.tickets.findById).toHaveBeenCalledWith(hash(TICKET_ID), { tx: fixture.tx });
    expect(fixture.tickets.markUsed).not.toHaveBeenCalled();
  });

  test("another person's ticket is NOT_YOURS", async () => {
    const fixture = setup({ ticket: liveTicket() });
    await expect(
      fixture.service.checkTicket({ ticketId: TICKET_ID, idToken: 'other-token' })
    ).rejects.toMatchObject(NOT_YOURS);
  });

  test('unknown and used tickets look expired', async () => {
    const unknown = setup();
    await expect(
      unknown.service.checkTicket({ ticketId: TICKET_ID, idToken: 'owner-token' })
    ).rejects.toMatchObject(EXPIRED);
    // Someone else asking about an unknown id learns nothing more than the owner would.
    await expect(
      unknown.service.checkTicket({ ticketId: TICKET_ID, idToken: 'other-token' })
    ).rejects.toMatchObject(EXPIRED);
    const used = setup({ ticket: liveTicket({ usedAt: NOW - 5 }) });
    await expect(
      used.service.checkTicket({ ticketId: TICKET_ID, idToken: 'owner-token' })
    ).rejects.toMatchObject(EXPIRED);
  });

  test('a ticket at or past its expiry is expired', async () => {
    const fixture = setup({ ticket: liveTicket({ expiresAt: NOW }) });
    await expect(
      fixture.service.checkTicket({ ticketId: TICKET_ID, idToken: 'owner-token' })
    ).rejects.toMatchObject(EXPIRED);
  });

  test('a malformed ticket id looks expired without a lookup', async () => {
    const fixture = setup({ ticket: liveTicket() });
    await expect(
      fixture.service.checkTicket({ ticketId: 'short', idToken: 'owner-token' })
    ).rejects.toMatchObject(EXPIRED);
    expect(fixture.tickets.findById).not.toHaveBeenCalled();
  });

  test('a refused ID token stops before any ticket read', async () => {
    const fixture = setup({ ticket: liveTicket() });
    await expect(
      fixture.service.checkTicket({ ticketId: TICKET_ID, idToken: 'forged' })
    ).rejects.toMatchObject({ code: 'INVALID_GRANT' });
    expect(fixture.withTransaction).not.toHaveBeenCalled();
    expect(fixture.tickets.findById).not.toHaveBeenCalled();
  });
});

describe('consumeWithinTransaction', () => {
  const callerTx = { execute: jest.fn() };
  const consume = (fixture, overrides = {}) =>
    fixture.service.consumeWithinTransaction({
      ticketId: TICKET_ID,
      userId: 9,
      productId: 2,
      tx: callerTx,
      ...overrides
    });

  test("locks the ticket, the user's link, then the user, on the caller's transaction and marks it used", async () => {
    const fixture = setup({ ticket: liveTicket() });
    await consume(fixture);
    expect(fixture.events).toEqual([
      'tickets.lock',
      'links.lock',
      'users.lock',
      'tickets.markUsed'
    ]);
    expect(fixture.users.lockAuthState).toHaveBeenCalledWith({ userId: 9, tx: callerTx });
    expect(fixture.tickets.findById).toHaveBeenCalledWith(hash(TICKET_ID), {
      tx: callerTx,
      lock: true
    });
    expect(fixture.links.findByUserId).toHaveBeenCalledWith(9, { tx: callerTx, lock: true });
    expect(fixture.tickets.markUsed).toHaveBeenCalledWith(
      { id: hash(TICKET_ID), usedAt: NOW },
      { tx: callerTx }
    );
    expect(fixture.withTransaction).not.toHaveBeenCalled();
    expect(fixture.login.verifyIdToken).not.toHaveBeenCalled();
  });

  test("another person's ticket is NOT_YOURS", async () => {
    const fixture = setup({ ticket: liveTicket({ lineUserId: OTHER }) });
    await expect(consume(fixture)).rejects.toMatchObject(NOT_YOURS);
    expect(fixture.tickets.markUsed).not.toHaveBeenCalled();
  });

  test('an account with no LINE link cannot use any ticket', async () => {
    const fixture = setup({ ticket: liveTicket(), link: null });
    await expect(consume(fixture)).rejects.toMatchObject(NOT_YOURS);
    expect(fixture.tickets.markUsed).not.toHaveBeenCalled();
  });

  test('a link that is no longer live cannot use its tickets', async () => {
    for (const user of [
      { ...LIVE_USER, credentialGeneration: 3 },
      { ...LIVE_USER, isActive: false },
      { ...LIVE_USER, role: 'admin' },
      null
    ]) {
      const fixture = setup({ ticket: liveTicket(), user });
      await expect(consume(fixture)).rejects.toMatchObject(NOT_YOURS);
      expect(fixture.tickets.markUsed).not.toHaveBeenCalled();
    }
  });

  test('unknown and used tickets look expired', async () => {
    await expect(consume(setup())).rejects.toMatchObject(EXPIRED);
    const used = setup({ ticket: liveTicket({ usedAt: NOW - 1 }) });
    await expect(consume(used)).rejects.toMatchObject(EXPIRED);
    expect(used.tickets.markUsed).not.toHaveBeenCalled();
  });

  test('an expired ticket or one for another product is refused as expired', async () => {
    const expired = setup({ ticket: liveTicket({ expiresAt: NOW }) });
    await expect(consume(expired)).rejects.toMatchObject(EXPIRED);
    const otherProduct = setup({ ticket: liveTicket() });
    await expect(consume(otherProduct, { productId: 3 })).rejects.toMatchObject(EXPIRED);
    expect(otherProduct.tickets.markUsed).not.toHaveBeenCalled();
  });

  test('a ticket used by a racing request in between is expired', async () => {
    const fixture = setup({ ticket: liveTicket() });
    fixture.tickets.markUsed.mockResolvedValue(false);
    await expect(consume(fixture)).rejects.toMatchObject(EXPIRED);
  });

  test('a missing transaction is a programming error', async () => {
    const fixture = setup({ ticket: liveTicket() });
    await expect(consume(fixture, { tx: undefined })).rejects.toThrow(/transaction/);
  });
});
