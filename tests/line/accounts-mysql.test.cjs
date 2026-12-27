const assert = require('node:assert/strict');
const { generateKeyPairSync, randomBytes } = require('node:crypto');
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

function jwtProfiles() {
  const { createJwtProfile } = fromMain('src/security/jwtProfile');
  const profiles = {};
  for (const tokenUse of ['access', 'refresh']) {
    const pair = generateKeyPairSync('rsa', { modulusLength: 3072 });
    profiles[tokenUse] = createJwtProfile({
      issuer: 'urn:netzero:line-accounts-test',
      audience: tokenUse === 'access' ? 'netzero-api' : 'netzero-refresh',
      tokenUse,
      verificationKeys: { [tokenUse]: pair.publicKey },
      signingKey: { kid: tokenUse, key: pair.privateKey }
    });
  }
  return profiles;
}

// A fake LINE Login adapter: the "ID token" names the LINE id and display name.
function fakeLogin() {
  const { applicationError } = fromMain('src/errors/applicationError');
  return {
    calls: 0,
    async verifyIdToken(idToken) {
      this.calls += 1;
      const [kind, lineUserId, displayName = ''] = String(idToken).split(':');
      if (kind !== 'good') throw applicationError('INVALID_GRANT', 'rejected');
      return { lineUserId, displayName, issuedAt: 1, expiresAt: 2 };
    }
  };
}
const lineId = () => 'U' + randomBytes(16).toString('hex');

