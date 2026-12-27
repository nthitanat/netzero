const assert = require('node:assert/strict');
const { createHash, randomBytes } = require('node:crypto');
const { mkdtemp, writeFile } = require('node:fs/promises');
const path = require('node:path');
const test = require('node:test');
const {
  startDatabase,
  applyCanonicalSchema,
  bindFixturePool
} = require('../support/isolatedMysql.cjs');

const fromMain = (relative) => require('../../netzero-server/' + relative);
const mysqld = process.env.NETZERO_TEST_MYSQLD;
const LINE_CLIENT = 'netzero-line-liff';
const PUBLIC_CLIENT = 'netzero-public';
const SECRETS = {
  channelSecretFile: '0123456789abcdef0123456789abcdef',
  channelAccessTokenFile: 'TokenValue0123456789+/=._-TokenValue',
  loginChannelIdFile: '1650000000',
  openAiKeyFile: 'sk-OpenAiKeyValue0123456789_-abc',
  logHashKeyFile: 'LogHashKeyValue_0123456789-abcdefghijklmnopqrs'
};
const lineId = () => 'U' + randomBytes(16).toString('hex');
const hash = (value) => createHash('sha256').update(value).digest('hex');

// A fake LINE Login verifier: "good:<lineId>" verifies, anything else is refused.
function fakeLogin() {
  const { applicationError } = fromMain('src/errors/applicationError');
  return {
    async verifyIdToken(idToken) {
      const [kind, lineUserId] = String(idToken).split(':');
      if (kind !== 'good') throw applicationError('INVALID_GRANT', 'rejected');
      return { lineUserId };
    }
  };
}

async function startLineRuntime(pool, scratch, clock) {
  const files = {};
  for (const [name, value] of Object.entries(SECRETS)) {
    files[name] = path.join(scratch, name);
    await writeFile(files[name], value + '\n', { mode: 0o600 });
  }
  const { initLineRuntime } = fromMain('src/config/lineRuntime');
  const { createLineOrderTicketService } = fromMain('src/services/LineOrderTicketService');
  const lines = [];
  const runtime = await initLineRuntime({
    env: {
      auth: { localRefreshEnabled: true },
      database: {},
      line: {
        enabled: true,
        liffId: '2000000000-AbCdEfGh',
        liffAppUrl: 'https://engagement.example.test/netzero/liff/',
        ...files,
        assistantModel: 'gpt-4.1-mini',
        assistantDailyLimit: 2000,
        assistantMaxActive: 8,
        replyDeadlineMs: 25000
      }
    },
    database: pool,
    // The fixture's one pool stands in for the assistant pool; ReservationService uses the main one.
    createPool: () => pool,
    logger: { log: (line) => lines.push(line), warn: (line) => lines.push(line) },
    buildServices: (built) => ({
      tickets: createLineOrderTicketService({
        withTransaction: built.withTransaction,
        login: fakeLogin(),
        clock
      })
    })
  });
  assert.deepEqual(lines, ['LINE assistant enabled']);
  assert.ok(runtime?.tickets);
  return runtime;
}

