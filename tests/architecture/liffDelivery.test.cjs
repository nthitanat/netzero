// LIFF delivery (design 6.12 S17, 7.4): the client's nginx serves /liff/ with a strict content
// security policy, a query-free access log and the security headers, and the build has no
// inline scripts.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '../..');
const read = (relativePath) => readFileSync(path.join(root, relativePath), 'utf8');
const nginx = read('netzero-client/nginx.conf');
const withoutComments = (text) => text.replace(/#[^\n]*/g, '');

// The text between a block's opening brace and its matching closing brace.
function block(text, opening) {
  const start = text.indexOf(opening);
  assert.notEqual(start, -1, `missing ${opening}`);
  let depth = 0;
  for (let index = text.indexOf('{', start); index < text.length; index += 1) {
    if (text[index] === '{') depth += 1;
    if (text[index] === '}' && --depth === 0) return text.slice(text.indexOf('{', start) + 1, index);
  }
  throw new Error(`unclosed ${opening}`);
}

const conf = withoutComments(nginx);
const liffBlock = () => block(conf, 'location ^~ /liff/');

function policy(text = liffBlock()) {
  const match = text.match(/add_header\s+Content-Security-Policy\s+"([^"]+)"\s+always\s*;/);
  assert.ok(match, 'the /liff/ block sets Content-Security-Policy with always');
  return Object.fromEntries(match[1].split(';').map((part) => part.trim()).filter(Boolean)
    .map((part) => { const [name, ...sources] = part.split(/\s+/); return [name, sources]; }));
}

test('the query-free log format is declared outside server and never logs the query', () => {
  const beforeServer = conf.slice(0, conf.indexOf('server {'));
  const match = beforeServer.match(/log_format\s+liff_noquery\s+([^;]+);/);
  assert.ok(match, 'log_format liff_noquery is declared before the server block');
  assert.match(match[1], /\$request_method/);
  assert.match(match[1], /\$uri\b/);
  for (const variable of [/\$args\b/, /\$arg_/, /\$request_uri\b/, /\$query_string\b/, /\$request\b(?!_)/, /\$http_referer\b/]) {
    assert.doesNotMatch(match[1], variable);
  }
});

test('the /liff/ block logs with the query-free format', () => {
  assert.match(liffBlock(), /access_log\s+\/var\/log\/nginx\/access\.log\s+liff_noquery\s*;/);
});

test('the /liff/ block repeats the security headers', () => {
  for (const header of ['X-Frame-Options', 'X-Content-Type-Options', 'X-XSS-Protection']) {
    assert.match(liffBlock(), new RegExp(`add_header\\s+${header}\\s+"[^"]+"\\s+always\\s*;`), header);
  }
});

test('the /liff/ block serves the build and falls back inside /liff/ so the policy stays', () => {
  // The page at /liff/ asks for ./static/... (homepage "."), so /liff/ maps to the build root.
  assert.match(liffBlock(), /alias\s+\/usr\/share\/nginx\/html\/\s*;/);
  // A fallback outside /liff/ would be answered by `location /` without these headers.
  assert.match(liffBlock(), /try_files\s+\$uri\s+\/liff\/index\.html\s*;/);
  assert.doesNotMatch(liffBlock(), /\blocation\b/, 'no nested location: its add_header would drop the policy');
});

