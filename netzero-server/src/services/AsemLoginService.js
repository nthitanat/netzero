const bcrypt = require('bcryptjs');
const User = require('../models/User');
const IdentityLink = require('../models/IdentityLink');
const LineAccountLink = require('../models/LineAccountLink');
const { readAttempt } = require('../models/HandoffGrant');
const { createPkce } = require('../adapters/asemIdentityAdapter');
const { attemptBinding } = require('./LocalHandoffService');
const { registerBody } = require('../validators/authValidator');
const { ref, hash, equal, isRef, one, fail, verifyCsrf } = require('../security/handoffProof');

function createAsemLoginService({
  database,
  withTransaction,
  handoff,
  provider,
  cipher,
  breaker,
  clock = Date.now,
  passwordHasher = bcrypt,
  bcryptRounds = 12,
  pkce = createPkce,
  links = LineAccountLink
}) {
  const { operations } = handoff;
  const csrfFor = (id, cookie) => operations.digest(['asem-onboarding', id, hash(cookie)]);
  const readProvider = (id, db, lock = false) =>
    one(db, 'SELECT * FROM sso_attempts WHERE id=?' + (lock ? ' FOR UPDATE' : ''), [id]);
  const profile = (row) =>
    typeof row.profile === 'string' ? JSON.parse(row.profile) : row.profile;
  const matchesCookie = (row, cookie) =>
    row && isRef(cookie) && equal(row.cookie_hash, hash(cookie));
  function requireGlocal(row) {
    if (!row || !handoff.glocal(row)) throw fail('INVALID_GRANT');
  }
  function validate(row, providerRow, cookie, status) {
    if (!matchesCookie(row, cookie) || !providerRow) throw fail('INVALID_GRANT');
    if (row.expires_at <= clock() || providerRow.expires_at <= clock())
      throw fail('ATTEMPT_EXPIRED');
    if (
      (status === 'completed' ? row.status !== 'completed' : row.status !== 'started') ||
      providerRow.status !== status
    )
      throw fail('ATTEMPT_SUPERSEDED');
  }

  async function startAsemLogin({ preparationId, binding, browserProof, glocalOnly = false }) {
    if (glocalOnly && !preparationId) throw fail('INVALID_GRANT');
    const state = ref();
    const nonce = ref();
    const cookie = ref();
    const { verifier, challenge } = await pkce();
    const prior =
      isRef(browserProof) &&
      (await one(
        database,
        "SELECT browser_scope FROM handoff_attempts WHERE cookie_hash=? AND status='started' AND expires_at>? LIMIT 1",
        [hash(browserProof), clock()]
      ));
    return withTransaction(async (tx) => {
      const row = preparationId
        ? (
            await handoff.start({
              preparationId,
              mode: 'asem',
              tx,
              browserProof: cookie,
              glocalOnly
            })
          ).row
        : await handoff.startPublic({
            binding,
            browserProof: cookie,
            browserScope: prior && String(prior.browser_scope),
            tx
          });
      const attemptId = String(row.id);
      await tx.execute(
        `INSERT INTO sso_attempts (id,state_hash,nonce,verifier_cipher,operation_id,provider_operation_id,status,expires_at)
        VALUES (?,?,?,?,?,?,'awaiting_provider',?)`,
        [
          attemptId,
          hash(state),
          nonce,
          cipher.seal(verifier, attemptId),
          ref(),
          ref(),
          row.expires_at
        ]
      );
      return {
        location: provider.authorize({ state, nonce, attemptId, challenge, silent: glocalOnly }),
        cookie,
        cookieMaxAge: Number(row.expires_at) - clock()
      };
    });
  }

  function view({ row, entry, browserProof, identity, linkRequired, invalidCredentials = false }) {
    const attemptId = String(row.id);
    return {
      interactionId: attemptId,
      operationId: String(entry.operation_id),
      inputRevision: entry.input_revision,
      csrf: csrfFor(attemptId, browserProof),
      identity,
      mode: linkRequired ? 'link' : 'enroll',
      invalidCredentials
    };
  }

  async function completeAsemCallback({ state, code, browserProof, glocalOnly = false }) {
    if (![state, code, browserProof].every(isRef)) throw fail('INVALID_GRANT');
    const providerRow = await one(database, 'SELECT * FROM sso_attempts WHERE state_hash=?', [
      hash(state)
    ]);
    if (!providerRow) throw fail('INVALID_GRANT');
    const attemptId = String(providerRow.id);
    const row = await readAttempt(attemptId, database);
    if (glocalOnly) requireGlocal(row);
    const codeDigest = operations.digest(['provider-code', attemptId, code]);
    if (providerRow.status === 'completed' && providerRow.provider_grant_id) {
      validate(row, providerRow, browserProof, 'completed');
      if (!equal(providerRow.provider_code_digest, codeDigest)) throw fail('INVALID_GRANT');
      return handoff.recoverGrant({
        attemptId,
        grantId: String(providerRow.provider_grant_id),
        browserProof
      });
    }
    if (providerRow.status === 'onboarding') {
      validate(row, providerRow, browserProof, 'onboarding');
      if (!equal(providerRow.provider_code_digest, codeDigest)) throw fail('INVALID_GRANT');
      return onboardingView(row, providerRow, browserProof);
    }
    validate(row, providerRow, browserProof, 'awaiting_provider');
    const verifier = cipher.open(providerRow.verifier_cipher, attemptId);
    const operationId = String(providerRow.provider_operation_id);
    const binding = attemptBinding(row, operationId, String(providerRow.state_hash));
    const lease = await operations.claimStage({
      binding,
      owner: ref(),
      inputRevision: 1,
      kind: 'exchange',
      inputDigest: operations.digest(['asem-exchange', hash(code), hash(verifier)]),
      expiresAt: Number(row.expires_at)
    });
    if (!lease.acquired) {
      if (lease.state === 'processing') return { pending: true, operationId };
      throw fail('ATTEMPT_SUPERSEDED');
    }
    let ticket;
    let identity;
    try {
      ticket = await breaker.permit();
      if (!(await operations.authorizeDispatch({ binding, ...lease })))
        throw fail('ATTEMPT_SUPERSEDED');
      identity = await provider.exchange({
        code,
        verifier,
        attemptId,
        nonce: String(providerRow.nonce)
      });
    } catch (error) {
      if (ticket) await breaker.record(ticket, error.code === 'PROVIDER_UNAVAILABLE');
      await withTransaction((tx) =>
        operations.completeStage({
          binding,
          ...lease,
          expectedRevision: 1,
          terminalState: ticket && error.code === 'PROVIDER_UNAVAILABLE' ? 'uncertain' : 'failed',
          tx
        })
      );
      throw error;
    }
    await breaker.record(ticket, false);
    const linked = await IdentityLink.bySubject(identity, database);
    const linkRequired =
      !linked &&
      (await User.emailExists(identity.email, null, { tx: database, includeInactive: true }));
    return withTransaction(async (tx) => {
      const account = linked && (await User.lockAuthState({ userId: linked.userId, tx }));
      const current = await readAttempt(attemptId, tx, true);
      const entry = await readProvider(attemptId, tx, true);
      validate(current, entry, browserProof, 'awaiting_provider');
      if (linked) {
        const stillLinked = await IdentityLink.bySubject(identity, tx);
        if (!account?.isActive || stillLinked?.userId !== account.userId)
          throw fail('ACCOUNT_INACTIVE');
        const output = await finish({ row: current, user: account, identity, tx });
        await tx.execute(
          'UPDATE sso_attempts SET provider_code_digest=?,provider_grant_id=? WHERE id=?',
          [codeDigest, output.grantId, attemptId]
        );
        await operations.completeStage({
          binding,
          ...lease,
          expectedRevision: 1,
          outcome: output.grantId,
          tx
        });
        return output;
      }
      await tx.execute(
        "UPDATE sso_attempts SET status='onboarding',verifier_cipher=NULL,profile=?,provider_code_digest=? WHERE id=?",
        [JSON.stringify(identity), codeDigest, attemptId]
      );
      await operations.completeStage({
        binding,
        ...lease,
        expectedRevision: 1,
        outcome: attemptId,
        tx
      });
      return view({ row: current, entry, browserProof, identity, linkRequired });
    });
  }

  async function finish({ row, user, identity, tx }) {
    const id = String(row.id);
    const result = await handoff.createGrant({
      row,
      user,
      authenticatedAt: identity.authenticatedAt * 1000,
      tx
    });
    await User.updateLastLogin(user.userId, { tx });
    await tx.execute("UPDATE sso_attempts SET status='completed',verifier_cipher=NULL WHERE id=?", [
      id
    ]);
    return result;
  }

  async function onboard({
    interactionId,
    browserProof,
    csrf,
    inputRevision,
    credentials,
    mode,
    confirmed = false,
    glocalOnly = false
  }) {
    if (!isRef(interactionId) || !isRef(browserProof)) throw fail('INVALID_GRANT');
    verifyCsrf(csrfFor(interactionId, browserProof), csrf);
    const row = await readAttempt(interactionId, database);
    const entry = await readProvider(interactionId, database);
    validate(row, entry, browserProof, entry?.status === 'completed' ? 'completed' : 'onboarding');
    if (glocalOnly) requireGlocal(row);
    if (entry.input_revision !== inputRevision) throw fail('ATTEMPT_SUPERSEDED');
    const identity = profile(entry);
    const linking = mode === 'link';
    const data = linking
      ? { password: credentials.password }
      : registerBody.validate({ ...credentials, email: identity.email });
    if (
      linking
        ? !confirmed || typeof data.password !== 'string' || !data.password
        : Boolean(data.error)
    )
      throw fail('INVALID_REQUEST');
    const input = linking ? data : data.value;
    if (Buffer.byteLength(input.password, 'utf8') > 72) throw fail('INVALID_REQUEST');
    const binding = attemptBinding(row, String(entry.operation_id), String(entry.state_hash));
    const lease = await operations.claimStage({
      binding,
      owner: ref(),
      inputRevision,
      kind: 'password',
      inputDigest: operations.digest([
        'asem-onboarding',
        mode,
        confirmed,
        input.password,
        input.firstName,
        input.lastName,
        input.phoneNumber,
        input.address
      ]),
      expiresAt: Number(entry.expires_at)
    });
    if (lease.state === 'completed') {
      return handoff.recoverGrant({
        attemptId: interactionId,
        grantId: lease.outcome,
        browserProof
      });
    }
    if (!lease.acquired) {
      if (lease.state === 'processing') return { pending: true, operationId: binding.id };
      throw fail('ATTEMPT_SUPERSEDED');
    }

    const byEmail =
      linking && (await User.findByEmail(identity.email, { tx: database, authState: true }));
    // An automatic LINE account is never linked to an ASEM identity: treat it as no account.
    const existing =
      byEmail && !(await links.isLineOnlyUser(byEmail.userId, { tx: database })) && byEmail;
    const passwordValid =
      existing && (await passwordHasher.compare(input.password, existing.passwordHash));
    const passwordHash = !linking && (await passwordHasher.hash(input.password, bcryptRounds));

    async function run(winningLink) {
      return withTransaction(async (tx) => {
        const userId = winningLink?.userId || (passwordValid && existing.userId);
        let user = userId && (await User.lockAuthState({ userId, tx }));
        const current = await readAttempt(interactionId, tx, true);
        const latest = await readProvider(interactionId, tx, true);
        validate(current, latest, browserProof, 'onboarding');
        if (latest.input_revision !== inputRevision) throw fail('ATTEMPT_SUPERSEDED');
        const retry = async (linkRequired, invalidCredentials) => {
          const operationId = ref();
          await tx.execute(
            'UPDATE sso_attempts SET operation_id=?,input_revision=input_revision+1 WHERE id=?',
            [operationId, interactionId]
          );
          await operations.completeStage({
            binding,
            ...lease,
            expectedRevision: inputRevision,
            terminalState: 'failed',
            tx
          });
          return view({
            row: current,
            entry: { operation_id: operationId, input_revision: inputRevision + 1 },
            browserProof,
            identity,
            linkRequired,
            invalidCredentials
          });
        };
        const sameSubject = await IdentityLink.bySubject(identity, tx);
        if (winningLink) {
          if (!user?.isActive || sameSubject?.userId !== user.userId)
            throw fail('ACCOUNT_INACTIVE');
          if (
            linking &&
            (!passwordValid ||
              user.userId !== existing.userId ||
              user.credentialGeneration !== existing.credentialGeneration)
          )
            throw fail('IDENTITY_MISMATCH');
        } else if (linking) {
          if (
            !user?.isActive ||
            user.credentialGeneration !== existing.credentialGeneration ||
            !(await User.emailExists(identity.email, null, { tx, includeInactive: true })) ||
            !(await User.findByEmail(identity.email, { tx }).then(
              (account) => account?.userId === user.userId
            ))
          ) {
            return retry(true, true);
          }
          const prior = await IdentityLink.forUser(user.userId, tx);
          if (
            (prior && (prior.issuer !== identity.issuer || prior.subject !== identity.subject)) ||
            (sameSubject && sameSubject.userId !== user.userId)
          )
            throw fail('IDENTITY_MISMATCH');
          if (!prior) await IdentityLink.insert({ ...identity, userId: user.userId }, tx);
        } else {
          if (await User.emailExists(identity.email, null, { tx, includeInactive: true }))
            return retry(true, false);
          const id = await User.insert(
            { ...input, email: identity.email, passwordHash, role: 'user' },
            { tx }
          );
          user = await User.lockAuthState({ userId: id, tx });
          await IdentityLink.insert({ ...identity, userId: id }, tx);
        }
        const result = await finish({ row: current, user, identity, tx });
        await operations.completeStage({
          binding,
          ...lease,
          expectedRevision: inputRevision,
          outcome: result.grantId,
          tx
        });
        return result;
      });
    }
    const linked = await IdentityLink.bySubject(identity, database);
    try {
      return await run(linked);
    } catch (error) {
      if (error.code !== 'ER_DUP_ENTRY') throw error;
      const winning = await IdentityLink.bySubject(identity, database);
      return run(winning);
    }
  }

  async function onboardingView(row, entry, browserProof) {
    const identity = profile(entry);
    const linkRequired = await User.emailExists(identity.email, null, {
      tx: database,
      includeInactive: true
    });
    return view({ row, entry, browserProof, identity, linkRequired });
  }

  async function reviseOnboarding({
    interactionId,
    browserProof,
    csrf,
    inputRevision,
    glocalOnly = false
  }) {
    if (!isRef(interactionId) || !isRef(browserProof)) throw fail('INVALID_GRANT');
    verifyCsrf(csrfFor(interactionId, browserProof), csrf);
    const next = await withTransaction(async (tx) => {
      const row = await readAttempt(interactionId, tx, true);
      const entry = await readProvider(interactionId, tx, true);
      validate(row, entry, browserProof, 'onboarding');
      if (glocalOnly) requireGlocal(row);
      if (entry.input_revision !== inputRevision) throw fail('ATTEMPT_SUPERSEDED');
      const operationId = ref();
      await tx.execute(
        'UPDATE sso_attempts SET operation_id=?,input_revision=input_revision+1 WHERE id=?',
        [operationId, interactionId]
      );
      await tx.execute(
        "UPDATE auth_operations SET state='cancelled',fence=fence+1 WHERE id=? AND kind='password' AND state='processing'",
        [String(entry.operation_id)]
      );
      return {
        row,
        entry: { ...entry, operation_id: operationId, input_revision: inputRevision + 1 }
      };
    });
    return onboardingView(next.row, next.entry, browserProof);
  }

  async function unlinkIdentity({ actor, password }) {
    const userId = actor?.userId ?? actor?.id;
    const observed = await User.findById(userId, {
      tx: database,
      authState: true,
      includePassword: true
    });
    if (!observed || !(await passwordHasher.compare(password, observed.passwordHash)))
      throw fail('INVALID_PROOF');
    await withTransaction(async (tx) => {
      const user = await User.lockAuthState({ userId, tx });
      if (!user?.isActive || user.credentialGeneration !== observed.credentialGeneration)
        throw fail('INVALID_PROOF');
      await IdentityLink.remove(userId, tx);
    });
  }

  async function readOnboarding({ interactionId, browserProof }) {
    if (!isRef(interactionId) || !isRef(browserProof)) throw fail('INVALID_GRANT');
    const row = await readAttempt(interactionId, database);
    const entry = await readProvider(interactionId, database);
    validate(row, entry, browserProof, 'onboarding');
    return onboardingView(row, entry, browserProof);
  }
  async function readStatus({ operationId, browserProof }) {
    if (!isRef(operationId) || !isRef(browserProof)) throw fail('INVALID_GRANT');
    const entry = await one(
      database,
      'SELECT * FROM sso_attempts WHERE operation_id=? OR provider_operation_id=?',
      [operationId, operationId]
    );
    if (!entry) return handoff.readStatus({ operationId, browserProof });
    const row = await readAttempt(String(entry.id), database);
    if (!matchesCookie(row, browserProof)) throw fail('INVALID_GRANT');
    return operations.readBoundStatus({
      binding: attemptBinding(row, operationId, String(entry.state_hash))
    });
  }

  return {
    startAsemLogin,
    completeAsemCallback,
    submitEnrollment: (input) => onboard({ ...input, mode: 'enroll' }),
    linkExistingAccount: (input) => onboard({ ...input, mode: 'link' }),
    reviseOnboarding,
    unlinkIdentity,
    readOnboarding,
    readStatus
  };
}
module.exports = { createAsemLoginService };
