const bcrypt = require('bcryptjs');
const { hkdfSync } = require('node:crypto');
const { createVerifierCipher } = require('../security/verifierCipher');
const User = require('../models/User');
const IdentityLink = require('../models/IdentityLink');
const LineAccountLink = require('../models/LineAccountLink');
const { readAttempt, readPreparation, readGrant } = require('../models/HandoffGrant');
const { CLIENT_ID } = require('../models/AuthClient');
const { CLIENT_IDS } = require('../security/clientPolicy');
const { createAuthOperationService } = require('./AuthOperationService');
const {
  ref,
  isRef,
  hash,
  equal,
  sec,
  fail,
  challengeFor,
  verifyCsrf,
  one
} = require('../security/handoffProof');
const { registerBody, loginBody } = require('../validators/authValidator');

const LOCAL = 'netzero_local_session';
const FEDERATED = 'netzero_asem_session';
const PUBLIC = CLIENT_IDS.PUBLIC;
const LIFF_LINK = 'liff-link';
const ATTEMPT_MS = 600000;
const CODE_MS = 60000;
const attemptBinding = (row, id = String(row.operation_id), grant = '') => ({
  id,
  browser: String(row.browser_scope),
  clientId: String(row.client_id),
  platform: 'netzero',
  purpose: row.purpose,
  journey: String(row.browser_scope),
  attemptId: String(row.id),
  grant
});
const identityDigest = (identity) =>
  hash(JSON.stringify([identity.status, identity.issuer, identity.subject]));

