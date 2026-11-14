const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const webpack = require('../../netzero-client/node_modules/webpack');
const client = path.resolve(__dirname, '../../netzero-client');
const chrome = process.env.AUTH_TEST_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

async function waitFor(check) {
  for (let attempt = 0; attempt < 120; attempt++) {
    try { const result = await check(); if (result) return result; } catch {}
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error('Browser fixture did not become ready');
}
async function connect(target) {
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  const pending = new Map();
  let counter = 0;
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  socket.onmessage = event => {
    const response = JSON.parse(event.data);
    if (pending.has(response.id)) {
      pending.get(response.id)(response);
      pending.delete(response.id);
    }
  };
  return { socket, async evaluate(expression) {
    const id = ++counter;
    const response = await new Promise(resolve => {
      pending.set(id, resolve);
      socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
    });
    if (response.error || response.result.exceptionDetails) throw new Error('Browser fixture expression failed');
    return response.result.result.value;
  } };
}

test('real browser tabs share durable refresh state and do not replay a failed reservation', { timeout: 45000 }, async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'netzero-browser-auth-'));
  const targets = [];
  let browser, server;
  try {
    const entry = path.join(directory, 'entry.js');
    await fs.writeFile(entry, [
      'import { sessionCoordinator, emptySession } from ' + JSON.stringify(path.join(client, 'src/api/sessionCoordinator.js')),
      'import { createSessionStore } from ' + JSON.stringify(path.join(client, 'src/api/sessionStore.js')),
      'import { axiosInstance } from ' + JSON.stringify(path.join(client, 'src/api/client.js')),
      'window.fixture = { session: sessionCoordinator, store: createSessionStore(emptySession()), api: axiosInstance }'
    ].join('\n'));
    await new Promise((resolve, reject) => webpack({ mode: 'development', devtool: false, entry,
      output: { path: directory, filename: 'bundle.js' },
      plugins: [new webpack.DefinePlugin({ 'process.env.REACT_APP_API_BASE_URL': JSON.stringify('') })]
    }, (error, stats) => error || stats.hasErrors() ? reject(error || new Error(stats.toString({ errors: true, all: false }))) : resolve()));
    const bundle = await fs.readFile(path.join(directory, 'bundle.js'));
    let refreshCalls = 0, reservationCalls = 0;
    const user = { id: 7, role: 'user' };
    const pair = label => ({ accessToken: label + '-access', refreshToken: label + '-refresh', sessionId: 'a'.repeat(43),
      accessTokenExpiresAt: Math.floor(Date.now() / 1000) + 100, refreshTokenExpiresAt: Math.floor(Date.now() / 1000) + 500,
      tokenType: 'Bearer', user });
    server = http.createServer((req, res) => {
      if (req.url === '/bundle.js') { res.setHeader('Content-Type', 'application/javascript'); res.end(bundle); return; }
      if (req.url === '/api/v1/auth/refresh') {
        refreshCalls++;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ data: pair('renewed') }));
        return;
      }
      if (req.url === '/reserve') {
        reservationCalls++;
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ code: 'REAUTHENTICATION_REQUIRED' }));
        return;
      }
      res.setHeader('Content-Type', 'text/html');
      res.end('<script src="/bundle.js"></script>');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    const profile = path.join(directory, 'profile');
    browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', '--no-first-run',
      '--no-default-browser-check', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });
    browser.on('error', () => {});
    const port = await waitFor(async () => (await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]);
    for (let index = 0; index < 2; index++) {
      const response = await fetch('http://127.0.0.1:' + port + '/json/new?' + encodeURIComponent(origin), { method: 'PUT' });
      const page = await connect(await response.json());
      targets.push(page);
      await waitFor(() => page.evaluate('Boolean(window.fixture)'));
    }
    const [first, second] = targets;
    assert.equal(await first.evaluate('Boolean(navigator.locks && indexedDB)'), true);
    await first.evaluate('(async()=>{const session=fixture.session; await session.installSession({ pair:' +
      JSON.stringify(pair('initial')) + ',user:{id:7,role:"user"}, ...(await session.beginSignIn()) });return true})()');
    for (const page of targets) await page.evaluate('(async()=>{window.snapshot=await fixture.session.current(); return true})()');
    const tokens = await Promise.all(targets.map(page => page.evaluate(
      'fixture.session.renewSession({expected:window.snapshot,force:true}).then(result=>result.pair.refreshToken)')));
    assert.deepEqual(tokens, ['renewed-refresh', 'renewed-refresh']);
    assert.equal(refreshCalls, 1);
    await second.evaluate('fixture.api.post("/reserve",{}).then(()=>false,error=>error.response.status===401)');
    assert.equal(reservationCalls, 1);
    assert.equal(refreshCalls, 1);
    await first.evaluate('fixture.store.update(state=>({...state,dispatch:"abandoned"})).then(()=>true)');
    const rejected = await second.evaluate('fixture.session.renewSession({force:true}).then(()=>false,error=>error.code==="REAUTHENTICATION_REQUIRED")');
    assert.equal(rejected, true);
    assert.equal(refreshCalls, 1);
  } finally {
    targets.forEach(target => target.socket.close());
    if (browser?.pid) {
      const exit = new Promise(resolve => browser.once('exit', resolve));
      browser.kill();
      await Promise.race([exit, new Promise(resolve => setTimeout(resolve, 1500))]);
    }
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }
});
