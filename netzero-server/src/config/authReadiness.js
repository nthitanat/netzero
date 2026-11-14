const LOCAL = {
  users: ['id', 'credential_generation'],
  auth_sessions: ['id', 'user_id', 'client_id', 'credential_generation', 'created_at', 'idle_expires_at', 'absolute_expires_at', 'revoked_at', 'generation_exception_hash'],
  refresh_tokens: ['token_hash', 'jti', 'session_id', 'credential_generation', 'issued_at', 'expires_at', 'consumed_at', 'successor_hash']
};
const HANDOFF = {
  identity_links: ['issuer', 'subject', 'user_id'],
  handoff_attempts: ['id', 'preparation_hash', 'cookie_hash', 'browser_scope', 'client_id', 'purpose', 'state', 'nonce',
    'redirect_uri', 'client_attempt', 'challenge', 'mode', 'return_target', 'status', 'operation_id', 'input_revision', 'expires_at'],
  handoff_grants: ['id', 'client_id', 'attempt_id', 'user_id', 'code_hash', 'code_cipher', 'purpose', 'expires_at', 'used_at',
    'identity_digest', 'credential_generation', 'authenticated_at'],
  auth_operations: ['id', 'scope_digest', 'browser_scope', 'client_id', 'kind', 'input_revision', 'input_digest', 'owner',
    'fence', 'state', 'outcome', 'lease_until', 'expires_at', 'cleanup_at', 'polled_at'],
  auth_admission: ['scope', 'next_run_at']
};
const LOCAL_HANDOFF = { ...HANDOFF, auth_clients: ['client_id', 'secret_hash', 'redirect_uri', 'is_active'] };
const ASEM_SSO = { ...HANDOFF, sso_attempts: ['id', 'state_hash', 'nonce', 'provider_code_digest', 'provider_grant_id', 'verifier_cipher', 'operation_id', 'provider_operation_id', 'input_revision', 'profile', 'status', 'expires_at'],
  asem_provider_health: ['provider', 'failures', 'open_until', 'probe_until', 'probe', 'epoch'] };

function readinessError(code = 'AUTH_SCHEMA_NOT_READY', cause) {
  const error = new Error('Authentication storage is not ready', cause ? { cause } : undefined);
  error.code = code;
  return error;
}

async function verifyAuthReadiness({ database, features = {} }) {
  if ((features.localHandoff || features.asemSso) && !features.localRefresh) throw readinessError('AUTH_CONFIG_INVALID');
  const required = { ...(features.localRefresh ? LOCAL : {}), ...(features.localHandoff ? LOCAL_HANDOFF : {}),
    ...(features.asemSso ? ASEM_SSO : {}) };
  const names = Object.keys(required);
  if (!names.length) return { ready: true, features: [] };
  try {
    const parameters = names.map(() => '?').join(',');
    const [columns] = await database.execute(`SELECT TABLE_NAME AS tableName, COLUMN_NAME AS columnName,
      DATA_TYPE AS dataType, COLUMN_TYPE AS columnType, IS_NULLABLE AS isNullable,
      CHARACTER_MAXIMUM_LENGTH AS maxLength, CHARACTER_SET_NAME AS characterSet, COLLATION_NAME AS collationName
      FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (${parameters})`, names);
    const byColumn = new Map(columns.map(column => [column.tableName + '.' + column.columnName, column]));
    for (const [table, fields] of Object.entries(required)) {
      for (const column of fields) if (!byColumn.has(table + '.' + column)) throw readinessError();
    }
    if (features.localRefresh) {
      const generation = byColumn.get('users.credential_generation');
      if (generation.dataType !== 'int' || !generation.columnType.includes('unsigned') || generation.isNullable !== 'NO') throw readinessError();
      for (const [table, field, size] of [
        ['auth_sessions', 'id', 43], ['auth_sessions', 'client_id', 64],
        ['refresh_tokens', 'token_hash', 64], ['refresh_tokens', 'jti', 43], ['refresh_tokens', 'session_id', 43]
      ]) {
        const column = byColumn.get(table + '.' + field);
        if (Number(column.maxLength) !== size || column.characterSet !== 'ascii' || column.collationName !== 'ascii_bin' ||
          column.isNullable !== 'NO') throw readinessError();
      }
    }
    if (features.localHandoff || features.asemSso) {
      for (const name of ['identity_links.issuer','identity_links.subject','handoff_grants.code_hash','handoff_attempts.preparation_hash']) {
        if (byColumn.get(name).dataType !== 'varbinary') throw readinessError();
      }
    }
    const [tables] = await database.execute(`SELECT TABLE_NAME AS tableName, ENGINE AS engine
      FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (${parameters})`, names);
    if (names.some(name => !tables.some(table => table.tableName === name && table.engine === 'InnoDB'))) throw readinessError();
    if (features.localRefresh || features.localHandoff || features.asemSso) {
      const [indexes] = await database.execute(`SELECT TABLE_NAME AS tableName, INDEX_NAME AS indexName,
        COLUMN_NAME AS columnName, NON_UNIQUE AS nonUnique, SEQ_IN_INDEX AS sequenceNumber
        FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (${parameters})`, names);
      const groups = new Map();
      for (const row of indexes) {
        const key = row.tableName + '.' + row.indexName;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
      }
      const unique = (table, column) => [...groups.values()].some(rows => rows.length === 1 &&
        rows[0].tableName === table && rows[0].columnName === column && Number(rows[0].nonUnique) === 0);
      if (features.localRefresh && (!unique('auth_sessions', 'id') || !unique('refresh_tokens', 'token_hash') || !unique('refresh_tokens', 'jti'))) throw readinessError();
      if (features.localHandoff || features.asemSso) {
        const identityKey = [...groups.values()].some(rows => rows.length === 2 && rows[0].tableName === 'identity_links' &&
          Number(rows[0].nonUnique) === 0 && [...rows].sort((a,b) => a.sequenceNumber - b.sequenceNumber)
            .map(row => row.columnName).join(',') === 'issuer,subject');
        if (!identityKey || !unique('identity_links', 'user_id') || !unique('handoff_grants', 'code_hash') ||
          !unique('handoff_attempts', 'preparation_hash') || !unique('auth_operations', 'id')) throw readinessError();
      }
      const [foreignKeys] = await database.execute(`SELECT TABLE_NAME AS tableName,COLUMN_NAME AS columnName,
        REFERENCED_TABLE_NAME AS targetTable,REFERENCED_COLUMN_NAME AS targetColumn
        FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE()
        AND REFERENCED_TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (${parameters})`, names);
      const references = (table, column, targetTable, targetColumn) => foreignKeys.some(row =>
        row.tableName === table && row.columnName === column && row.targetTable === targetTable && row.targetColumn === targetColumn);
      if (features.localRefresh && (!references('auth_sessions', 'user_id', 'users', 'id') ||
        !references('refresh_tokens', 'session_id', 'auth_sessions', 'id'))) throw readinessError();
      if ((features.localHandoff || features.asemSso) && (!references('identity_links','user_id','users','id') ||
        !references('handoff_grants','attempt_id','handoff_attempts','id') || !references('handoff_grants','user_id','users','id'))) throw readinessError();
      if (features.asemSso && !references('sso_attempts','id','handoff_attempts','id')) throw readinessError();
    }
    return { ready: true, features: Object.keys(features).filter(name => features[name]) };
  } catch (error) {
    if (error.code === 'AUTH_SCHEMA_NOT_READY') throw error;
    throw readinessError('AUTH_SCHEMA_NOT_READY', error);
  }
}
module.exports = { verifyAuthReadiness };