test('the policy is strict', () => {
  const csp = policy();
  assert.deepEqual(csp['default-src'], ["'none'"]);
  assert.deepEqual(csp['script-src'], ["'self'"]);
  for (const source of csp['script-src']) {
    assert.ok(!["'unsafe-inline'", "'unsafe-eval'", '*', 'data:', 'blob:', 'http:', 'https:'].includes(source), source);
  }
  assert.deepEqual(csp['frame-ancestors'], ["'none'"]);
  assert.deepEqual(csp['base-uri'], ["'none'"]);
  assert.deepEqual(csp['object-src'], ["'none'"]);
  assert.deepEqual(csp['form-action'], ["'self'"]);
  assert.deepEqual(csp['style-src'], ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com']);
  assert.deepEqual(csp['font-src'], ['https://fonts.gstatic.com']);
  for (const source of ["'self'", '${LIFF_API_ORIGIN}', 'https://api.line.me', 'https://access.line.me', 'https://liffsdk.line-scdn.net']) {
    assert.ok(csp['connect-src'].includes(source), `connect-src ${source}`);
  }
  for (const source of ["'self'", 'data:', '${LIFF_API_ORIGIN}', 'https://profile.line-scdn.net']) {
    assert.ok(csp['img-src'].includes(source), `img-src ${source}`);
  }
  for (const sources of Object.values(csp)) {
    assert.ok(!sources.includes('*') && !sources.includes('http:') && !sources.includes('https:'), 'no wildcard sources');
  }
});

test('the Dockerfile builds without the inline runtime and writes the API origin with envsubst', () => {
  const dockerfile = read('netzero-client/Dockerfile');
  const build = dockerfile.slice(dockerfile.indexOf('AS build'), dockerfile.indexOf('FROM nginx'));
  assert.match(build, /ENV INLINE_RUNTIME_CHUNK=false/);
  assert.match(build, /ARG REACT_APP_LINE_LIFF_ID\b/);
  assert.match(build, /ENV REACT_APP_LINE_LIFF_ID=\$REACT_APP_LINE_LIFF_ID/);
  const serve = dockerfile.slice(dockerfile.indexOf('FROM nginx'));
  assert.match(serve, /ARG REACT_APP_API_BASE_URL/);
  // Only the named variable is replaced, so nginx's own $variables stay.
  assert.match(serve, /envsubst\s+'\$\{LIFF_API_ORIGIN\}'/);
  assert.doesNotMatch(serve, /COPY nginx\.conf \/etc\/nginx\/conf\.d\/default\.conf/);
});

test('CI builds without the inline runtime and checks the built page', () => {
  const ci = read('scripts/jenkins-ci.sh');
  const buildLine = ci.slice(ci.lastIndexOf('CI=false'), ci.indexOf('npm run build --prefix netzero-client'));
  assert.match(buildLine, /INLINE_RUNTIME_CHUNK=false/);
  assert.match(ci.slice(ci.indexOf('npm run build --prefix netzero-client')),
    /node tests\/architecture\/checkNoInlineScripts\.cjs netzero-client\/build\/index\.html/);
});

test('the LIFF id reaches the client builds', () => {
  assert.match(read('docker-compose.dev.yml'), /REACT_APP_LINE_LIFF_ID: \$\{LINE_LIFF_ID:-\}/);
  assert.match(read('scripts/deploy-targets.sh'), /REACT_APP_LINE_LIFF_ID/);
});

test('checkNoInlineScripts refuses any script without src', (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'netzero-inline-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const check = (html) => {
    const file = path.join(directory, 'index.html');
    writeFileSync(file, html);
    return spawnSync(process.execPath, [path.join(__dirname, 'checkNoInlineScripts.cjs'), file], { encoding: 'utf8' });
  };
  const ok = '<html><head><script defer="defer" src="./static/js/main.1.js"></script></head>' +
    '<body><noscript>You need JavaScript.</noscript></body></html>';
  assert.equal(check(ok).status, 0, check(ok).stderr);
  for (const bad of ['<script>!function(){}()</script>', '<SCRIPT type="module">x()</SCRIPT>',
    '<script type="application/json">{}</script>', '<script src="">x()</script>', '<script data-src="a.js"></script>']) {
    const result = check(`<html><head>${bad}<script src="a.js"></script></head></html>`);
    assert.equal(result.status, 1, bad);
    assert.match(result.stderr, /inline script/);
  }
  assert.equal(spawnSync(process.execPath, [path.join(__dirname, 'checkNoInlineScripts.cjs')]).status, 2);
});

