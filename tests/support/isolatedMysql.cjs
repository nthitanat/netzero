const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { generateKeyPairSync } = require('node:crypto');
const { once } = require('node:events');
const { mkdir, readdir, readFile, rm, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const mysql = require('../../netzero-server/node_modules/mysql2/promise');

const root = path.join(__dirname, '../..');
const fromMain = (relative) => require('../../netzero-server/' + relative);

async function startDatabase(t, scratch) {
  const mysqld = process.env.NETZERO_TEST_MYSQLD;
  const datadir = path.join(scratch, 'data');
  const socketPath = path.join(scratch, 'mysql.sock');
  const args = ['--no-defaults', '--datadir=' + datadir];
  await mkdir(datadir);
  const setup = spawnSync(mysqld, [...args, '--initialize-insecure'], {
    encoding: 'utf8',
    timeout: 30000
  });
  assert.equal(setup.status, 0, 'Failed to initialize the isolated MySQL fixture');
  const server = spawn(
    mysqld,
    [
      ...args,
      '--skip-networking',
      '--mysqlx=OFF',
      '--socket=' + socketPath,
      '--pid-file=' + path.join(scratch, 'mysqld.pid')
    ],
    { stdio: 'ignore' }
  );
  const exited = once(server, 'exit');
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) server.kill('SIGTERM');
    await exited;
    await rm(scratch, { recursive: true, force: true });
  });

  let control;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      control = await mysql.createConnection({ user: 'root', socketPath, connectTimeout: 500 });
      break;
    } catch {
      await delay(100);
    }
  }
  assert.ok(control, 'The isolated MySQL fixture did not open its socket');
  const [[settings]] = await control.query(
    'SELECT @@datadir AS datadir, @@skip_networking AS localOnly, VERSION() AS version'
  );
  assert.ok(settings.datadir.endsWith(path.relative('/tmp', datadir) + '/'));
  assert.equal(settings.localOnly, 1);
  t.diagnostic('Fixture MySQL ' + settings.version);
  await control.query('CREATE DATABASE netzero_fixture');
  await control.end();
  return mysql.createPool({
    user: 'root',
    socketPath,
    database: 'netzero_fixture',
    connectionLimit: 10,
    queueLimit: 30,
    timezone: 'Z',
    // Seed files hold several statements; application models still use prepared statements.
    multipleStatements: true
  });
}

async function applyCanonicalSchema(pool) {
  const schema = path.join(root, 'netzero-server/sql/seed/create');
  for (const name of (await readdir(schema)).filter((name) => name.endsWith('.sql')).sort()) {
    await pool.query(await readFile(path.join(schema, name), 'utf8'));
  }
}

function bindFixturePool(pool) {
  const { createTransactionRunner, createReadRunner } = fromMain('src/config/withTransaction');
  const database = fromMain('src/config/database');
  database.pool = pool;
  database.withTransaction = createTransactionRunner(pool);
  database.withDatabaseRead = createReadRunner(pool);
}

async function createHttpFixture(t, scratch, { actors, mounts }) {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 3072 });
  const issuer = 'urn:netzero:pipeline-test';
  const verifyFile = path.join(scratch, 'access-verify.json');
  const encoded = publicKey.export({ type: 'spki', format: 'pem' });
  await writeFile(verifyFile, JSON.stringify([{ kid: 'fixture', pem: encoded }]), { mode: 0o600 });
  process.env.JWT_ISSUER = issuer;
  process.env.JWT_ACCESS_VERIFY_KEYS_FILE = verifyFile;
  process.env.LOCAL_REFRESH_ENABLED = 'false';
  process.env.ASEM_SSO_ENABLED = 'false';
  process.env.GLOCAL_LOCAL_AUTH_ENABLED = 'false';
  const { createJwtProfile, issueAccessToken } = fromMain('src/security/jwtProfile');
  const profile = createJwtProfile({
    issuer,
    audience: 'netzero-api',
    tokenUse: 'access',
    verificationKeys: { fixture: publicKey },
    signingKey: { kid: 'fixture', key: privateKey }
  });
  const tokens = Object.fromEntries(
    Object.entries(actors).map(([key, { userId, role }], index) => [
      key,
      issueAccessToken({
        actor: { userId, email: key + '@example.test', role },
        session: {
          id: Buffer.alloc(32, index + 1).toString('base64url'),
          clientId: 'netzero-public',
          credentialGeneration: 0
        },
        profile
      })
    ])
  );
  const app = fromMain('node_modules/express')();
  const lifecycle = fromMain('src/middleware/requestLifecycle');
  const { errorHandler } = fromMain('src/middleware/errorHandler');
  app.use(lifecycle.createRequestLifecycle({ log: () => {} }));
  app.use(fromMain('node_modules/express').json());
  for (const [mount, router] of mounts) {
    app.use('/api/v1/' + mount, fromMain('src/routes/' + router + 'Routes'));
  }
  app.use(errorHandler);
  const http = app.listen(0, '127.0.0.1');
  await once(http, 'listening');
  t.after(async () => {
    await new Promise((resolve) => http.close(resolve));
  });
  return function request(
    route,
    { method = 'GET', actor, body, rawBody, headers = {}, signal } = {}
  ) {
    if (actor && !tokens[actor]) throw new Error('Unknown fixture actor: ' + actor);
    return fetch('http://127.0.0.1:' + http.address().port + '/api/v1/' + route, {
      method,
      headers: {
        ...headers,
        ...(actor && { Authorization: 'Bearer ' + tokens[actor] }),
        ...(body && { 'Content-Type': 'application/json' })
      },
      ...(body && { body: JSON.stringify(body) }),
      ...(rawBody && { body: rawBody, duplex: 'half' }),
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(10000)])
        : AbortSignal.timeout(10000)
    });
  };
}

module.exports = { startDatabase, applyCanonicalSchema, bindFixturePool, createHttpFixture };