test(
  'LINE order tickets and reservation rules on MySQL',
  {
    skip: !mysqld && 'Set NETZERO_TEST_MYSQLD to a local MySQL server binary',
    timeout: 300000
  },
  async (t) => {
    const scratch = await mkdtemp('/tmp/netzero-line-reserve-');
    const pool = await startDatabase(t, scratch);
    t.after(() => pool.end());
    await applyCanonicalSchema(pool);
    // Models and services capture the pool when first loaded, so bind before requiring them.
    bindFixturePool(pool);

    let now = Math.floor(Date.now() / 1000);
    const { tickets } = await startLineRuntime(pool, scratch, () => now);
    const ReservationService = fromMain('src/services/ReservationService');

    const rows = async (sql, args = []) => (await pool.query(sql, args))[0];
    const one = async (sql, args = []) => (await rows(sql, args))[0];
    let sequence = 0;
    const seedUser = async () => {
      sequence += 1;
      const [result] = await pool.query(
        `INSERT INTO users (email, password, firstName, lastName, role)
         VALUES (?, 'x', 'Somchai', 'Tester', 'user')`,
        [`person${sequence}@example.com`]
      );
      return result.insertId;
    };
    const seedProduct = async (ownerId, { type = 'market', price = 50, stock = 20 } = {}) => {
      const [result] = await pool.query(
        `INSERT INTO products
         (title, price, category, type, user_id, stock_quantity, unassigned_stock_quantity)
         VALUES ('Rice', ?, 'food-beverage', ?, ?, ?, ?)`,
        [price, type, ownerId, stock, stock]
      );
      return result.insertId;
    };
    // A LINE buyer: an account with a link from a fresh LINE id.
    const seedBuyer = async () => {
      const userId = await seedUser();
      const lineUserId = lineId();
      await pool.query(
        `INSERT INTO line_account_links
         (line_user_id, user_id, is_line_only, credential_generation, linked_at)
         VALUES (?, ?, 1, 0, ?)`,
        [lineUserId, userId, now]
      );
      return { userId, lineUserId, actor: { userId, role: 'user', client_id: LINE_CLIENT } };
    };
    const seedPending = async (customerId, productId, count) => {
      for (let index = 0; index < count; index += 1) {
        await pool.query(
          `INSERT INTO product_reservations (user_id, product_id, quantity, reserved_unit_price)
           VALUES (?, ?, 1, 50)`,
          [customerId, productId]
        );
      }
    };
    const reservationsOf = async (userId) =>
      rows(
        `SELECT reservation_id AS id, product_id AS productId, status,
                reserved_unit_price AS price
         FROM product_reservations WHERE user_id = ? ORDER BY reservation_id`,
        [userId]
      );
    const ticketRow = async (ticketId) =>
      one('SELECT * FROM line_order_tickets WHERE id = ?', [hash(ticketId)]);
    const reserve = (actor, productId, orderTicketId, overrides = {}) =>
      ReservationService.createReservation({
        actor,
        data: {
          productId,
          quantity: 1,
          reservedUnitPrice: 50,
          optionOfDelivery: 'delivery',
          ...(orderTicketId && { orderTicketId }),
          ...overrides
        }
      });
    const refusedWith = (code) => (error) => {
      assert.equal(error.code, code);
      return true;
    };

    const sellerId = await seedUser();
    const market = await seedProduct(sellerId);

    await t.test('tickets are stored only as a hash and checked against the ID token', async () => {
      const buyer = await seedBuyer();
      const { ticketId, expiresAt } = await tickets.createTicket({
        lineUserId: buyer.lineUserId,
        productId: market,
        quantity: 2
      });
      assert.match(ticketId, /^[A-Za-z0-9_-]{43}$/);
      assert.equal(expiresAt, now + 1800);
      const stored = await ticketRow(ticketId);
      assert.equal(stored.line_user_id, buyer.lineUserId);
      assert.equal(Number(stored.expires_at), now + 1800);
      assert.equal(stored.used_at, null);
      assert.equal(
        await one('SELECT id FROM line_order_tickets WHERE id = ?', [ticketId]),
        undefined
      );
      assert.deepEqual(
        await tickets.checkTicket({ ticketId, idToken: `good:${buyer.lineUserId}` }),
        { productId: market, quantity: 2, expiresAt: now + 1800 }
      );
      await assert.rejects(
        tickets.checkTicket({ ticketId, idToken: `good:${lineId()}` }),
        refusedWith('ORDER_TICKET_NOT_YOURS')
      );
      await assert.rejects(
        tickets.checkTicket({ ticketId: 'Z'.repeat(43), idToken: `good:${buyer.lineUserId}` }),
        refusedWith('ORDER_TICKET_EXPIRED')
      );
    });

    await t.test('reserve with own ticket succeeds once and marks it used', async () => {
      const buyer = await seedBuyer();
      const { ticketId } = await tickets.createTicket({
        lineUserId: buyer.lineUserId,
        productId: market,
        quantity: 1
      });
      const reservation = await reserve(buyer.actor, market, ticketId);
      assert.equal(reservation.customerId, buyer.userId);
      assert.equal(reservation.status, 'pending');
      assert.equal(Number((await ticketRow(ticketId)).used_at), now);
      await assert.rejects(
        reserve(buyer.actor, market, ticketId),
        refusedWith('ORDER_TICKET_EXPIRED')
      );
      await assert.rejects(
        tickets.checkTicket({ ticketId, idToken: `good:${buyer.lineUserId}` }),
        refusedWith('ORDER_TICKET_EXPIRED')
      );
      assert.equal((await reservationsOf(buyer.userId)).length, 1);
    });

    await t.test(
      'after a password change the stale link cannot reserve, even with a valid ticket',
      async () => {
        const { withTransaction } = fromMain('src/config/database');
        const User = fromMain('src/models/User');
        const buyer = await seedBuyer();
        // A connected website account: the link is not LINE-only.
        await pool.query('UPDATE line_account_links SET is_line_only = 0 WHERE user_id = ?', [
          buyer.userId
        ]);
        const { ticketId } = await tickets.createTicket({
          lineUserId: buyer.lineUserId,
          productId: market,
          quantity: 1
        });
        await withTransaction(async (tx) => {
          const locked = await User.lockAuthState({ userId: buyer.userId, tx });
          assert.ok(
            await User.updatePasswordHash(buyer.userId, 'new-hash', {
              tx,
              expectedGeneration: locked.credentialGeneration
            })
          );
        });
        const stockBefore = await one(
          'SELECT stock_quantity, unassigned_stock_quantity FROM products WHERE id = ?',
          [market]
        );
        await assert.rejects(
          reserve(buyer.actor, market, ticketId),
          refusedWith('ORDER_TICKET_NOT_YOURS')
        );
        assert.equal((await ticketRow(ticketId)).used_at, null);
        assert.deepEqual(await reservationsOf(buyer.userId), []);
        assert.deepEqual(
          await one('SELECT stock_quantity, unassigned_stock_quantity FROM products WHERE id = ?', [
            market
          ]),
          stockBefore
        );
      }
    );

    await t.test('two reservations racing on one ticket give one success', async () => {
      const buyer = await seedBuyer();
      const { ticketId } = await tickets.createTicket({
        lineUserId: buyer.lineUserId,
        productId: market,
        quantity: 1
      });
      const results = await Promise.allSettled([
        reserve(buyer.actor, market, ticketId),
        reserve(buyer.actor, market, ticketId)
      ]);
      const fulfilled = results.filter((result) => result.status === 'fulfilled');
      const rejected = results.filter((result) => result.status === 'rejected');
      assert.equal(fulfilled.length, 1);
      assert.equal(rejected.length, 1);
      assert.equal(rejected[0].reason.code, 'ORDER_TICKET_EXPIRED');
      assert.equal((await reservationsOf(buyer.userId)).length, 1);
    });

    await t.test('expired ticket at submit reserves nothing', async () => {
      const buyer = await seedBuyer();
      const { ticketId } = await tickets.createTicket({
        lineUserId: buyer.lineUserId,
        productId: market,
        quantity: 1
      });
      const issuedAt = now;
      now = issuedAt + 31 * 60;
      try {
        await assert.rejects(
          reserve(buyer.actor, market, ticketId),
          (error) =>
            error.code === 'ORDER_TICKET_EXPIRED' &&
            error.message === 'This order form has expired. Ask the bot again.'
        );
        // Exactly at the expiry second the ticket is already expired.
        now = issuedAt + 1800;
        await assert.rejects(
          reserve(buyer.actor, market, ticketId),
          refusedWith('ORDER_TICKET_EXPIRED')
        );
      } finally {
        now = issuedAt;
      }
      assert.deepEqual(await reservationsOf(buyer.userId), []);
      assert.equal((await ticketRow(ticketId)).used_at, null);
    });

    await t.test(
      "other product, missing ticket or another person's ticket is refused",
      async () => {
        const buyer = await seedBuyer();
        const other = await seedBuyer();
        const secondMarket = await seedProduct(sellerId);
        const { ticketId } = await tickets.createTicket({
          lineUserId: buyer.lineUserId,
          productId: market,
          quantity: 1
        });
        await assert.rejects(
          reserve(buyer.actor, secondMarket, ticketId),
          refusedWith('ORDER_TICKET_EXPIRED')
        );
        await assert.rejects(
          reserve(buyer.actor, market, undefined),
          (error) => error.code === 'VALIDATION' && error.message === 'An order form is required'
        );
        await assert.rejects(
          reserve(other.actor, market, ticketId),
          (error) =>
            error.code === 'ORDER_TICKET_NOT_YOURS' &&
            error.message ===
              'This order form was made for someone else. Tag the bot to get your own.'
        );
        // An account whose link is gone cannot use the ticket either.
        const unlinked = await seedUser();
        await assert.rejects(
          reserve({ userId: unlinked, role: 'user', client_id: LINE_CLIENT }, market, ticketId),
          refusedWith('ORDER_TICKET_NOT_YOURS')
        );
        assert.deepEqual(await reservationsOf(buyer.userId), []);
        assert.deepEqual(await reservationsOf(other.userId), []);
        assert.equal((await ticketRow(ticketId)).used_at, null);
        // The refusals did not spend it: the owner can still reserve.
        await reserve(buyer.actor, market, ticketId);
      }
    );

    await t.test('willing or barter product is refused for LINE', async () => {
      for (const type of ['willing', 'barter']) {
        const buyer = await seedBuyer();
        const productId = await seedProduct(sellerId, { type });
        const { ticketId } = await tickets.createTicket({
          lineUserId: buyer.lineUserId,
          productId,
          quantity: 1
        });
        await assert.rejects(
          reserve(buyer.actor, productId, ticketId),
          (error) =>
            error.code === 'VALIDATION' &&
            error.message === 'Only market products can be reserved from LINE'
        );
        assert.deepEqual(await reservationsOf(buyer.userId), []);
        assert.equal((await ticketRow(ticketId)).used_at, null);
      }
    });

    await t.test(
      'LINE reservation with a stale price gets the price-changed conflict and reserves nothing',
      async () => {
        const buyer = await seedBuyer();
        const priced = await seedProduct(sellerId, { price: 75 });
        const { ticketId } = await tickets.createTicket({
          lineUserId: buyer.lineUserId,
          productId: priced,
          quantity: 1
        });
        await assert.rejects(
          reserve(buyer.actor, priced, ticketId, { reservedUnitPrice: 1 }),
          (error) =>
            error.code === 'CONFLICT' &&
            error.message === 'The product price changed. Reload the product before reserving.'
        );
        assert.deepEqual(await reservationsOf(buyer.userId), []);
        // All or nothing: the conflict did not spend the ticket.
        assert.equal((await ticketRow(ticketId)).used_at, null);
        // At the listed price the same ticket reserves, and the listed value is stored.
        await reserve(buyer.actor, priced, ticketId, { reservedUnitPrice: 75 });
        const [stored] = await reservationsOf(buyer.userId);
        assert.equal(Number(stored.price), 75);
        assert.equal(Number((await ticketRow(ticketId)).used_at), now);
      }
    );

    await t.test('price-on-request product is refused and the ticket stays unused', async () => {
      const buyer = await seedBuyer();
      const productId = await seedProduct(sellerId, { price: 0 });
      const { ticketId } = await tickets.createTicket({
        lineUserId: buyer.lineUserId,
        productId,
        quantity: 1
      });
      await pool.query('UPDATE products SET price_on_request = 1 WHERE id = ?', [productId]);
      await assert.rejects(
        reserve(buyer.actor, productId, ticketId, { reservedUnitPrice: 0 }),
        (error) =>
          error.code === 'CONFLICT' &&
          error.message === "This product's price is on request; contact the seller"
      );
      assert.deepEqual(await reservationsOf(buyer.userId), []);
      assert.equal((await ticketRow(ticketId)).used_at, null);
    });

    await t.test('sixth pending reservation is refused', async () => {
      const buyer = await seedBuyer();
      await seedPending(buyer.userId, market, 5);
      const { ticketId } = await tickets.createTicket({
        lineUserId: buyer.lineUserId,
        productId: market,
        quantity: 1
      });
      await assert.rejects(
        reserve(buyer.actor, market, ticketId),
        (error) =>
          error.code === 'CONFLICT' &&
          error.message === 'You have 5 pending reservations. Cancel one or wait for the seller.'
      );
      assert.equal((await reservationsOf(buyer.userId)).length, 5);
      assert.equal((await ticketRow(ticketId)).used_at, null);
      // Once one is no longer pending, the same ticket works.
      await pool.query(
        `UPDATE product_reservations SET status = 'cancelled'
         WHERE user_id = ? ORDER BY reservation_id LIMIT 1`,
        [buyer.userId]
      );
      await reserve(buyer.actor, market, ticketId);
    });

    await t.test('two tickets racing for the fifth pending slot give one success', async () => {
      const buyer = await seedBuyer();
      await seedPending(buyer.userId, market, 4);
      const issue = () =>
        tickets.createTicket({ lineUserId: buyer.lineUserId, productId: market, quantity: 1 });
      const [first, second] = [await issue(), await issue()];
      const results = await Promise.allSettled([
        reserve(buyer.actor, market, first.ticketId),
        reserve(buyer.actor, market, second.ticketId)
      ]);
      assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
      const [refused] = results.filter((result) => result.status === 'rejected');
      assert.equal(refused.reason.code, 'CONFLICT');
      const pending = (await reservationsOf(buyer.userId)).filter(
        (reservation) => reservation.status === 'pending'
      );
      assert.equal(pending.length, 5);
    });

    await t.test(
      "LINE session cannot cancel a buyer's reservation on the seller's own product",
      async () => {
        const buyerId = await seedUser();
        await seedPending(buyerId, market, 1);
        const [reservation] = await reservationsOf(buyerId);
        await assert.rejects(
          ReservationService.cancelReservation({
            actor: { userId: sellerId, role: 'user', client_id: LINE_CLIENT },
            reservationId: reservation.id
          }),
          refusedWith('FORBIDDEN')
        );
        assert.equal((await reservationsOf(buyerId))[0].status, 'pending');
        // The buyer's own LINE session can cancel it.
        const cancelled = await ReservationService.cancelReservation({
          actor: { userId: buyerId, role: 'user', client_id: LINE_CLIENT },
          reservationId: reservation.id
        });
        assert.equal(cancelled.status, 'cancelled');
      }
    );

    await t.test(
      'the seller sees LINE contact details and never the internal LINE id',
      async () => {
        const seller = await seedUser();
        const product = await seedProduct(seller);
        const buyer = await seedBuyer();
        await pool.query(
          `UPDATE line_account_links SET display_name = 'สมชาย 🌱', contact_line_id = 'somchai.j'
           WHERE line_user_id = ?`,
          [buyer.lineUserId]
        );
        const websiteBuyer = await seedUser();
        await seedPending(buyer.userId, product, 1);
        await seedPending(websiteBuyer, product, 1);
        const orders = await ReservationService.getMyProductReservations({
          actor: { userId: seller, role: 'user', client_id: PUBLIC_CLIENT }
        });
        assert.equal(orders.length, 2, 'each reservation appears once');
        const fromLine = orders.find((order) => order.customerId === buyer.userId);
        assert.equal(fromLine.customer.lineName, 'สมชาย 🌱');
        assert.equal(fromLine.customer.lineContactId, 'somchai.j');
        assert.equal(JSON.stringify(orders).includes(buyer.lineUserId), false);
        const fromWebsite = orders.find((order) => order.customerId === websiteBuyer);
        assert.equal(fromWebsite.customer.lineName, null);
        assert.equal(fromWebsite.customer.lineContactId, null);
      }
    );

    await t.test('an event manager without the product sees no LINE details', async () => {
      const buyer = await seedBuyer();
      await pool.query(
        "UPDATE line_account_links SET display_name = 'Hidden', contact_line_id = 'hidden.id' WHERE user_id = ?",
        [buyer.userId]
      );
      const organizerId = await seedUser();
      const [event] = await pool.query(
        "INSERT INTO events (title, event_date, organizer_user_id) VALUES ('Market', '2027-01-10 09:00:00', ?)",
        [organizerId]
      );
      await seedPending(buyer.userId, market, 1);
      await pool.query('UPDATE product_reservations SET event_id = ? WHERE user_id = ?', [
        event.insertId,
        buyer.userId
      ]);
      const orders = await ReservationService.getEventReservations({
        actor: { userId: organizerId, role: 'user', client_id: PUBLIC_CLIENT },
        eventId: event.insertId
      });
      assert.equal(orders.length, 1);
      assert.equal(orders[0].customer, null);
      assert.doesNotMatch(JSON.stringify(orders), /Hidden|hidden\.id/);
    });

    await t.test('website sessions are unchanged', async () => {
      const buyerId = await seedUser();
      const web = { userId: buyerId, role: 'user', client_id: PUBLIC_CLIENT };
      const willing = await seedProduct(sellerId, { type: 'willing', price: 40 });
      // No order form, a non-market product at the sent price, and no pending limit.
      await seedPending(buyerId, market, 5);
      const reservation = await reserve(web, willing, undefined, { reservedUnitPrice: 30 });
      assert.equal(Number(reservation.reservedUnitPrice), 30);
      await assert.rejects(
        reserve(web, market, undefined, { reservedUnitPrice: 49 }),
        refusedWith('CONFLICT')
      );
      // The seller cancels a buyer's reservation from the website.
      const cancelled = await ReservationService.cancelReservation({
        actor: { userId: sellerId, role: 'user', client_id: PUBLIC_CLIENT },
        reservationId: reservation.reservationId
      });
      assert.equal(cancelled.status, 'cancelled');
    });
  }
);