// The production frontend is a native build served by the host nginx (deploy-on-host.sh), so the
// same policy ships as reviewed host candidates, installed by the operator in Task 25.
const hostHttp = withoutComments(read('deploy/nginx/netzero-liff-http.conf'));
const hostLocation = withoutComments(read('deploy/nginx/netzero-liff-location.conf'));
const hostBlock = () => block(hostLocation, 'location ^~ /netzero/liff/');
const productionOrigin = () => {
  const line = read('.env.production.example').match(/^REACT_APP_API_BASE_URL=(.+)$/m);
  return new URL(line[1]).origin;
};

test('the host candidate has the container policy, with the production API origin', () => {
  const container = policy();
  const host = policy(hostBlock());
  const expected = Object.fromEntries(Object.entries(container).map(([name, sources]) =>
    [name, sources.map((source) => (source === '${LIFF_API_ORIGIN}' ? productionOrigin() : source))]));
  assert.equal(productionOrigin(), 'https://engagement.chula.ac.th');
  assert.deepEqual(host, expected);
});

test('the host candidate repeats the security headers and logs without the query', () => {
  for (const header of ['X-Frame-Options', 'X-Content-Type-Options', 'X-XSS-Protection']) {
    assert.match(hostBlock(), new RegExp(`add_header\\s+${header}\\s+"[^"]+"\\s+always\\s*;`), header);
  }
  assert.match(hostBlock(), /access_log\s+\S+\s+netzero_liff_noquery\s*;/);
  const format = hostHttp.match(/log_format\s+netzero_liff_noquery\s+([^;]+);/);
  assert.ok(format, 'log_format netzero_liff_noquery is declared for the http context');
  assert.match(format[1], /\$uri\b/);
  for (const variable of [/\$args\b/, /\$arg_/, /\$request_uri\b/, /\$query_string\b/, /\$request\b(?!_)/, /\$http_referer\b/]) {
    assert.doesNotMatch(format[1], variable);
  }
  assert.doesNotMatch(hostLocation, /log_format|\bmap\b/, 'http-context directives stay in the http candidate');
});

test('the host candidate serves the published build and caches only /netzero/liff/static/', () => {
  const script = read('scripts/deploy-on-host.sh');
  const webRoot = script.match(/WEB_ROOT="\$\{WEB_ROOT:-([^}]+)\}"/)[1];
  assert.match(hostBlock(), new RegExp(`alias\\s+${webRoot.replace(/\./g, '\\.')}/netzero/\\s*;`));
  assert.match(hostBlock(), /try_files\s+\$uri\s+\/netzero\/liff\/index\.html\s*;/);
  assert.match(hostBlock(), /expires\s+\$netzero_liff_expires\s*;/);
  assert.doesNotMatch(hostBlock(), /\blocation\b/, 'no nested location: its add_header would drop the policy');
  const map = block(hostHttp, 'map $uri $netzero_liff_expires');
  assert.match(map, /~\^\/netzero\/liff\/static\/\s+1y\s*;/);
  // Without no-cache, LINE's browser keeps showing the page saved before a release.
  assert.match(map, /default\s+-1\s*;/);
});

test('production builds without the inline runtime and checks the page before publishing', () => {
  const targets = read('scripts/deploy-targets.sh');
  const exportSettings = targets.slice(targets.indexOf('export_client_settings()'), targets.indexOf('check_client_env_files()'));
  assert.match(exportSettings, /export INLINE_RUNTIME_CHUNK=false/);
  const host = read('scripts/deploy-on-host.sh');
  const check = host.indexOf('checkNoInlineScripts.cjs');
  assert.ok(check > host.indexOf('remote_sudo cp -R -- "$build_dir/$target" "$stage_dir/$target"'));
  assert.ok(check < host.indexOf('remote_sudo mv -- "$stage_dir/$target" "$WEB_ROOT/$target"'));
});