test(
  'LINE sign-in and automatic accounts on MySQL',
  {
    skip: !mysqld && 'Set NETZERO_TEST_MYSQLD to a local MySQL server binary',
    timeout: 180000
  },
  async (t) => {
    const scratch = await mkdtemp('/tmp/netzero-line-accounts-');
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
    const { createAuthService } = fromMain('src/services/AuthService');
    const { createProviderBreaker } = fromMain('src/services/ProviderBreaker');
    const bcrypt = fromMain('node_modules/bcryptjs');

    let accounts;
    const sessions = createSessionService({
      profiles: jwtProfiles(),
      withTransaction,
      users: User,
      refreshEligibility: (input) => accounts.checkRefresh(input)
    });
    const login = fakeLogin();
    accounts = createLineAccountService({
      login,
      breaker: createProviderBreaker({ withTransaction, provider: 'line-login' }),
      sessions,
      withTransaction,
      users: User,
      links: LineAccountLink,
      passwordHasher: bcrypt,
      bcryptRounds: 4
    });

    const rows = async (sql, args = []) => (await pool.query(sql, args))[0];
    const linkFor = async (id) =>
      (
        await rows(
          `SELECT user_id AS userId, is_line_only AS isLineOnly,
                  credential_generation AS credentialGeneration, linked_at AS linkedAt
           FROM line_account_links WHERE line_user_id = ?`,
          [id]
        )
      )[0];
    const userCount = async () => (await rows('SELECT COUNT(*) AS n FROM users'))[0].n;
    const liveLineSessions = async (userId) =>
      (
        await rows(
          `SELECT COUNT(*) AS n FROM auth_sessions
           WHERE user_id = ? AND client_id = ? AND revoked_at IS NULL`,
          [userId, LINE_CLIENT]
        )
      )[0].n;

    await t.test('an unlinked LINE id gets ACCOUNT_LINK_REQUIRED', async () => {
      await assert.rejects(accounts.signIn({ idToken: 'good:' + lineId() }), {
        code: 'ACCOUNT_LINK_REQUIRED'
      });
      await assert.rejects(accounts.signIn({ idToken: 'forged' }), { code: 'INVALID_GRANT' });
    });

    await t.test('automatic account, sign-in, refresh and promotion', async () => {
      const id = lineId();
      const before = Math.floor(Date.now() / 1000);
      const created = await accounts.createAutomaticAccount({ idToken: `good:${id}:Somchai` });
      const userId = created.user.userId;
      const [user] = await rows(
        'SELECT email, firstName, lastName, role, isActive, credential_generation AS gen FROM users WHERE id = ?',
        [userId]
      );
      assert.match(user.email, /^line-[0-9a-f]{32}@line-users\.invalid$/);
      assert.ok(!user.email.includes(id.slice(1)));
      assert.deepEqual(
        { ...user, email: undefined },
        {
          email: undefined,
          firstName: 'Somchai',
          lastName: '',
          role: 'user',
          isActive: 1,
          gen: 0
        }
      );
      const link = await linkFor(id);
      assert.equal(link.userId, userId);
      assert.equal(link.isLineOnly, 1);
      assert.equal(link.credentialGeneration, 0);
      assert.ok(Number(link.linkedAt) >= before && Number(link.linkedAt) <= before + 60);
      assert.equal(await LineAccountLink.isLineOnlyUser(userId, { tx: pool }), true);
      assert.equal(await liveLineSessions(userId), 1);

      await assert.rejects(accounts.createAutomaticAccount({ idToken: `good:${id}` }), {
        code: 'CONFLICT'
      });

      // Sign-in ends the earlier LINE session.
      const signedIn = await accounts.signIn({ idToken: `good:${id}` });
      assert.equal(signedIn.user.userId, userId);
      assert.notEqual(signedIn.sessionId, created.sessionId);
      assert.equal(await liveLineSessions(userId), 1);
      const [old] = await rows('SELECT revoked_at AS revokedAt FROM auth_sessions WHERE id = ?', [
        created.sessionId
      ]);
      assert.notEqual(old.revokedAt, null);

      // The live link lets the LINE session renew; promotion to admin stops it.
      const rotated = await sessions.rotate({ refreshToken: signedIn.refreshToken });
      assert.equal(rotated.sessionId, signedIn.sessionId);
      await pool.query("UPDATE users SET role = 'admin' WHERE id = ?", [userId]);
      await assert.rejects(sessions.rotate({ refreshToken: rotated.refreshToken }), {
        code: 'REAUTHENTICATION_REQUIRED'
      });
      await assert.rejects(accounts.signIn({ idToken: `good:${id}` }), { code: 'FORBIDDEN' });
      await assert.rejects(accounts.createAutomaticAccount({ idToken: `good:${id}` }), {
        code: 'CONFLICT'
      });
      assert.equal((await linkFor(id)).userId, userId);
    });

    await t.test('contact details and the LINE name are stored and refreshed', async () => {
      const contactOf = async (id) => ({
        ...(
          await rows(
            `SELECT u.phoneNumber AS phone, u.address, l.display_name AS name,
                    l.contact_line_id AS contactLineId
             FROM line_account_links l JOIN users u ON u.id = l.user_id WHERE l.line_user_id = ?`,
            [id]
          )
        )[0]
      });
      const id = lineId();
      await accounts.createAutomaticAccount({
        idToken: `good:${id}:Somchai`,
        contact: { phoneNumber: '0812345678', address: '1 ถนนสุขุมวิท', contactLineId: 'somchai.j' }
      });
      const saved = { phone: '0812345678', address: '1 ถนนสุขุมวิท', contactLineId: 'somchai.j' };
      assert.deepEqual(await contactOf(id), { ...saved, name: 'Somchai' });
      await accounts.signIn({ idToken: `good:${id}:สมชาย 🌱` });
      assert.deepEqual(await contactOf(id), { ...saved, name: 'สมชาย 🌱' });
      await accounts.signIn({ idToken: `good:${id}` });
      assert.deepEqual(await contactOf(id), { ...saved, name: 'สมชาย 🌱' });

      const { createLineService } = fromMain('src/services/LineService');
      const line = createLineService();
      const { userId } = await linkFor(id);
      const updated = await line.updateContact({
        actor: { userId },
        phoneNumber: '02',
        address: '',
        contactLineId: '@shop'
      });
      assert.equal(updated.contactLineId, '@shop');
      assert.deepEqual(await contactOf(id), {
        phone: '02',
        address: '',
        contactLineId: '@shop',
        name: 'สมชาย 🌱'
      });
      // Saving the same LINE ID again is not a missing link.
      await line.updateContact({ actor: { userId }, phoneNumber: '02', address: '', contactLineId: '@shop' });

      const blank = lineId();
      await accounts.createAutomaticAccount({ idToken: `good:${blank}` });
      assert.deepEqual(await contactOf(blank), {
        phone: null,
        address: null,
        name: null,
        contactLineId: null
      });
    });

    await t.test('concurrent account creation yields one account', async (sub) => {
      const outcomes = { bothSessions: 0, conflictThenSignIn: 0 };
      for (let round = 0; round < 6; round += 1) {
        const id = lineId();
        const usersBefore = await userCount();
        const results = await Promise.allSettled([
          accounts.createAutomaticAccount({ idToken: `good:${id}:Racer` }),
          accounts.createAutomaticAccount({ idToken: `good:${id}:Racer` })
        ]);
        assert.equal(await userCount(), usersBefore + 1, 'exactly one user row, no orphan');
        const [{ n: links }] = await rows(
          'SELECT COUNT(*) AS n FROM line_account_links WHERE line_user_id = ?',
          [id]
        );
        assert.equal(links, 1);
        const link = await linkFor(id);
        const fulfilled = results.filter((result) => result.status === 'fulfilled');
        const rejected = results.filter((result) => result.status === 'rejected');
        assert.ok(fulfilled.length >= 1, 'at least one call returns a session');
        for (const result of fulfilled) assert.equal(result.value.user.userId, link.userId);
        for (const result of rejected) assert.equal(result.reason.code, 'CONFLICT');
        if (rejected.length) {
          const pair = await accounts.signIn({ idToken: `good:${id}` });
          assert.equal(pair.user.userId, link.userId);
          outcomes.conflictThenSignIn += 1;
        } else {
          outcomes.bothSessions += 1;
        }
        // One LINE session at a time for the account.
        assert.equal(await liveLineSessions(link.userId), 1);
      }
      sub.diagnostic('race outcomes ' + JSON.stringify(outcomes));
    });

    await t.test('concurrent account creation on a stale link yields one account', async (sub) => {
      const outcomes = { bothSessions: 0, conflict: 0 };
      for (let round = 0; round < 6; round += 1) {
        const id = lineId();
        const first = await accounts.createAutomaticAccount({ idToken: `good:${id}:First` });
        await pool.query(
          'UPDATE users SET credential_generation = credential_generation + 1 WHERE id = ?',
          [first.user.userId]
        );
        const usersBefore = await userCount();
        const results = await Promise.allSettled([
          accounts.createAutomaticAccount({ idToken: `good:${id}:Racer` }),
          accounts.createAutomaticAccount({ idToken: `good:${id}:Racer` })
        ]);
        assert.equal(await userCount(), usersBefore + 1, 'exactly one new account, no orphan');
        const link = await linkFor(id);
        assert.notEqual(link.userId, first.user.userId);
        for (const result of results) {
          if (result.status === 'fulfilled') assert.equal(result.value.user.userId, link.userId);
          else assert.equal(result.reason.code, 'CONFLICT');
        }
        if (results.every((result) => result.status === 'fulfilled')) outcomes.bothSessions += 1;
        else outcomes.conflict += 1;
        assert.equal(await liveLineSessions(link.userId), 1);
      }
      sub.diagnostic('stale race outcomes ' + JSON.stringify(outcomes));
      // The loser signs in to the winner's account instead of failing (timing may still let a
      // loser read the committed link first, which is a genuine conflict).
      assert.ok(outcomes.bothSessions > 0, 'a lost stale-link race falls through to sign-in');
    });

    await t.test('automatic account cannot log in with any password', async () => {
      const id = lineId();
      const created = await accounts.createAutomaticAccount({ idToken: `good:${id}:` });
      const [user] = await rows('SELECT email, password, firstName FROM users WHERE id = ?', [
        created.user.userId
      ]);
      assert.equal(user.firstName, 'LINE user');
      assert.match(user.password, /^\$2[aby]\$04\$/);
      const auth = createAuthService({
        users: User,
        sessions,
        withTransaction,
        isEnabled: () => true
      });
      for (const password of ['', 'LINE user', id, user.email, randomBytes(32).toString('hex')]) {
        await assert.rejects(auth.login({ email: user.email, password }), {
          code: 'UNAUTHORIZED'
        });
      }
    });

    await t.test('a deactivated account blocks its LINE user', async () => {
      const id = lineId();
      const first = await accounts.createAutomaticAccount({ idToken: `good:${id}:First` });
      await pool.query('UPDATE users SET isActive = FALSE WHERE id = ?', [first.user.userId]);
      await assert.rejects(accounts.signIn({ idToken: `good:${id}` }), { code: 'FORBIDDEN' });
      assert.equal(await accounts.checkRefresh({ userId: first.user.userId, tx: pool }), false);
      const usersBefore = await userCount();
      await assert.rejects(accounts.createAutomaticAccount({ idToken: `good:${id}:Again` }), {
        code: 'FORBIDDEN'
      });
      assert.equal(await userCount(), usersBefore, 'no new account');
      assert.equal((await linkFor(id)).userId, first.user.userId);
      // Reactivating the account restores LINE sign-in.
      await pool.query('UPDATE users SET isActive = TRUE WHERE id = ?', [first.user.userId]);
      const pair = await accounts.signIn({ idToken: `good:${id}` });
      assert.equal(pair.user.userId, first.user.userId);
    });

    await t.test('stale link is replaced by a new automatic account', async () => {
      for (const makeStale of [
        (userId) =>
          pool.query(
            'UPDATE users SET credential_generation = credential_generation + 1 WHERE id = ?',
            [userId]
          )
      ]) {
        const id = lineId();
        const first = await accounts.createAutomaticAccount({ idToken: `good:${id}:First` });
        await makeStale(first.user.userId);
        await assert.rejects(accounts.signIn({ idToken: `good:${id}` }), {
          code: 'ACCOUNT_LINK_REQUIRED'
        });
        assert.equal(await accounts.checkRefresh({ userId: first.user.userId, tx: pool }), false);
        const usersBefore = await userCount();
        const second = await accounts.createAutomaticAccount({ idToken: `good:${id}:Second` });
        assert.notEqual(second.user.userId, first.user.userId);
        assert.equal(await userCount(), usersBefore + 1);
        const link = await linkFor(id);
        assert.equal(link.userId, second.user.userId);
        assert.equal(link.isLineOnly, 1);
        assert.equal(link.credentialGeneration, 0);
        assert.equal(await LineAccountLink.findByUserId(first.user.userId, { tx: pool }), null);
        const pair = await accounts.signIn({ idToken: `good:${id}` });
        assert.equal(pair.user.userId, second.user.userId);
      }
    });

    assert.ok(login.calls > 0);
  }
);
