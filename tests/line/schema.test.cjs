const assert = require('node:assert/strict');
const { mkdtemp, readdir, readFile } = require('node:fs/promises');
const path = require('node:path');
const test = require('node:test');
const { startDatabase, applyCanonicalSchema } = require('../support/isolatedMysql.cjs');

const root = path.join(__dirname, '../..');
const server = path.join(root, 'netzero-server');
const mysqld = process.env.NETZERO_TEST_MYSQLD;
const LINE_TABLES = [
  'line_account_links',
  'line_link_changes',
  'line_order_tickets',
  'line_webhook_events',
  'line_bot_messages',
  'assistant_conversations'
];
const LINE_FILE = /^(4[5-9]|50)-/;

const CONTACT_UPGRADE = 'sql/upgrades/2026-12-27-line-buyer-contact.sql';

const sqlFile = (relative) => readFile(path.join(server, relative), 'utf8');

// Everything about the named tables that a SQL file can change, for an exact comparison.
async function describeTables(pool, schema, tables) {
  const marks = tables.map(() => '?').join(', ');
  const args = [schema, ...tables];
  const query = async (sql) => (await pool.query(sql, args))[0].map((row) => ({ ...row }));
  return {
    tables: await query(
      `SELECT TABLE_NAME, ENGINE, TABLE_COLLATION FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME IN (${marks}) ORDER BY TABLE_NAME`
    ),
    columns: await query(
      `SELECT TABLE_NAME, COLUMN_NAME, ORDINAL_POSITION, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT,
              EXTRA, CHARACTER_SET_NAME, COLLATION_NAME
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME IN (${marks}) ORDER BY TABLE_NAME, ORDINAL_POSITION`
    ),
    indexes: await query(
      `SELECT TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX, COLUMN_NAME, NON_UNIQUE
       FROM information_schema.STATISTICS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME IN (${marks})
       ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`
    ),
    foreignKeys: await query(
      `SELECT k.TABLE_NAME, k.CONSTRAINT_NAME, k.ORDINAL_POSITION, k.COLUMN_NAME,
              k.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME, r.UPDATE_RULE, r.DELETE_RULE
       FROM information_schema.KEY_COLUMN_USAGE k
       JOIN information_schema.REFERENTIAL_CONSTRAINTS r
         ON r.CONSTRAINT_SCHEMA = k.TABLE_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
            AND r.TABLE_NAME = k.TABLE_NAME
       WHERE k.TABLE_SCHEMA = ? AND k.TABLE_NAME IN (${marks}) AND k.REFERENCED_TABLE_NAME IS NOT NULL
       ORDER BY k.TABLE_NAME, k.CONSTRAINT_NAME, k.ORDINAL_POSITION`
    )
  };
}