function createLocalHandoffService({
  database,
  withTransaction,
  clients,
  sessions,
  key,
  externalBase,
  tokenIssuer,
  standaloneCallback,
  liffCallback,
  bcryptRounds = 10,
  clock = Date.now,
  passwordHasher = bcrypt,
  links = LineAccountLink
}) {
  const operations = createAuthOperationService({ withTransaction, key, clock });
  const glocalCallback = new URL('/glocal/bff/v1/callbacks/netzero', externalBase).href;
  const glocal = (row) =>
    equal(row.client_id, CLIENT_ID) && equal(row.redirect_uri, glocalCallback);
  const outcomeKey = Buffer.from(
    hkdfSync('sha256', key, Buffer.alloc(0), 'netzero-handoff-outcome', 32)
  );
  const outcomeCipher = createVerifierCipher(outcomeKey, 'netzero-handoff-outcome');
  const grantContext = (row, id) => [String(row.id), id, String(row.cookie_hash)].join(':');
  const csrfFor = (id, cookieHash) => operations.digest(['local-csrf', id, cookieHash]);
  async function identityFor(userId, db) {
    const link = await IdentityLink.forUser(userId, db);
    return link
      ? { status: 'linked', issuer: link.issuer, subject: link.subject }
      : { status: 'unlinked' };
  }
  // liff-link belongs to the public ASEM start only, and only while a LIFF callback is configured.
  function validBinding(
    { state, nonce, attemptId, codeChallenge, codeChallengeMethod, returnTarget },
    { allowLiff = false } = {}
  ) {
    return (
      [state, nonce, attemptId, codeChallenge].every(isRef) &&
      codeChallengeMethod === 'S256' &&
      (['home', 'netzero-market'].includes(returnTarget) ||
        (allowLiff && returnTarget === LIFF_LINK && Boolean(liffCallback)))
    );
  }

  async function insertAttempt({
    binding,
    mode,
    browserScope = ref(),
    preparationId = ref(),
    browserProof,
    tx
  }) {
    const id = ref();
    const row = {
      id,
      client_id: binding.clientId,
      browser_scope: browserScope,
      purpose: binding.purpose,
      operation_id: ref(),
      expires_at: clock() + ATTEMPT_MS
    };
    await operations.reserveAttempt({
      binding: attemptBinding(row, id),
      expiresAt: row.expires_at,
      tx
    });
    await tx.execute(
      `INSERT INTO handoff_attempts
      (id,preparation_hash,cookie_hash,browser_scope,client_id,purpose,redirect_uri,client_attempt,
       state,nonce,challenge,mode,return_target,operation_id,status,expires_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        id,
        hash(preparationId),
        browserProof ? hash(browserProof) : null,
        browserScope,
        binding.clientId,
        binding.purpose,
        binding.redirectUri,
        binding.attemptId,
        binding.state,
        binding.nonce,
        binding.codeChallenge,
        mode,
        binding.returnTarget,
        row.operation_id,
        browserProof ? 'started' : 'prepared',
        row.expires_at
      ]
    );
    return row;
  }
  async function prepareLocalHandoff({ clientProof, mode, browserScope, ...binding }) {
    if (
      !clients ||
      clientProof?.clientId !== binding.clientId ||
      !(await clients.authenticate(clientProof))
    )
      throw fail('INVALID_CLIENT');
    const client = await clients.find(binding.clientId);
    if (
      client?.redirectUri !== binding.redirectUri ||
      !validBinding(binding) ||
      !(
        (binding.purpose === LOCAL && ['login', 'register'].includes(mode)) ||
        (binding.purpose === FEDERATED && mode === 'asem')
      )
    ) {
      throw fail('INVALID_REQUEST');
    }
    const preparationId = ref();
    await withTransaction((tx) =>
      insertAttempt({
        binding,
        mode,
        preparationId,
        browserScope: isRef(browserScope) ? browserScope : undefined,
        tx
      })
    );
    const path = mode === 'asem' ? '/sso/asem/start' : '/local-handoff/start';
    return {
      preparationId,
      startUrl: externalBase + '/api/v1/auth' + path + '?preparation=' + preparationId
    };
  }

  async function start({ preparationId, mode, tx, browserProof, glocalOnly = false }) {
    if (!isRef(preparationId)) throw fail('INVALID_GRANT');
    const run = async (connection) => {
      const row = await readPreparation(hash(preparationId), connection, true);
      if (
        !row ||
        (mode === 'local' ? row.purpose !== LOCAL : row.purpose !== FEDERATED) ||
        row.status !== 'prepared'
      ) {
        throw fail('INVALID_GRANT');
      }
      if (glocalOnly && !glocal(row)) throw fail('INVALID_GRANT');
      if (row.expires_at <= clock()) throw fail('ATTEMPT_EXPIRED');
      const cookie = browserProof || ref();
      const cookieHash = hash(cookie);
      await connection.execute(
        "UPDATE handoff_attempts SET cookie_hash=?,status='started' WHERE id=?",
        [cookieHash, String(row.id)]
      );
      return {
        interactionId: String(row.id),
        mode: row.mode,
        inputRevision: row.input_revision,
        operationId: String(row.operation_id),
        cookie,
        csrf: csrfFor(String(row.id), cookieHash),
        cookieMaxAge: Number(row.expires_at) - clock(),
        row: { ...row, status: 'started', cookie_hash: cookieHash }
      };
    };
    return tx ? run(tx) : withTransaction(run);
  }

  function startPublic({ binding, browserProof, browserScope, tx }) {
    const redirectUri = binding.returnTarget === LIFF_LINK ? liffCallback : standaloneCallback;
    if (!redirectUri || !validBinding(binding, { allowLiff: true })) throw fail('INVALID_REQUEST');
    return insertAttempt({
      binding: {
        ...binding,
        redirectUri,
        // handoff_attempts.return_target is an ENUM('home','netzero-market') that nothing reads back;
        // the stored redirect_uri is what separates a LIFF return, so the column stays unchanged.
        returnTarget: binding.returnTarget === LIFF_LINK ? 'home' : binding.returnTarget,
        clientId: PUBLIC,
        purpose: FEDERATED
      },
      mode: 'asem',
      browserProof,
      browserScope: browserScope || undefined,
      tx
    });
  }

  function verifyInteraction(row, browserProof, mode, inputRevision, allowCompleted = false) {
    if (
      !isRef(browserProof) ||
      !row ||
      !equal(row.cookie_hash, hash(browserProof)) ||
      row.mode !== mode
    )
      throw fail('INVALID_GRANT');
    if (row.expires_at <= clock()) throw fail('ATTEMPT_EXPIRED');
    if (
      !(row.status === 'started' || (allowCompleted && row.status === 'completed')) ||
      row.input_revision !== inputRevision
    )
      throw fail('ATTEMPT_SUPERSEDED');
  }

  async function createGrant({ row, user, authenticatedAt = clock(), tx }) {
    if (!row || row.status !== 'started' || row.expires_at <= clock())
      throw fail('ATTEMPT_EXPIRED');
    const code = ref();
    const expiresAt = Math.min(clock() + CODE_MS, Number(row.expires_at));
    const identity = await identityFor(user.userId, tx);
    const id = String(row.id);
    const grantId = ref();
    const sealed = outcomeCipher.seal(code, grantContext(row, grantId));
    await tx.execute(
      `INSERT INTO handoff_grants (id,code_hash,code_cipher,attempt_id,client_id,purpose,user_id,credential_generation,
      identity_digest,authenticated_at,expires_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [
        grantId,
        hash(code),
        sealed,
        id,
        String(row.client_id),
        row.purpose,
        user.userId,
        user.credentialGeneration,
        identityDigest(identity),
        authenticatedAt,
        expiresAt
      ]
    );
    await tx.execute("UPDATE handoff_attempts SET status='completed' WHERE id=?", [id]);
    await tx.execute("UPDATE auth_operations SET state='completed' WHERE id=? AND kind='attempt'", [
      id
    ]);
    return { location: grantLocation(row, code), grantId };
  }

  function grantLocation(row, code) {
    const location = new URL(String(row.redirect_uri));
    const params = new URLSearchParams({ code, state: String(row.state) });
    if (equal(row.client_id, PUBLIC)) location.hash = '/auth/asem-complete?' + params;
    else location.search = params.toString();
    return location.href;
  }

  async function recoverGrant({ attemptId, grantId, browserProof }) {
    if (![attemptId, grantId, browserProof].every(isRef)) throw fail('INVALID_GRANT');
    const read = (db, lock = false) =>
      one(db, 'SELECT * FROM handoff_grants WHERE id=?' + (lock ? ' FOR UPDATE' : ''), [grantId]);
    const observed = await read(database);
    if (!observed || !equal(observed.attempt_id, attemptId)) throw fail('INVALID_GRANT');
    return withTransaction(async (tx) => {
      const user = await User.lockAuthState({ userId: observed.user_id, tx });
      const row = await readAttempt(attemptId, tx, true);
      const grant = await read(tx, true);
      if (
        !row ||
        !grant ||
        !equal(row.cookie_hash, hash(browserProof)) ||
        row.status !== 'completed' ||
        row.expires_at <= clock() ||
        grant.expires_at <= clock() ||
        grant.used_at !== null ||
        !grant.code_cipher ||
        !user?.isActive ||
        user.credentialGeneration !== grant.credential_generation ||
        !equal(grant.identity_digest, identityDigest(await identityFor(user.userId, tx)))
      )
        throw fail('INVALID_GRANT');
      const code = outcomeCipher.open(grant.code_cipher, grantContext(row, grantId));
      if (!isRef(code) || !equal(grant.code_hash, hash(code))) throw fail('INVALID_GRANT');
      return { location: grantLocation(row, code) };
    });
  }

  async function authenticateLocalInteraction({
    browserProof,
    interactionId,
    csrf,
    mode,
    credentials,
    inputRevision,
    glocalOnly = false
  }) {
    if (!isRef(interactionId) || !isRef(browserProof) || !['login', 'register'].includes(mode))
      throw fail('INVALID_GRANT');
    verifyCsrf(csrfFor(interactionId, hash(browserProof)), csrf);
    const row = await readAttempt(interactionId, database);
    verifyInteraction(row, browserProof, mode, inputRevision, true);
    if (glocalOnly && !glocal(row)) throw fail('INVALID_GRANT');
    const result = (mode === 'register' ? registerBody : loginBody).validate(credentials);
    if (result.error || Buffer.byteLength(result.value.password, 'utf8') > 72)
      throw fail('INVALID_REQUEST', 'Check the sign-in form');
    const data = result.value;
    const binding = attemptBinding(row);
    const lease = await operations.claimStage({
      binding,
      owner: ref(),
      inputRevision,
      kind: 'password',
      inputDigest: operations.digest([
        'credentials',
        data.email,
        data.password,
        data.firstName,
        data.lastName,
        data.phoneNumber,
        data.address
      ]),
      expiresAt: Number(row.expires_at)
    });
    if (lease.state === 'completed') {
      return recoverGrant({ attemptId: interactionId, grantId: lease.outcome, browserProof });
    }
    if (!lease.acquired) return { pending: lease.state === 'processing', operationId: binding.id };

    const existing = await User.findByEmail(data.email, { tx: database, authState: true });
    // An automatic LINE account is refused after the compare, exactly like a wrong password.
    const verified =
      mode === 'login' &&
      existing &&
      (await passwordHasher.compare(data.password, existing.passwordHash)) &&
      !(await links.isLineOnlyUser(existing.userId, { tx: database }));
    const available =
      mode === 'register' &&
      !(await User.emailExists(data.email, null, { tx: database, includeInactive: true }));
    const passwordHash = available && (await passwordHasher.hash(data.password, bcryptRounds));
    return withTransaction(async (tx) => {
      let user = verified && (await User.lockAuthState({ userId: existing.userId, tx }));
      const current = await readAttempt(interactionId, tx, true);
      verifyInteraction(current, browserProof, mode, inputRevision);
      if (available) {
        let id;
        try {
          id = await User.insert({ ...data, passwordHash, role: 'user' }, { tx });
        } catch (error) {
          if (error.code !== 'ER_DUP_ENTRY') throw error;
        }
        if (id) user = await User.lockAuthState({ userId: id, tx });
      }
      if (
        !user?.isActive ||
        (verified && user.credentialGeneration !== existing.credentialGeneration)
      ) {
        await operations.completeStage({
          binding,
          ...lease,
          expectedRevision: inputRevision,
          terminalState: 'failed',
          tx
        });
        const operationId = ref();
        await tx.execute(
          'UPDATE handoff_attempts SET input_revision=input_revision+1,operation_id=? WHERE id=?',
          [operationId, interactionId]
        );
        return {
          interactionId,
          inputRevision: inputRevision + 1,
          operationId,
          csrf,
          mode,
          invalidCredentials: true
        };
      }
      const output = await createGrant({ row: current, user, tx });
      await User.updateLastLogin(user.userId, { tx });
      await operations.completeStage({
        binding,
        ...lease,
        expectedRevision: inputRevision,
        outcome: output.grantId,
        tx
      });
      return output;
    });
  }

  async function completeHandoff({
    clientProof,
    clientId,
    purpose,
    redirectUri,
    attemptId,
    nonce,
    code,
    codeVerifier,
    publicOrigin
  }) {
    // The public client may come back to either configured callback; the origin must be that
    // callback's, and the stored attempt must carry the same redirect_uri (checked in `matches`).
    const isPublic =
      clientId === PUBLIC &&
      !clientProof &&
      purpose === FEDERATED &&
      [standaloneCallback, liffCallback].some(
        (callback) =>
          callback && redirectUri === callback && publicOrigin === new URL(callback).origin
      );
    if (
      !isPublic &&
      (clientId !== CLIENT_ID ||
        clientProof?.clientId !== clientId ||
        !(await clients?.authenticate(clientProof)))
    ) {
      throw fail('INVALID_CLIENT');
    }
    if (
      !isRef(code) ||
      typeof codeVerifier !== 'string' ||
      !/^[A-Za-z0-9._~-]{43,128}$/.test(codeVerifier)
    )
      throw fail('INVALID_GRANT');
    const codeHash = hash(code);
    const challenge = challengeFor(codeVerifier);
    const matches = (grant, row) =>
      grant &&
      row &&
      row.status === 'completed' &&
      grant.used_at === null &&
      grant.expires_at > clock() &&
      row.expires_at > clock() &&
      equal(grant.client_id, clientId) &&
      grant.purpose === purpose &&
      equal(row.redirect_uri, redirectUri) &&
      equal(row.client_attempt, attemptId) &&
      equal(row.nonce, nonce) &&
      equal(row.challenge, challenge);
    const grant = await readGrant(codeHash, database);
    const row = grant && (await readAttempt(String(grant.attempt_id), database));
    if (!matches(grant, row)) throw fail('INVALID_GRANT');
    const grantId = String(grant.id);
    const binding = attemptBinding(row, grantId, grantId);
    const lease = await operations.claimStage({
      binding,
      owner: ref(),
      inputRevision: 1,
      kind: 'exchange',
      inputDigest: operations.digest(['exchange', codeHash, challenge, nonce]),
      expiresAt: Number(grant.expires_at)
    });
    if (!lease.acquired) throw fail('INVALID_GRANT');
    return withTransaction(async (tx) => {
      const user = await User.lockAuthState({ userId: grant.user_id, tx });
      const current = await readAttempt(String(grant.attempt_id), tx, true);
      const latest = await readGrant(codeHash, tx, true);
      if (
        !matches(latest, current) ||
        !user?.isActive ||
        user.credentialGeneration !== latest.credential_generation
      )
        throw fail('INVALID_GRANT');
      if (!isPublic && (await clients.find(clientId, tx))?.redirectUri !== redirectUri)
        throw fail('INVALID_GRANT');
      const identity = await identityFor(user.userId, tx);
      if (
        !equal(latest.identity_digest, identityDigest(identity)) ||
        (purpose === FEDERATED && identity.status !== 'linked')
      )
        throw fail('INVALID_GRANT');
      const pair = await sessions.issue({
        user,
        clientId,
        clientProof,
        expectedCredentialGeneration: user.credentialGeneration,
        tx
      });
      const { userId, ...profile } = pair.user;
      const tokens = { ...pair, user: { id: userId, ...profile } };
      await tx.execute('UPDATE handoff_grants SET used_at=?,code_cipher=NULL WHERE id=?', [
        clock(),
        grantId
      ]);
      await tx.execute('UPDATE handoff_attempts SET cookie_hash=NULL WHERE id=?', [
        String(current.id)
      ]);
      await operations.completeStage({ binding, ...lease, expectedRevision: 1, tx });
      if (isPublic) return tokens;
      return {
        version: 1,
        clientId,
        purpose,
        nonce,
        attemptId,
        grantId,
        platform: 'netzero',
        tokenIssuer,
        localUserId: userId,
        sessionId: pair.sessionId,
        identity,
        tokens,
        authenticatedAt: sec(latest.authenticated_at),
        expiresAt: sec(latest.expires_at),
        profile: tokens.user
      };
    });
  }

  async function readLocalInteraction({ interactionId, browserProof }) {
    if (!isRef(interactionId) || !isRef(browserProof)) throw fail('INVALID_GRANT');
    const row = await readAttempt(interactionId, database);
    if (!row || row.purpose !== LOCAL) return null;
    verifyInteraction(row, browserProof, row.mode, row.input_revision);
    return {
      interactionId,
      mode: row.mode,
      inputRevision: row.input_revision,
      operationId: String(row.operation_id),
      csrf: csrfFor(interactionId, hash(browserProof)),
      invalidCredentials: row.input_revision > 1
    };
  }
  async function readStatus({ browserProof, operationId }) {
    if (!isRef(browserProof) || !isRef(operationId)) throw fail('INVALID_GRANT');
    const row = await one(database, 'SELECT * FROM handoff_attempts WHERE operation_id=?', [
      operationId
    ]);
    if (!row || !equal(row.cookie_hash, hash(browserProof))) throw fail('INVALID_GRANT');
    return operations.readBoundStatus({ binding: attemptBinding(row) });
  }

  return {
    prepareLocalHandoff,
    start,
    startPublic,
    authenticateLocalInteraction,
    completeHandoff,
    createGrant,
    recoverGrant,
    readLocalInteraction,
    readStatus,
    operations,
    glocal
  };
}
module.exports = { createLocalHandoffService, LOCAL, FEDERATED, PUBLIC, attemptBinding };
