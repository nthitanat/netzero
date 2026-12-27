const assert = require('node:assert/strict');
const { createHash, generateKeyPairSync, randomBytes } = require('node:crypto');
const { mkdtemp } = require('node:fs/promises');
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
const PASSWORD = 'correct horse battery';
const nowSeconds = () => Math.floor(Date.now() / 1000);

function jwtProfiles() {
  const { createJwtProfile } = fromMain('src/security/jwtProfile');
  const profiles = {};
  for (const tokenUse of ['access', 'refresh']) {
    const pair = generateKeyPairSync('rsa', { modulusLength: 3072 });
    profiles[tokenUse] = createJwtProfile({
      issuer: 'urn:netzero:line-connect-test',
      audience: tokenUse === 'access' ? 'netzero-api' : 'netzero-refresh',
      tokenUse,
      verificationKeys: { [tokenUse]: pair.publicKey },
      signingKey: { kid: tokenUse, key: pair.privateKey }
    });
  }
  return profiles;
}

// A fake LINE Login adapter: "good:<lineId>:<name>:<age seconds>" verifies, anything else fails.
// Each function queued in `whileVerifying` runs during one later verification, standing in for
// something that happens while LINE is being called.
function fakeLogin(whileVerifying = []) {
  const { applicationError } = fromMain('src/errors/applicationError');
  return {
    async verifyIdToken(idToken) {
      const during = whileVerifying.shift();
      if (during) await during();
      const [kind, lineUserId, displayName = '', age = '0'] = String(idToken).split(':');
      if (kind !== 'good') throw applicationError('INVALID_GRANT', 'rejected');
      const issuedAt = nowSeconds() - Number(age);
      return { lineUserId, displayName, issuedAt, expiresAt: issuedAt + 3600 };
    }
  };
}
const lineId = () => 'U' + randomBytes(16).toString('hex');
const hash = (value) => createHash('sha256').update(value).digest('hex');