test(
  'LINE assistant tables: canonical schema and upgrade',
  {
    skip: !mysqld && 'Set NETZERO_TEST_MYSQLD to a local MySQL server binary',
    timeout: 120000
  },
  async (t) => {
    const scratch = await mkdtemp('/tmp/netzero-line-schema-');
    const pool = await startDatabase(t, scratch);
    t.after(() => pool.end());
    await applyCanonicalSchema(pool);

    const columns = async (schema, table) =>
      (
        await pool.query(
          `SELECT COLUMN_NAME AS name, COLUMN_TYPE AS type, IS_NULLABLE AS nullable, EXTRA AS extra,
                  CHARACTER_SET_NAME AS charset, COLLATION_NAME AS collation, COLUMN_KEY AS columnKey
           FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
           ORDER BY ORDINAL_POSITION`,
          [schema, table]
        )
      )[0].map((row) => ({ ...row }));
    const indexes = async (schema, table) => {
      const [rows] = await pool.query(
        `SELECT INDEX_NAME AS name, NON_UNIQUE AS nonUnique, COLUMN_NAME AS col
         FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
         ORDER BY INDEX_NAME, SEQ_IN_INDEX`,
        [schema, table]
      );
      const byName = {};
      for (const row of rows) {
        byName[row.name] ??= { unique: !row.nonUnique, columns: [] };
        byName[row.name].columns.push(row.col);
      }
      return Object.values(byName).map((index) => `${index.unique ? 'unique ' : ''}${index.columns.join(',')}`).sort();
    };
    const shape = async (table) =>
      (await columns('netzero_fixture', table)).map(
        ({ name, type, nullable, charset, collation }) =>
          `${name} ${type} ${nullable === 'YES' ? 'null' : 'not null'}${charset === 'ascii' ? ` ${charset}/${collation}` : ''}`
      );

    await t.test('canonical seed creates the LINE tables', async () => {
      const [rows] = await pool.query('SHOW TABLES');
      const names = rows.map((row) => Object.values(row)[0]);
      for (const table of LINE_TABLES) assert.ok(names.includes(table), table);

      const ascii = 'ascii/ascii_bin';
      assert.deepEqual(await shape('line_account_links'), [
        `line_user_id varchar(64) not null ${ascii}`,
        'user_id int not null',
        'is_line_only tinyint(1) not null',
        'credential_generation int unsigned not null',
        'linked_at bigint unsigned not null',
        'display_name varchar(100) null',
        `contact_line_id varchar(32) null ${ascii}`
      ]);
      assert.deepEqual(await shape('line_link_changes'), [
        `id char(64) not null ${ascii}`,
        `line_user_id varchar(64) not null ${ascii}`,
        'from_user_id int null',
        'to_user_id int not null',
        'moved_reservation_ids json not null',
        'created_at bigint unsigned not null',
        'expires_at bigint unsigned not null',
        'undone_at bigint unsigned null',
        'copied_contact_fields json null'
      ]);
      assert.deepEqual(await shape('line_order_tickets'), [
        `id char(64) not null ${ascii}`,
        `line_user_id varchar(64) not null ${ascii}`,
        'product_id int not null',
        'quantity int unsigned not null',
        'expires_at bigint unsigned not null',
        'used_at bigint unsigned null'
      ]);
      assert.deepEqual(await shape('line_webhook_events'), [
        `event_id varchar(64) not null ${ascii}`,
        'received_at bigint unsigned not null'
      ]);
      assert.deepEqual(await shape('line_bot_messages'), [
        `message_id varchar(32) not null ${ascii}`,
        `conversation_key varchar(160) not null ${ascii}`,
        'sent_at bigint unsigned not null'
      ]);
      assert.deepEqual(await shape('assistant_conversations'), [
        'id bigint unsigned not null',
        `conversation_key varchar(160) not null ${ascii}`,
        "role enum('user','assistant') not null",
        'content varchar(2000) not null',
        'created_at bigint unsigned not null'
      ]);
      const [[auto]] = await pool.query(
        "SELECT EXTRA AS extra FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = 'netzero_fixture' AND TABLE_NAME = 'assistant_conversations' AND COLUMN_NAME = 'id'"
      );
      assert.match(auto.extra, /auto_increment/);

      assert.deepEqual(await indexes('netzero_fixture', 'line_account_links'), ['unique line_user_id', 'unique user_id']);
      // MySQL adds an index for each foreign key column that has none.
      assert.deepEqual(await indexes('netzero_fixture', 'line_link_changes'), [
        'expires_at',
        'from_user_id',
        'line_user_id,created_at',
        'to_user_id',
        'unique id'
      ]);
      assert.deepEqual(await indexes('netzero_fixture', 'line_order_tickets'), [
        'expires_at',
        'product_id',
        'unique id'
      ]);
      assert.deepEqual(await indexes('netzero_fixture', 'line_webhook_events'), ['received_at', 'unique event_id']);
      assert.deepEqual(await indexes('netzero_fixture', 'line_bot_messages'), ['sent_at', 'unique message_id']);
      assert.deepEqual(await indexes('netzero_fixture', 'assistant_conversations'), [
        'conversation_key,created_at',
        'created_at',
        'unique id'
      ]);

      const [foreignKeys] = await pool.query(
        `SELECT k.TABLE_NAME AS tableName, k.COLUMN_NAME AS col, k.REFERENCED_TABLE_NAME AS parent,
                k.REFERENCED_COLUMN_NAME AS parentColumn, r.DELETE_RULE AS onDelete
         FROM information_schema.KEY_COLUMN_USAGE k
         JOIN information_schema.REFERENTIAL_CONSTRAINTS r
           ON r.CONSTRAINT_SCHEMA = k.TABLE_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
              AND r.TABLE_NAME = k.TABLE_NAME
         WHERE k.TABLE_SCHEMA = 'netzero_fixture' AND k.TABLE_NAME IN (${LINE_TABLES.map(() => '?').join(', ')})
           AND k.REFERENCED_TABLE_NAME IS NOT NULL
         ORDER BY k.TABLE_NAME, k.COLUMN_NAME`,
        LINE_TABLES
      );
      assert.deepEqual(
        foreignKeys.map((fk) => `${fk.tableName}.${fk.col} -> ${fk.parent}.${fk.parentColumn} ${fk.onDelete}`),
        [
          'line_account_links.user_id -> users.id CASCADE',
          'line_link_changes.from_user_id -> users.id NO ACTION',
          'line_link_changes.to_user_id -> users.id NO ACTION',
          'line_order_tickets.product_id -> products.id CASCADE'
        ]
      );
      for (const table of LINE_TABLES) {
        const [[row]] = await pool.query(
          "SELECT ENGINE AS engine, TABLE_COLLATION AS collation FROM information_schema.TABLES WHERE TABLE_SCHEMA = 'netzero_fixture' AND TABLE_NAME = ?",
          [table]
        );
        assert.equal(row.engine, 'InnoDB', table);
        assert.match(row.collation, /^utf8mb4_/, table);
      }
    });

    await t.test('constraints refuse bad rows', async () => {
      await pool.query(
        'INSERT INTO users (id, email, password, firstName, lastName, role, isActive) VALUES ' +
          "(1, 'a@example.test', 'x', 'A', 'A', 'user', 1), (2, 'b@example.test', 'x', 'B', 'B', 'user', 1)"
      );
      await pool.query(
        "INSERT INTO products (id, user_id, title, price, category, type) VALUES (1, 1, 'Product', 10, 'food-beverage', 'market')"
      );
      const execute = (sql, args = []) => pool.execute(sql, args);
      await execute(
        "INSERT INTO line_account_links (line_user_id, user_id, is_line_only, credential_generation, linked_at) VALUES ('U1', 1, 1, 0, 1)"
      );
      await assert.rejects(
        execute(
          "INSERT INTO line_account_links (line_user_id, user_id, is_line_only, credential_generation, linked_at) VALUES ('U2', 1, 1, 0, 1)"
        ),
        { code: 'ER_DUP_ENTRY' }
      );
      // The LINE id is case-sensitive.
      await execute(
        "INSERT INTO line_account_links (line_user_id, user_id, is_line_only, credential_generation, linked_at) VALUES ('u1', 2, 1, 0, 1)"
      );
      await execute(
        "INSERT INTO line_order_tickets (id, line_user_id, product_id, quantity, expires_at) VALUES (REPEAT('a', 64), 'U1', 1, 2, 10)"
      );
      await assert.rejects(
        execute(
          "INSERT INTO line_order_tickets (id, line_user_id, product_id, quantity, expires_at) VALUES (REPEAT('b', 64), 'U1', 999, 2, 10)"
        ),
        { code: 'ER_NO_REFERENCED_ROW_2' }
      );
      await execute('DELETE FROM users WHERE id = 2');
      const [[left]] = await pool.query("SELECT COUNT(*) AS n FROM line_account_links WHERE line_user_id = 'u1'");
      assert.equal(left.n, 0, 'deleting a user deletes the LINE link');
      await execute('DELETE FROM products WHERE id = 1');
      const [[tickets]] = await pool.query('SELECT COUNT(*) AS n FROM line_order_tickets');
      assert.equal(tickets.n, 0, 'deleting a product deletes its tickets');
    });

    await t.test('upgrade adds the same tables to a 2026-12-17 schema', async () => {
      const connection = await pool.getConnection();
      t.after(() => connection.release());
      await connection.query('CREATE DATABASE upgraded');
      await connection.query('USE upgraded');
      const names = (await readdir(path.join(server, 'sql/seed/create'))).filter((name) => name.endsWith('.sql')).sort();
      const before = names.filter((name) => !LINE_FILE.test(name));
      assert.equal(before.length, names.length - 6, 'files 45 to 50 are the LINE tables');
      for (const name of before) {
        let create = await sqlFile('sql/seed/create/' + name);
        // The 2026-12-17 schema: handoff_attempts.return_target before 'liff-link' existed.
        if (name === '24-handoff_attempts.sql') {
          assert.match(create, /,'liff-link'\)/);
          create = create.replace(",'liff-link')", ')');
        }
        await connection.query(create);
      }
      const [[oldTarget]] = await connection.query(
        "SELECT COLUMN_TYPE AS type FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = 'upgraded' AND TABLE_NAME = 'handoff_attempts' AND COLUMN_NAME = 'return_target'"
      );
      assert.equal(oldTarget.type, "enum('home','netzero-market')");
      const parents = async () =>
        (
          await Promise.all(
            ['users', 'products'].map(async (table) => (await connection.query(`SHOW CREATE TABLE ${table}`))[0][0]['Create Table'])
          )
        ).join('\n');
      const parentsBefore = await parents();
      const upgrade = await sqlFile('sql/upgrades/2026-12-18-line-assistant.sql');
      await connection.query(upgrade);
      assert.equal(await parents(), parentsBefore, 'the upgrade changes no table the LINE tables refer to');
      // A link made before the 2026-12-27 columns existed.
      await connection.query(
        "INSERT INTO users (id, email, password, firstName, lastName) VALUES (1, 'a@example.test', 'x', 'A', 'A')"
      );
      await connection.query("INSERT INTO line_account_links VALUES ('U1', 1, 1, 0, 5)");
      await connection.query("INSERT INTO line_link_changes VALUES (REPEAT('a', 64), 'U1', NULL, 1, '[]', 5, 6, NULL)");
      await connection.query(await sqlFile(CONTACT_UPGRADE));
      const [[link]] = await connection.query('SELECT * FROM line_account_links');
      assert.deepEqual({ ...link }, {
        line_user_id: 'U1',
        user_id: 1,
        is_line_only: 1,
        credential_generation: 0,
        linked_at: 5,
        display_name: null,
        contact_line_id: null
      });
      const [[change]] = await connection.query('SELECT copied_contact_fields FROM line_link_changes');
      assert.equal(change.copied_contact_fields, null, 'an earlier connect records no copied details');
      const compared = [...LINE_TABLES, 'handoff_attempts'];
      const afterFirst = await describeTables(pool, 'upgraded', compared);
      assert.equal(afterFirst.columns.length, 49, 'the comparison reads real tables');
      assert.deepEqual(afterFirst, await describeTables(pool, 'netzero_fixture', compared));
      const target = afterFirst.columns.find((column) => column.COLUMN_NAME === 'return_target');
      assert.equal(target.COLUMN_TYPE, "enum('home','netzero-market','liff-link')");
      assert.equal(target.IS_NULLABLE, 'NO');
    });

    await t.test('upgrade is safe to run twice', async () => {
      const connection = await pool.getConnection();
      t.after(() => connection.release());
      await connection.query('USE upgraded');
      const compared = [...LINE_TABLES, 'handoff_attempts'];
      const first = await describeTables(pool, 'upgraded', compared);
      await connection.query(await sqlFile('sql/upgrades/2026-12-18-line-assistant.sql'));
      await connection.query(await sqlFile(CONTACT_UPGRADE));
      assert.deepEqual(await describeTables(pool, 'upgraded', compared), first);
    });

    await t.test('startup refuses a schema without the LINE contact columns', async () => {
      const { verifyPipelineReadiness } = require('../../netzero-server/src/config/pipelineReadiness');
      const connection = await pool.getConnection();
      t.after(() => connection.release());
      await connection.query('USE upgraded');
      const ready = () => verifyPipelineReadiness({ tx: connection, imageRetirementEnabled: false });
      await ready();
      for (const [table, column] of [
        ['line_account_links', 'contact_line_id'],
        ['line_link_changes', 'copied_contact_fields']
      ]) {
        await connection.query(`ALTER TABLE ${table} DROP COLUMN ${column}`);
        await assert.rejects(ready(), (error) => {
          assert.equal(error.code, 'PIPELINE_SCHEMA_NOT_READY');
          assert.match(error.cause.message, new RegExp(column));
          return true;
        });
        // A half-applied upgrade is completed by running the file again.
        await connection.query(await sqlFile(CONTACT_UPGRADE));
        await ready();
      }
    });
  }
);
