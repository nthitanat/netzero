// NetZero owns the API CORS contract; Glocal client transport is tested in ASEM.
// Run actual CORS middleware over HTTP without opening a database/provider connection.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const serverRoot = path.join(root, 'netzero-server');
process.env.NODE_ENV = 'production'; // Development bypasses the allowlist.
process.env.DB_PASSWORD = 'fixture';
process.env.JWT_SECRET = 'fixture';
process.env.CORS_ORIGIN = fs.readFileSync(path.join(root, '.env.development.example'), 'utf8').match(/^CORS_ORIGIN=(.*)$/m)[1];
const cors = require(path.join(serverRoot, 'node_modules/cors'));
const { corsOptions } = require(path.join(serverRoot, 'src/middleware'));
const middleware = cors(corsOptions);

function request(server, origin, pathname) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port: server.address().port, method: 'OPTIONS', path: pathname,
      headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' }
    }, res => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function main() {
  const server = http.createServer((req, res) => middleware(req, res, error => {
    res.writeHead(error ? error.statusCode : 404);
    res.end();
  }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    for (const origin of ['http://localhost:3022', 'http://127.0.0.1:3022', 'http://localhost:3002']) {
      for (const pathname of ['/api/v1/auth/login', '/api/v1/glocal/survey-checkins/verify']) {
        const response = await request(server, origin, pathname);
        assert.equal(response.status, 200);
        assert.equal(response.headers['access-control-allow-origin'], origin);
        assert.equal(response.headers['access-control-allow-credentials'], 'true');
        assert.match(response.headers['access-control-allow-headers'], /Authorization/);
        assert.match(response.headers['access-control-allow-methods'], /POST/);
      }
    }
    for (const origin of ['http://localhost:3023', 'https://unlisted.example.com']) {
      const response = await request(server, origin, '/api/v1/auth/login');
      assert.equal(response.status, 403);
      assert.equal(response.headers['access-control-allow-origin'], undefined);
    }
    console.log('NetZero API CORS preflight permits exact ASEM Glocal 3022 origins and rejects unlisted origins.');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
