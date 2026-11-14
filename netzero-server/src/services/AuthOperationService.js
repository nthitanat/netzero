const { createHmac } = require('node:crypto');
const model = require('../models/AuthOperation');

const LEASE_MS = 10000;
const ATTEMPT_MS = 600000;
const MARKER_MS = 900000;
const refPattern = /^[A-Za-z0-9_-]{43}$/;
const digestPattern = /^[a-f0-9]{64}$/;
const active = new Set(['processing', 'possibly_dispatched']);
const resumable = new Set(['waiting', 'processing']);
const same = (stored, supplied) => String(stored) === supplied;

function error(code) {
  return Object.assign(new Error('Authentication operation could not proceed'), { code });
}

function createAuthOperationService({ withTransaction, key, clock = Date.now }) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw error('AUTH_NOT_READY');
  const digest = parts => createHmac('sha256', key).update(JSON.stringify(parts)).digest('hex');

  function scopes(binding) {
    const { id, browser, clientId, platform, purpose, journey, attemptId, grant = '' } = binding;
    if (![id, browser, journey, attemptId].every(value => typeof value === 'string' && refPattern.test(value)) ||
        ![clientId, platform, purpose].every(value => typeof value === 'string' && /^[a-z0-9_-]{1,64}$/.test(value)) ||
        typeof grant !== 'string' || grant.length > 128) throw error('INVALID_REQUEST');
    return {
      scope: digest(['stage', id, browser, clientId, platform, purpose, journey, attemptId, grant]),
      browser: digest(['browser', browser, clientId])
    };
  }

  function checkDeadline(expiresAt, now) {
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= now || expiresAt > now + ATTEMPT_MS) throw error('ATTEMPT_EXPIRED');
  }

  const result = (row, state = row.state) => ({
    state, acquired: false, fence: Number(row.fence),
    ...(state === 'completed' && row.outcome ? { outcome: String(row.outcome) } : {})
  });

  async function reserveAttempt({ binding, expiresAt, tx }) {
    const { scope, browser } = scopes(binding);
    const run = async connection => {
      await model.lockAdmission(connection, 'attempts');
      const now = clock();
      checkDeadline(expiresAt, now);
      const existing = await model.lockOperation(connection, binding.id);
      if (existing) {
        if (existing.kind !== 'attempt' || !same(existing.scope_digest, scope)) throw error('INPUT_CONFLICT');
        if (existing.expires_at <= now || existing.state !== 'waiting') throw error('ATTEMPT_EXPIRED');
        return false;
      }
      const counts = await model.countAttempts(connection, binding.clientId, browser, now);
      if (counts.total >= 5000 || counts.client >= 1000 || counts.browser >= 4) throw error('AUTH_OVERLOADED');
      await connection.execute(`INSERT INTO auth_operations
        (id,scope_digest,browser_scope,client_id,kind,state,expires_at,cleanup_at) VALUES (?,?,?,?,?,'waiting',?,?)`,
      [binding.id, scope, browser, binding.clientId, 'attempt', expiresAt, expiresAt + MARKER_MS]);
      return true;
    };
    return tx ? run(tx) : withTransaction(run);
  }

  async function claimStage({ binding, inputRevision, inputDigest, owner, expiresAt, kind }) {
    const { scope, browser } = scopes(binding);
    if (!['password', 'exchange'].includes(kind) || !Number.isSafeInteger(inputRevision) || inputRevision < 1 ||
        !digestPattern.test(inputDigest) || !refPattern.test(owner)) throw error('INVALID_REQUEST');
    return withTransaction(async tx => {
      await model.lockAdmission(tx, kind);
      const now = clock();
      checkDeadline(expiresAt, now);
      const row = await model.lockOperation(tx, binding.id);
      if (row) {
        if (row.kind !== kind || !same(row.scope_digest, scope) || Number(row.input_revision) !== inputRevision ||
            !same(row.input_digest, inputDigest)) throw error('INPUT_CONFLICT');
        if (row.expires_at <= now) return result(row, 'expired');
        if (row.lease_until > now && active.has(row.state)) return result(row, 'processing');
        if (row.state === 'possibly_dispatched') {
          await tx.execute("UPDATE auth_operations SET state='uncertain' WHERE id=?", [binding.id]);
          return result(row, 'uncertain');
        }
        if (!resumable.has(row.state)) return result(row);
      }
      const counts = await model.countWork(tx, kind, binding.clientId, now);
      if (kind === 'password' ? counts.total >= 2 : counts.total >= 4 || counts.client >= 2) throw error('AUTH_OVERLOADED');
      const deadline = row ? Number(row.expires_at) : expiresAt;
      const lease = Math.min(deadline, now + LEASE_MS);
      const fence = row ? Number(row.fence) + 1 : 1;
      if (row) {
        await tx.execute("UPDATE auth_operations SET owner=?,fence=?,lease_until=?,state='processing' WHERE id=?",
          [owner, fence, lease, binding.id]);
      } else {
        await tx.execute(`INSERT INTO auth_operations
          (id,scope_digest,browser_scope,client_id,kind,input_revision,input_digest,owner,fence,lease_until,state,expires_at,cleanup_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,'processing',?,?)`,
        [binding.id, scope, browser, binding.clientId, kind, inputRevision, inputDigest, owner, fence, lease, deadline, deadline + MARKER_MS]);
      }
      return { state: 'processing', acquired: true, owner, fence };
    });
  }

  function isCurrent(row, scope, owner, fence, now) {
    return row && same(row.scope_digest, scope) && same(row.owner, owner) && Number(row.fence) === fence &&
      row.lease_until > now && row.expires_at > now;
  }

  async function authorizeDispatch({ binding, owner, fence }) {
    const { scope } = scopes(binding);
    return withTransaction(async tx => {
      const row = await model.lockOperation(tx, binding.id);
      if (!isCurrent(row, scope, owner, fence, clock()) || row.state !== 'processing' || row.kind !== 'exchange') return false;
      await tx.execute("UPDATE auth_operations SET state='possibly_dispatched' WHERE id=?", [binding.id]);
      return true;
    });
  }

  async function completeStage({ binding, owner, fence, expectedRevision, outcome = null, terminalState = 'completed', tx }) {
    const { scope } = scopes(binding);
    if (!tx || !['completed', 'failed', 'uncertain'].includes(terminalState) || (outcome !== null && !refPattern.test(outcome))) {
      throw error('INVALID_REQUEST');
    }
    const row = await model.lockOperation(tx, binding.id);
    if (!isCurrent(row, scope, owner, fence, clock()) || !active.has(row.state) ||
        Number(row.input_revision) !== expectedRevision) throw error('ATTEMPT_SUPERSEDED');
    await tx.execute('UPDATE auth_operations SET state=?, outcome=?, lease_until=0 WHERE id=?', [terminalState, outcome, binding.id]);
  }

  async function readBoundStatus({ binding }) {
    const { scope } = scopes(binding);
    return withTransaction(async tx => {
      const row = await model.lockOperation(tx, binding.id);
      const now = clock();
      if (!row || !same(row.scope_digest, scope)) throw error('INVALID_GRANT');
      if (row.expires_at <= now) return result(row, 'expired');
      if (Number(row.polled_at) + 1000 > now) throw error('AUTH_OVERLOADED');
      await tx.execute('UPDATE auth_operations SET polled_at=? WHERE id=?', [now, binding.id]);
      if (row.state === 'possibly_dispatched' && row.lease_until <= now) return result(row, 'uncertain');
      if (active.has(row.state)) return result(row, 'processing');
      return result(row);
    });
  }

  async function cleanup(expireRows = []) {
    return withTransaction(async tx => {
      const admission = await model.lockAdmission(tx, 'cleanup');
      const now = clock();
      if (Number(admission.next_run_at) > now) return 0;
      await tx.execute("UPDATE auth_admission SET next_run_at=? WHERE scope='cleanup'", [now + 60000]);
      let total = 0;
      const queries = ['DELETE FROM auth_operations WHERE cleanup_at<=? ORDER BY cleanup_at LIMIT 100', ...expireRows];
      for (let batch = 0; batch < 10 && queries.length; batch += 1) {
        const sql = queries.shift();
        const [deleted] = await tx.execute(sql, [now]);
        total += deleted.affectedRows;
        if (deleted.affectedRows === 100) queries.push(sql);
      }
      return total;
    });
  }

  return { digest, reserveAttempt, claimStage, authorizeDispatch, completeStage, readBoundStatus, cleanup };
}
module.exports = { createAuthOperationService };
