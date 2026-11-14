# Disposable authentication checks

Use a fresh loopback MySQL fixture for the SQL suites. The fixture guards the container name, image and port. Each test creates and removes its own randomly named database.

From the NetZero checkout with Docker running and the local dependencies installed:

```bash
umask 077
fixture_dir=$(mktemp -d "${TMPDIR:-/tmp}/netzero-auth.XXXXXXXX")
node - "$fixture_dir/mysql-test-password" <<'NODE'
const { writeFileSync } = require('node:fs');
const { randomBytes } = require('node:crypto');
writeFileSync(process.argv[2], randomBytes(36).toString('base64url'), { flag: 'wx', mode: 0o600 });
NODE
fixture_container=$(docker run -d --name federation-mysql-test-20261110 \
  --publish 127.0.0.1::3306 \
  --env MYSQL_ROOT_HOST=% --env MYSQL_ROOT_PASSWORD_FILE=/run/secrets/test-password \
  --mount "type=bind,source=$fixture_dir/mysql-test-password,target=/run/secrets/test-password,readonly" \
  mysql:8.4.5)
fixture_port=$(docker port "$fixture_container" 3306/tcp)
node - "$fixture_dir" "$fixture_container" "${fixture_port##*:}" <<'NODE'
const { writeFileSync } = require('node:fs');
const { join } = require('node:path');
const [dir, container, port] = process.argv.slice(2);
writeFileSync(join(dir, 'mysql-test-config.json'), JSON.stringify({
  host: '127.0.0.1', port: Number(port), database: 'federation_test', user: 'root',
  container, passwordFile: join(dir, 'mysql-test-password')
}), { flag: 'wx', mode: 0o600 });
NODE
export FEDERATION_MYSQL_TEST_CONFIG="$fixture_dir/mysql-test-config.json"
```

After the fixture accepts connections, run:

```bash
NODE_ENV=test node --test tests/auth/{session-mysql,http-mysql,stage-mysql,jit-mysql,local-handoff-mysql,hosted-password-worker}.test.cjs
```

Use the same `FEDERATION_MYSQL_TEST_CONFIG` for the ASEM and Glocal suites. To run the shared HTTPS fixture, also supply the ASEM and NetZero checkout paths from Glocal's test guide. Remove the dedicated fixture container and its temporary files after verification.