test(
  'LINE connect, undo and unlink on MySQL',
  {
    skip: !mysqld && 'Set NETZERO_TEST_MYSQLD to a local MySQL server binary',
    timeout: 300000
  },
  async (t) => {
    const scratch = await mkdtemp('/tmp/netzero-line-connect-');
    const pool = await startDatabase(t, scratch);
    t.after(() => pool.end());
    await applyCanonicalSchema(pool);
    // Models capture the pool when first loaded, so bind before any model is required.
    bindFixturePool(pool);

    const { withTransaction } = fromMain('src/config/database');
    const User = fromMain('src/models/User');
    const LineAccountLink = fromMain('src/models/LineAccountLink');
    const { createSessionService } = fromMain('src/services/SessionService');
    const { createLineAccountService } = fromMain('src/services/LineAccountService');
    const { createProviderBreaker } = fromMain('src/services/ProviderBreaker');
    const bcrypt = fromMain('node_modules/bcryptjs');
    const passwordHash = await bcrypt.hash(PASSWORD, 4);

    let accounts;
    const sessions = createSessionService({
      profiles: jwtProfiles(),
      withTransaction,
      users: User,
      refreshEligibility: (input) => accounts.checkRefresh(input)
    });
    const notices = [];
    const logged = [];
    const whileVerifying = [];
    accounts = createLineAccountService({
      login: fakeLogin(whileVerifying),
      breaker: createProviderBreaker({ withTransaction, provider: 'line-login' }),
      sessions,
      withTransaction,
      passwordHasher: bcrypt,
      bcryptRounds: 4,
      notifier: { connected: async (notice) => notices.push(notice) },
      logger: { error: (...args) => logged.push(args), warn: (...args) => logged.push(args) }
    });

    const rows = async (sql, args = []) => (await pool.query(sql, args))[0];
    const one = async (sql, args = []) => (await rows(sql, args))[0];
    let sequence = 0;
    const seedUser = async ({ role = 'user', firstName = 'Somchai' } = {}) => {
      sequence += 1;
      const [result] = await pool.query(
        `INSERT INTO users (email, password, firstName, lastName, role)
         VALUES (?, ?, ?, 'Tester', ?)`,
        [`person${sequence}@example.com`, passwordHash, firstName, role]
      );
      return result.insertId;
    };
    const seedCommunityHead = async (userId) => {
      sequence += 1;
      const [community] = await pool.query(
        "INSERT INTO communities (slug, name_th, name_en) VALUES (?, 'ชุมชน', 'Community')",
        [`community-${sequence}`]
      );
      await pool.query(
        "INSERT INTO community_members (community_id, user_id, role) VALUES (?, ?, 'head')",
        [community.insertId, userId]
      );
      return community.insertId;
    };
    const seedProduct = async (ownerId, communityId = null) => {
      const [result] = await pool.query(
        `INSERT INTO products (title, price, category, type, user_id, community_id)
         VALUES ('Rice', 50, 'food-beverage', 'market', ?, ?)`,
        [ownerId, communityId]
      );
      return result.insertId;
    };
    const reserve = async (customerId, productId) => {
      const [result] = await pool.query(
        `INSERT INTO product_reservations (user_id, product_id, quantity, reserved_unit_price)
         VALUES (?, ?, 1, 50)`,
        [customerId, productId]
      );
      return result.insertId;
    };
    const customerOf = async (reservationId) =>
      (
        await one('SELECT user_id FROM product_reservations WHERE reservation_id = ?', [
          reservationId
        ])
      ).user_id;
    const linkFor = async (id) =>
      one(
        `SELECT user_id AS userId, is_line_only AS isLineOnly,
                credential_generation AS credentialGeneration, linked_at AS linkedAt
         FROM line_account_links WHERE line_user_id = ?`,
        [id]
      );
    const userState = async (userId) =>
      one('SELECT isActive, credential_generation AS gen FROM users WHERE id = ?', [userId]);
    const liveSessions = async (userId, clientId) =>
      (
        await one(
          `SELECT COUNT(*) AS n FROM auth_sessions
           WHERE user_id = ? AND client_id = ? AND revoked_at IS NULL`,
          [userId, clientId]
        )
      ).n;
    const changesFor = async (id) =>
      rows(
        `SELECT id, from_user_id AS fromUserId, to_user_id AS toUserId,
                moved_reservation_ids AS moved, created_at AS createdAt,
                expires_at AS expiresAt, undone_at AS undoneAt
         FROM line_link_changes WHERE line_user_id = ? ORDER BY created_at, id`,
        [id]
      );
    const webActor = async (userId) => {
      const user = await User.findById(userId, { tx: pool, authState: true });
      const pair = await sessions.issue({
        user: { userId },
        clientId: PUBLIC_CLIENT,
        expectedCredentialGeneration: user.credentialGeneration
      });
      return {
        userId,
        role: user.role,
        client_id: PUBLIC_CLIENT,
        sid: pair.sessionId,
        credential_generation: user.credentialGeneration
      };
    };
    const lineActor = async (id) => {
      const pair = await accounts.signIn({ idToken: `good:${id}` });
      return {
        userId: pair.user.userId,
        role: 'user',
        client_id: LINE_CLIENT,
        sid: pair.sessionId
      };
    };
    const automatic = async (id) =>
      (await accounts.createAutomaticAccount({ idToken: `good:${id}:Auto` })).user.userId;
    const connect = (actor, id, age = 0) =>
      accounts.connect({ actor, idToken: `good:${id}::${age}`, confirm: true });
    const lastNotice = (id) => notices.filter((notice) => notice.lineUserId === id).at(-1);

    // Settles the background notice call before checking it.
    const settle = () => new Promise((resolve) => setImmediate(resolve));

    await t.test('connect moves reservations and deactivates the automatic account', async () => {
      const id = lineId();
      const autoId = await automatic(id);
      const sellerId = await seedUser();
      const productId = await seedProduct(sellerId);
      const moved = [await reserve(autoId, productId), await reserve(autoId, productId)];
      const otherCustomer = await seedUser();
      const untouched = await reserve(otherCustomer, productId);
      const targetId = await seedUser({ firstName: 'Malee' });
      const actor = await webActor(targetId);
      assert.equal(await liveSessions(autoId, LINE_CLIENT), 1);

      const before = nowSeconds();
      const result = await connect(actor, id);
      await settle();
      assert.equal(result.movedReservationCount, 2);
      assert.ok(result.linkedAt >= before && result.linkedAt <= before + 60);
      for (const reservationId of moved) assert.equal(await customerOf(reservationId), targetId);
      assert.equal(await customerOf(untouched), otherCustomer);
      assert.equal((await userState(autoId)).isActive, 0);
      assert.equal(await liveSessions(autoId, LINE_CLIENT), 0);
      const target = await userState(targetId);
      assert.deepEqual(await linkFor(id), {
        userId: targetId,
        isLineOnly: 0,
        credentialGeneration: target.gen,
        linkedAt: result.linkedAt
      });

      const notice = lastNotice(id);
      assert.match(notice.undoId, /^[A-Za-z0-9_-]{43}$/);
      assert.match(notice.maskedAccount, /^Malee \(p\*\*\*@example\.com\)$/);
      const [change] = await changesFor(id);
      assert.equal(change.id, hash(notice.undoId));
      assert.equal(change.fromUserId, autoId);
      assert.equal(change.toUserId, targetId);
      assert.deepEqual([...change.moved].sort(), [...moved].sort());
      assert.equal(change.expiresAt - change.createdAt, 604800);
      assert.equal(change.undoneAt, null);

      const resolved = await accounts.resolveLinkedUser(id);
      assert.equal(resolved.userId, targetId);
      assert.equal(resolved.isLineOnly, false);
      const web = await accounts.readStatus({ actor });
      assert.deepEqual(web, {
        isLinked: true,
        linkedAt: result.linkedAt,
        maskedAccount: notice.maskedAccount,
        contactLineId: null,
        undoOffer: null
      });
      const liff = await accounts.readStatus({ actor: await lineActor(id) });
      assert.deepEqual(liff.undoOffer, { expiresAt: change.expiresAt });
      assert.equal(liff.maskedAccount, notice.maskedAccount);

      // The account now has a live link.
      await assert.rejects(connect(actor, lineId()), { code: 'CONFLICT' });
      await assert.rejects(connect(await webActor(await seedUser()), id), { code: 'CONFLICT' });
    });

    await t.test(
      "connect refused when a reservation is on the target's own product leaves everything unchanged",
      async () => {
        for (const ownership of ['owner', 'head']) {
          const id = lineId();
          const autoId = await automatic(id);
          const targetId = await seedUser();
          const productId =
            ownership === 'owner'
              ? await seedProduct(targetId)
              : await seedProduct(await seedUser(), await seedCommunityHead(targetId));
          const elsewhere = await seedProduct(await seedUser());
          const reservations = [await reserve(autoId, elsewhere), await reserve(autoId, productId)];
          const noticesBefore = notices.length;
          await assert.rejects(connect(await webActor(targetId), id), { code: 'CONFLICT' });
          await settle();
          for (const reservationId of reservations) {
            assert.equal(await customerOf(reservationId), autoId);
          }
          const link = await linkFor(id);
          assert.equal(link.userId, autoId);
          assert.equal(link.isLineOnly, 1);
          assert.equal((await userState(autoId)).isActive, 1);
          assert.equal(await liveSessions(autoId, LINE_CLIENT), 1);
          assert.deepEqual(await changesFor(id), []);
          assert.equal(await LineAccountLink.findByUserId(targetId, { tx: pool }), null);
          assert.equal(notices.length, noticesBefore);
        }
      }
    );

    await t.test('connect checks session and ID token age against the database', async () => {
      const id = lineId();
      const targetId = await seedUser();
      const actor = await webActor(targetId);
      await assert.rejects(connect(actor, id, 301), { code: 'INVALID_GRANT' });
      await pool.query('UPDATE auth_sessions SET created_at = created_at - 601 WHERE id = ?', [
        actor.sid
      ]);
      await assert.rejects(connect(actor, id), { code: 'REAUTHENTICATION_REQUIRED' });
      const loggedOut = await webActor(targetId);
      await pool.query('UPDATE auth_sessions SET revoked_at = created_at WHERE id = ?', [
        loggedOut.sid
      ]);
      await assert.rejects(connect(loggedOut, id), { code: 'REAUTHENTICATION_REQUIRED' });
      assert.equal(await linkFor(id), undefined);
      const admin = await webActor(await seedUser({ role: 'admin' }));
      await assert.rejects(connect(admin, id), { code: 'FORBIDDEN' });
      assert.equal(await linkFor(id), undefined);
    });

    await t.test(
      'a password change or logout while LINE verifies refuses the connect and changes nothing',
      async () => {
        for (const change of ['password', 'logout']) {
          const id = lineId();
          const autoId = await automatic(id);
          const productId = await seedProduct(await seedUser());
          const reservationId = await reserve(autoId, productId);
          const targetId = await seedUser();
          const actor = await webActor(targetId);
          whileVerifying.push(async () => {
            if (change === 'logout') {
              await pool.query('UPDATE auth_sessions SET revoked_at = created_at WHERE id = ?', [
                actor.sid
              ]);
              return;
            }
            await withTransaction(async (tx) => {
              const locked = await User.lockAuthState({ userId: targetId, tx });
              assert.ok(
                await User.updatePasswordHash(targetId, passwordHash, {
                  tx,
                  expectedGeneration: locked.credentialGeneration
                })
              );
            });
          });
          const noticesBefore = notices.length;
          await assert.rejects(connect(actor, id), { code: 'REAUTHENTICATION_REQUIRED' }, change);
          await settle();
          assert.equal(whileVerifying.length, 0);
          const link = await linkFor(id);
          assert.equal(link.userId, autoId, change);
          assert.equal(link.isLineOnly, 1);
          assert.equal((await userState(autoId)).isActive, 1);
          assert.equal(await liveSessions(autoId, LINE_CLIENT), 1);
          assert.equal(await customerOf(reservationId), autoId);
          assert.deepEqual(await changesFor(id), []);
          assert.equal(await LineAccountLink.findByUserId(targetId, { tx: pool }), null);
          assert.equal(notices.length, noticesBefore);
        }
      }
    );

    await t.test('two racing connects give one success', async (sub) => {
      const outcomes = {};
      for (const shape of ['automatic', 'unlinked', 'same target']) {
        for (let round = 0; round < 3; round += 1) {
          const id = lineId();
          const autoId = shape === 'automatic' ? await automatic(id) : null;
          const productId = await seedProduct(await seedUser());
          const reservationId = autoId ? await reserve(autoId, productId) : null;
          const first = await seedUser();
          const second = shape === 'same target' ? first : await seedUser();
          const actors = [await webActor(first), await webActor(second)];
          const results = await Promise.allSettled(actors.map((actor) => connect(actor, id)));
          const fulfilled = results.filter((result) => result.status === 'fulfilled');
          const rejected = results.filter((result) => result.status === 'rejected');
          assert.equal(fulfilled.length, 1, `${shape}: exactly one connect succeeds`);
          assert.equal(rejected[0].reason.code, 'CONFLICT', `${shape}: ${rejected[0].reason}`);
          const link = await linkFor(id);
          assert.ok([first, second].includes(link.userId));
          assert.equal(link.isLineOnly, 0);
          const changes = await changesFor(id);
          assert.equal(changes.length, 1);
          assert.equal(changes[0].toUserId, link.userId);
          if (reservationId) assert.equal(await customerOf(reservationId), link.userId);
          const loser = link.userId === first ? second : first;
          if (loser !== link.userId) {
            assert.equal(await LineAccountLink.findByUserId(loser, { tx: pool }), null);
          }
          outcomes[shape] = (outcomes[shape] || 0) + 1;
        }
      }
      sub.diagnostic('race rounds ' + JSON.stringify(outcomes));
    });

    // One connected automatic account, with two moved reservations, ready to undo.
    const connectedAutomatic = async () => {
      const id = lineId();
      const autoId = await automatic(id);
      const productId = await seedProduct(await seedUser());
      const moved = [await reserve(autoId, productId), await reserve(autoId, productId)];
      const targetId = await seedUser();
      const actor = await webActor(targetId);
      await connect(actor, id);
      await settle();
      return { id, autoId, productId, moved, targetId, actor, undoId: lastNotice(id).undoId };
    };
    const expectRestored = async ({ id, autoId, moved, targetId }) => {
      const auto = await userState(autoId);
      assert.equal(auto.isActive, 1);
      const link = await linkFor(id);
      assert.equal(link.userId, autoId);
      assert.equal(link.isLineOnly, 1);
      assert.equal(link.credentialGeneration, auto.gen);
      for (const reservationId of moved) assert.equal(await customerOf(reservationId), autoId);
      assert.equal(await liveSessions(autoId, LINE_CLIENT), 0);
      assert.equal(await liveSessions(targetId, LINE_CLIENT), 0);
      const pair = await accounts.signIn({ idToken: `good:${id}` });
      assert.equal(pair.user.userId, autoId);
      const [change] = await changesFor(id);
      assert.notEqual(change.undoneAt, null);
    };

    await t.test('undo restores link, account and moved reservations only', async () => {
      const state = await connectedAutomatic();
      const targetLine = await lineActor(state.id);
      assert.equal(targetLine.userId, state.targetId);
      const ownBefore = await reserve(state.targetId, state.productId);
      const result = await accounts.undo({ undoId: state.undoId, idToken: `good:${state.id}` });
      assert.deepEqual(result, { restored: true });
      await expectRestored(state);
      assert.equal(await customerOf(ownBefore), state.targetId);
      // The connected account is otherwise unchanged: active, website session still live.
      assert.equal((await userState(state.targetId)).isActive, 1);
      assert.equal((await liveSessions(state.targetId, PUBLIC_CLIENT)) > 0, true);
      assert.equal(await LineAccountLink.findByUserId(state.targetId, { tx: pool }), null);
    });

    // An automatic account with contact details, connected to an account with its own.
    const contactOf = async (userId) => {
      const row = await one('SELECT phoneNumber AS phone, address FROM users WHERE id = ?', [
        userId
      ]);
      return { ...row };
    };
    const contactLineIdOf = async (id) =>
      (
        await one('SELECT contact_line_id AS value FROM line_account_links WHERE line_user_id = ?', [
          id
        ])
      ).value;
    const connectedWithContact = async ({ auto, target }) => {
      const id = lineId();
      const { user } = await accounts.createAutomaticAccount({
        idToken: `good:${id}:Auto`,
        contact: { phoneNumber: auto.phone, address: auto.address, contactLineId: 'somchai.j' }
      });
      const targetId = await seedUser();
      await pool.query('UPDATE users SET phoneNumber = ?, address = ? WHERE id = ?', [
        target.phone,
        target.address,
        targetId
      ]);
      await connect(await webActor(targetId), id);
      await settle();
      const undo = () =>
        accounts.undo({ undoId: lastNotice(id).undoId, idToken: `good:${id}` });
      const unlink = async () =>
        accounts.unlink({ actor: await webActor(targetId), password: PASSWORD });
      return { id, autoId: user.userId, targetId, undo, unlink };
    };

    await t.test('connect fills only blank contact details', async () => {
      for (const blank of [null, '', '  ']) {
        const state = await connectedWithContact({
          auto: { phone: '0811111111', address: 'A' },
          target: { phone: '0822222222', address: blank }
        });
        assert.deepEqual(await contactOf(state.targetId), { phone: '0822222222', address: 'A' });
      }
      const nothing = await connectedWithContact({
        auto: { phone: '', address: '' },
        target: { phone: null, address: 'Own' }
      });
      assert.deepEqual(await contactOf(nothing.targetId), { phone: null, address: 'Own' });
    });

    await t.test('undo removes the contact details the connect copied', async () => {
      const state = await connectedWithContact({
        auto: { phone: '0811111111', address: 'A' },
        target: { phone: '0822222222', address: null }
      });
      await state.undo();
      assert.deepEqual(await contactOf(state.targetId), { phone: '0822222222', address: null });
      assert.deepEqual(await contactOf(state.autoId), { phone: '0811111111', address: 'A' });
    });

    await t.test('undo keeps contact details changed after the connect', async () => {
      const state = await connectedWithContact({
        auto: { phone: '0811111111', address: 'A' },
        target: { phone: null, address: null }
      });
      await pool.query("UPDATE users SET address = 'B' WHERE id = ?", [state.targetId]);
      await state.undo();
      assert.deepEqual(await contactOf(state.targetId), { phone: null, address: 'B' });
    });

    await t.test('undo and unlink keep details the connected account already had', async () => {
      for (const leave of ['undo', 'unlink']) {
        const same = { phone: '0811111111', address: 'Home' };
        const state = await connectedWithContact({ auto: same, target: same });
        await state[leave]();
        assert.deepEqual(await contactOf(state.targetId), same, leave);
      }
    });

    await t.test('unlink removes copied details unless they were changed', async () => {
      const state = await connectedWithContact({
        auto: { phone: '0811111111', address: 'A' },
        target: { phone: null, address: null }
      });
      await pool.query("UPDATE users SET address = 'B' WHERE id = ?", [state.targetId]);
      assert.deepEqual(await state.unlink(), { unlinked: true });
      assert.deepEqual(await contactOf(state.targetId), { phone: null, address: 'B' });
      assert.deepEqual(await contactOf(state.autoId), { phone: '0811111111', address: 'A' });
    });

    await t.test('undo and unlink clear nothing for a connect made before copies were recorded', async () => {
      for (const leave of ['undo', 'unlink']) {
        const state = await connectedWithContact({
          auto: { phone: '0811111111', address: 'A' },
          target: { phone: null, address: null }
        });
        await pool.query(
          'UPDATE line_link_changes SET copied_contact_fields = NULL WHERE line_user_id = ?',
          [state.id]
        );
        await state[leave]();
        assert.deepEqual(await contactOf(state.targetId), { phone: '0811111111', address: 'A' });
      }
    });

    await t.test('a typed LINE ID survives connect and undo', async () => {
      const state = await connectedWithContact({
        auto: { phone: null, address: null },
        target: { phone: null, address: null }
      });
      assert.equal(await contactLineIdOf(state.id), 'somchai.j');
      await state.undo();
      assert.equal(await contactLineIdOf(state.id), 'somchai.j');
    });

    await t.test('undo is refused while the connected account is deactivated', async () => {
      const state = await connectedAutomatic();
      await pool.query('UPDATE users SET isActive = FALSE WHERE id = ?', [state.targetId]);
      await assert.rejects(accounts.undo({ undoId: state.undoId, idToken: `good:${state.id}` }), {
        code: 'FORBIDDEN'
      });
      // Nothing moved back: the LINE user stays blocked on the deactivated account.
      assert.equal((await linkFor(state.id)).userId, state.targetId);
      assert.equal((await userState(state.autoId)).isActive, 0);
      for (const reservationId of state.moved) {
        assert.equal(await customerOf(reservationId), state.targetId);
      }
      const [change] = await changesFor(state.id);
      assert.equal(change.undoneAt, null);
    });

    await t.test('reservations made after the connect stay', async () => {
      const state = await connectedAutomatic();
      const later = await reserve(state.targetId, state.productId);
      await accounts.undo({ undoId: state.undoId, idToken: `good:${state.id}` });
      await expectRestored(state);
      assert.equal(await customerOf(later), state.targetId);
    });

    await t.test('undo with only the ID token undoes the newest open connect', async () => {
      const state = await connectedAutomatic();
      const liff = await lineActor(state.id);
      assert.ok((await accounts.readStatus({ actor: liff })).undoOffer);
      await accounts.undo({ idToken: `good:${state.id}` });
      await expectRestored(state);
      await assert.rejects(accounts.undo({ idToken: `good:${state.id}` }), { code: 'CONFLICT' });

      // A direct connect (no automatic account) is undone by removing the link.
      const direct = lineId();
      const targetId = await seedUser();
      await connect(await webActor(targetId), direct);
      const [change] = await changesFor(direct);
      assert.equal(change.fromUserId, null);
      assert.deepEqual(change.moved, []);
      await accounts.undo({ idToken: `good:${direct}` });
      assert.equal(await linkFor(direct), undefined);
      assert.equal((await userState(targetId)).isActive, 1);
      await assert.rejects(accounts.undo({ idToken: `good:${lineId()}` }), {
        code: 'INVALID_GRANT'
      });
    });

    await t.test('undo refused for another LINE id, after 7 days and twice', async () => {
      const state = await connectedAutomatic();
      const unchanged = async () => {
        const link = await linkFor(state.id);
        assert.equal(link.userId, state.targetId);
        assert.equal((await userState(state.autoId)).isActive, 0);
        for (const reservationId of state.moved) {
          assert.equal(await customerOf(reservationId), state.targetId);
        }
        assert.equal((await changesFor(state.id))[0].undoneAt, null);
      };
      const other = lineId();
      await automatic(other);
      for (const input of [
        { undoId: state.undoId, idToken: `good:${other}` },
        { undoId: randomBytes(32).toString('base64url'), idToken: `good:${state.id}` },
        { undoId: 'short', idToken: `good:${state.id}` },
        { undoId: state.undoId, idToken: 'forged' }
      ]) {
        await assert.rejects(accounts.undo(input), { code: 'INVALID_GRANT' });
      }
      await unchanged();

      await pool.query('UPDATE line_link_changes SET expires_at = ? WHERE id = ?', [
        nowSeconds() - 1,
        hash(state.undoId)
      ]);
      await assert.rejects(accounts.undo({ undoId: state.undoId, idToken: `good:${state.id}` }), {
        code: 'ATTEMPT_EXPIRED'
      });
      await assert.rejects(accounts.undo({ idToken: `good:${state.id}` }), {
        code: 'ATTEMPT_EXPIRED'
      });
      const liff = await lineActor(state.id);
      assert.equal((await accounts.readStatus({ actor: liff })).undoOffer, null);
      await unchanged();

      const twice = await connectedAutomatic();
      await accounts.undo({ undoId: twice.undoId, idToken: `good:${twice.id}` });
      await assert.rejects(accounts.undo({ undoId: twice.undoId, idToken: `good:${twice.id}` }), {
        code: 'CONFLICT'
      });
      await expectRestored(twice);
    });

    await t.test(
      'unlink needs the right password and refuses LINE sessions and automatic accounts',
      async () => {
        const id = lineId();
        const targetId = await seedUser();
        const actor = await webActor(targetId);
        await connect(actor, id);
        const liff = await lineActor(id);
        assert.equal(await liveSessions(targetId, LINE_CLIENT), 1);

        await assert.rejects(accounts.unlink({ actor: liff, password: PASSWORD }), {
          code: 'FORBIDDEN'
        });
        await assert.rejects(accounts.unlink({ actor, password: 'wrong password' }), {
          code: 'INVALID_PROOF'
        });
        assert.equal((await linkFor(id)).userId, targetId);
        assert.deepEqual(await accounts.unlink({ actor, password: PASSWORD }), {
          unlinked: true
        });
        assert.equal(await linkFor(id), undefined);
        assert.equal(await liveSessions(targetId, LINE_CLIENT), 0);
        assert.ok((await liveSessions(targetId, PUBLIC_CLIENT)) > 0);
        assert.deepEqual(await accounts.readStatus({ actor }), {
          isLinked: false,
          linkedAt: null,
          maskedAccount: null,
          contactLineId: null,
          undoOffer: null
        });

        const autoLine = lineId();
        const autoId = await automatic(autoLine);
        const autoActor = { userId: autoId, role: 'user', client_id: PUBLIC_CLIENT, sid: 'x' };
        await assert.rejects(accounts.unlink({ actor: autoActor, password: PASSWORD }), {
          code: 'FORBIDDEN'
        });
        assert.equal((await linkFor(autoLine)).userId, autoId);
      }
    );

    await t.test('only the newest connect can be undone', async () => {
      const first = await connectedAutomatic();
      const { id, targetId } = first;
      // The website unlinks; LIFF then creates a new automatic account, which orders.
      assert.deepEqual(await accounts.unlink({ actor: first.actor, password: PASSWORD }), {
        unlinked: true
      });
      const secondAutoId = await automatic(id);
      assert.notEqual(secondAutoId, first.autoId);
      const laterOrder = await reserve(secondAutoId, first.productId);
      await connect(await webActor(targetId), id);
      await settle();
      const second = lastNotice(id).undoId;
      assert.notEqual(second, first.undoId);

      const snapshot = async () => ({
        link: await linkFor(id),
        firstAuto: await userState(first.autoId),
        secondAuto: await userState(secondAutoId),
        customers: await Promise.all(
          [...first.moved, laterOrder].map((reservationId) => customerOf(reservationId))
        ),
        changes: await changesFor(id)
      });
      const before = await snapshot();
      assert.equal(before.link.userId, targetId);
      assert.equal(before.secondAuto.isActive, 0);
      await assert.rejects(accounts.undo({ undoId: first.undoId, idToken: `good:${id}` }), {
        code: 'CONFLICT'
      });
      assert.deepEqual(await snapshot(), before);

      await accounts.undo({ undoId: second, idToken: `good:${id}` });
      const link = await linkFor(id);
      assert.equal(link.userId, secondAutoId);
      assert.equal(link.isLineOnly, 1);
      assert.equal((await userState(secondAutoId)).isActive, 1);
      assert.equal((await userState(first.autoId)).isActive, 0);
      assert.equal(await customerOf(laterOrder), secondAutoId);
      for (const reservationId of first.moved) {
        assert.equal(await customerOf(reservationId), targetId);
      }
      const [olderChange, newestChange] = await changesFor(id);
      assert.equal(olderChange.undoneAt, null);
      assert.notEqual(newestChange.undoneAt, null);
    });

    await t.test('password change makes the link stale and relinking replaces it', async () => {
      const id = lineId();
      const targetId = await seedUser();
      await connect(await webActor(targetId), id);
      await withTransaction(async (tx) => {
        const locked = await User.lockAuthState({ userId: targetId, tx });
        assert.ok(
          await User.updatePasswordHash(targetId, passwordHash, {
            tx,
            expectedGeneration: locked.credentialGeneration
          })
        );
      });
      assert.equal(await accounts.resolveLinkedUser(id), null);
      await assert.rejects(accounts.signIn({ idToken: `good:${id}` }), {
        code: 'ACCOUNT_LINK_REQUIRED'
      });
      const fresh = await webActor(targetId);
      assert.equal((await accounts.readStatus({ actor: fresh })).isLinked, false);

      await connect(fresh, id);
      const link = await linkFor(id);
      assert.equal(link.userId, targetId);
      assert.equal(link.credentialGeneration, (await userState(targetId)).gen);
      assert.equal((await accounts.resolveLinkedUser(id)).userId, targetId);

      // A stale link to another LINE id is replaced too.
      const second = lineId();
      await withTransaction(async (tx) => {
        const locked = await User.lockAuthState({ userId: targetId, tx });
        await User.updatePasswordHash(targetId, passwordHash, {
          tx,
          expectedGeneration: locked.credentialGeneration
        });
      });
      await connect(await webActor(targetId), second);
      assert.equal(await linkFor(id), undefined);
      assert.equal((await linkFor(second)).userId, targetId);
    });

    for (const entry of logged) {
      const text = JSON.stringify(entry);
      for (const notice of notices) {
        assert.ok(!text.includes(notice.lineUserId) && !text.includes(notice.undoId));
      }
    }
  }
);
