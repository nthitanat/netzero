const assert = require('node:assert/strict');
const {
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile
} = require('node:fs/promises');
const path = require('node:path');
const test = require('node:test');
const {
  startDatabase,
  applyCanonicalSchema,
  bindFixturePool
} = require('../support/isolatedMysql.cjs');

const fromMain = (relative) => require('../../netzero-server/' + relative);
const mysqld = process.env.NETZERO_TEST_MYSQLD;
const FIXTURE = path.join(__dirname, 'fixtures/glocal');
const ADMIN = 3;

const COMMUNITY_TABLES = [
  'community_members',
  'community_timeline_items',
  'community_videos',
  'community_links',
  'community_images',
  'community_profiles'
];

// The committed fixture holds only the two JSON files. The images are three tiny PNGs written at
// test time under several names, so the fixture stays small.
const IMAGE_PATHS = {
  red: [
    'communities/alpha-community/cover.png',
    'communities/alpha-community/timeline-1.png',
    'products/p1/a.png',
    'products/p2/a.png'
  ],
  green: [
    'communities/alpha-community/gallery-1.png',
    'communities/alpha-community/leader.png',
    'products/p1/b.png',
    'products/p2/b.png'
  ],
  blue: [
    'communities/alpha-community/member-1.png',
    'communities/alpha-community/video.png',
    'products/p2/c.png'
  ]
};

async function listFiles(directory, prefix = '') {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const found = [];
  for (const entry of entries) {
    const relative = path.posix.join(prefix, entry.name);
    if (entry.isDirectory())
      found.push(...(await listFiles(path.join(directory, entry.name), relative)));
    else found.push(`${relative}:${(await stat(path.join(directory, entry.name))).size}`);
  }
  return found.sort();
}

test(
  'isolated MySQL runs the Glocal community import',
  {
    skip: !mysqld && 'Set NETZERO_TEST_MYSQLD to a local MySQL server binary',
    timeout: 240000
  },
  async (t) => {
    process.env.NODE_ENV = 'test';
    process.env.COMMUNITY_IMAGE_UPLOADS_ENABLED = 'true';
    process.env.PRODUCT_IMAGE_METADATA_UPLOADS_ENABLED = 'true';
    const scratch = await mkdtemp('/tmp/netzero-import-');
    process.env.UPLOAD_DIR = path.join(scratch, 'uploads');
    await mkdir(process.env.UPLOAD_DIR);
    const uploadRoot = process.env.UPLOAD_DIR;
    const pool = await startDatabase(t, scratch);
    t.after(() => pool.end());
    await applyCanonicalSchema(pool);
    bindFixturePool(pool);

    const glocal = path.join(scratch, 'glocal');
    await cp(FIXTURE, glocal, { recursive: true });
    const sharp = fromMain('node_modules/sharp');
    const colors = { red: '#c00', green: '#0a0', blue: '#00c' };
    for (const [color, names] of Object.entries(IMAGE_PATHS)) {
      const bytes = await sharp({
        create: { width: 8, height: 8, channels: 3, background: colors[color] }
      })
        .png()
        .toBuffer();
      for (const name of names) {
        const target = path.join(glocal, 'public/images', name);
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, bytes);
      }
    }

    await pool.query(
      'INSERT INTO users (id, email, password, firstName, lastName, role, isActive) VALUES ' +
        "(1, 'seller@example.test', 'x', 'Sell', 'Er', 'seller', 1)," +
        `(${ADMIN}, 'admin@example.test', 'x', 'Ad', 'Min', 'admin', 1),` +
        "(4, 'member@example.test', 'x', 'Mem', 'Ber', 'user', 1)"
    );
    await pool.query(
      'INSERT INTO communities (id, slug, name_th, name_en) VALUES ' +
        "(1, 'alpha-community', 'อัลฟา', 'Alpha Community')," +
        "(2, 'beta-community', 'เบต้า', 'Beta Community')"
    );
    const insertProduct = async () =>
      (
        await pool.execute(
          'INSERT INTO products (title, description, price, category, type, user_id, ' +
            "stock_quantity, unassigned_stock_quantity) VALUES ('Fixture', '', 10, 'fixture', 'market', 1, 1, 1)"
        )
      )[0].insertId;

    // The script reads the pool at load, so it is required after the fixture pool is bound.
    const { runImport, exitCodeFor } = fromMain('scripts/importGlocalCommunities');
    const config = fromMain('src/config/env');
    const base = {
      glocal,
      actor: ADMIN,
      dryRun: false,
      replace: false,
      productMap: [],
      log: () => {}
    };
    const run = (overrides = {}) => runImport({ ...base, ...overrides });

    async function reset() {
      await pool.query(
        'SET FOREIGN_KEY_CHECKS = 0;' +
          [...COMMUNITY_TABLES, 'product_images', 'image_retirements']
            .map((table) => `DELETE FROM ${table};`)
            .join('') +
          'SET FOREIGN_KEY_CHECKS = 1;'
      );
      await rm(uploadRoot, { recursive: true, force: true });
      await mkdir(uploadRoot);
    }
    async function count(table, where = '1 = 1') {
      const [[row]] = await pool.query(`SELECT COUNT(*) AS total FROM ${table} WHERE ${where}`);
      return Number(row.total);
    }
    async function snapshot() {
      const counts = {};
      for (const table of [...COMMUNITY_TABLES, 'product_images', 'image_retirements']) {
        counts[table] = await count(table);
      }
      return { counts, files: await listFiles(uploadRoot) };
    }
    const rows = async (sql, values = []) => (await pool.query(sql, values))[0];

    await t.test('dry run reports counts and writes nothing', async () => {
      await reset();
      const before = await snapshot();
      const report = await run({ dryRun: true });
      assert.deepEqual(await snapshot(), before);
      assert.deepEqual(await listFiles(uploadRoot), []);
      assert.equal(report.dryRun, true);
      assert.deepEqual(report.communities.imported.sort(), ['alpha-community', 'beta-community']);
      assert.deepEqual(report.communities.unknown, ['ghost-community']);
      assert.equal(report.rows.community_profiles, 2);
      assert.equal(report.rows.community_images, 7);
      assert.equal(report.rows.community_members, 4);
      assert.equal(report.rows.community_timeline_items, 2);
      assert.equal(report.rows.community_videos, 1);
      assert.equal(report.rows.community_links, 8);
      assert.equal(report.files, 7);
      assert.ok(report.missingFiles.length > 0);
    });

    await t.test('imports profiles, images, members and links', async () => {
      await reset();
      const report = await run();
      assert.deepEqual(report.communities.failed, []);
      const [profile] = await rows('SELECT * FROM community_profiles WHERE community_id = 1');
      assert.equal(profile.tagline_th, 'คำโปรยอัลฟา');
      assert.equal(profile.tagline_en, 'Alpha tagline');
      assert.equal(profile.story_en, 'Alpha story');
      assert.equal(profile.story_details_en, 'Alpha story details');
      assert.equal(profile.schedule_en, '1 January 2027');
      assert.equal(profile.established_year, 2020);
      assert.equal(profile.registration_open, 1);
      assert.equal(profile.glocal_status, 'published');
      assert.equal(profile.glocal_order, 1);
      assert.equal(profile.published_by, ADMIN);

      const images = await rows(
        'SELECT role, display_position, relative_path, mime_type FROM community_images ' +
          'WHERE community_id = 1 ORDER BY id'
      );
      const roles = images.map((image) => image.role).sort();
      assert.deepEqual(roles, [
        'cover',
        'gallery',
        'gallery',
        'person',
        'person',
        'timeline',
        'video_thumbnail'
      ]);
      assert.deepEqual(
        images.filter((image) => image.role === 'gallery').map((image) => image.display_position),
        [1, 2]
      );
      for (const image of images) {
        assert.match(image.relative_path, /^communities\/1\/[a-z_]+\/[a-z_]+_[0-9a-f-]{36}\.png$/);
        assert.equal(image.mime_type, 'image/png');
      }
      // Every row has a file and every file has a row; no staged copy is left behind.
      const files = await listFiles(uploadRoot);
      assert.equal(files.length, 7);
      assert.ok(files.every((file) => file.startsWith('communities/')));

      const timeline = await rows(
        'SELECT period_label, title_th, title_en, image_id FROM community_timeline_items ' +
          'WHERE community_id = 1 ORDER BY display_position'
      );
      assert.deepEqual(
        timeline.map((item) => [
          item.period_label,
          item.title_th,
          item.title_en,
          item.image_id !== null
        ]),
        [
          ['2025', 'เริ่มต้น', 'Start', true],
          ['2026', 'Only a plain title', null, false]
        ]
      );
      const [video] = await rows('SELECT * FROM community_videos WHERE community_id = 1');
      assert.equal(video.video_key, 'dQw4w9WgXcQ');
      assert.notEqual(video.thumbnail_image_id, null);

      const links = await rows(
        'SELECT kind, value, is_public FROM community_links WHERE community_id = 1 ' +
          'ORDER BY display_position'
      );
      assert.deepEqual(
        links.map((link) => [link.kind, link.value, link.is_public]),
        [
          ['learn_more', 'https://alpha.test/learn', 1],
          ['phone', '02-123-4567', 0],
          ['phone', '081-111-2222', 0],
          ['email', 'info@alpha.test', 0],
          ['website', 'https://alpha.test', 0],
          ['line_oa', '@alphaoa', 0]
        ]
      );
      assert.equal(await count('community_profiles'), 2);
      assert.equal(report.rows.community_images, 7);
      assert.equal(report.files, 7);
    });

    await t.test('leaders are shown without consent and members are hidden', async () => {
      await reset();
      await run();
      const members = await rows(
        'SELECT * FROM community_members WHERE community_id = 1 ORDER BY display_order, id'
      );
      assert.equal(members.length, 3);
      const [leader, ...others] = members;
      assert.equal(leader.display_name_en, 'Alpha Leader');
      assert.equal(leader.is_leader, 1);
      assert.equal(leader.show_on_glocal, 1);
      assert.equal(leader.glocal_consent_by, null);
      assert.equal(leader.glocal_consent_at, null);
      assert.equal(leader.user_id, null);
      assert.equal(leader.title_en, 'Leader');
      assert.equal(leader.occupation_en, 'Farmer');
      assert.equal(leader.cu_alumni, 1);
      assert.deepEqual(leader.cu_details, {
        researchProjects: [{ th: 'โครงการวิจัย', en: 'A research project' }],
        collaborations: [],
        advisor: null,
        faculty: { th: 'คณะวิทยาศาสตร์', en: 'Faculty of Science' },
        major: null,
        graduationYear: 2010
      });
      assert.notEqual(leader.photo_image_id, null);
      assert.equal(leader.added_by, ADMIN);
      for (const member of others) {
        assert.equal(member.is_leader, 0);
        assert.equal(member.show_on_glocal, 0);
        assert.equal(member.glocal_consent_by, null);
        assert.equal(member.glocal_consent_at, null);
        assert.equal(member.role, 'member');
      }
      assert.equal(others[0].display_name_en, 'Member One');
      assert.deepEqual(others[0].expertise, [{ th: 'งานไม้', en: 'Woodwork' }]);
      assert.notEqual(others[0].photo_image_id, null);
      assert.equal(others[1].photo_image_id, null);
      const [photo] = await rows('SELECT role FROM community_images WHERE id = ?', [
        leader.photo_image_id
      ]);
      assert.equal(photo.role, 'person');
    });

    await t.test('invalid contact values are skipped and reported', async () => {
      await reset();
      const report = await run();
      const skipped = report.skippedContacts.map((entry) => [entry.slug, entry.key, entry.reason]);
      const reasonOf = (slug, key) =>
        skipped.find((entry) => entry[0] === slug && entry[1] === key)?.[2];
      assert.match(reasonOf('alpha-community', 'facebook'), /https/);
      assert.match(reasonOf('alpha-community', 'instagram'), /https/);
      assert.equal(reasonOf('beta-community', 'phone2'), 'placeholder');
      assert.equal(reasonOf('beta-community', 'email'), 'placeholder');
      assert.equal(reasonOf('beta-community', 'facebook'), 'empty');
      assert.equal(skipped.length, 5);
      // A comma-separated phone becomes two phone links; nothing skipped is stored.
      const phones = await rows(
        "SELECT value FROM community_links WHERE community_id = 2 AND kind = 'phone' ORDER BY display_position"
      );
      assert.deepEqual(
        phones.map((phone) => phone.value),
        ['091-111-2222', '092-222-3333']
      );
      assert.equal(await count('community_links', 'community_id = 2'), 2);
      assert.equal(await count('community_links', "value IN ('AlphaPage', 'alpha_th')"), 0);
      // The video that is not on YouTube is reported, not stored.
      assert.ok(
        report.skippedOther.some(
          (entry) => entry.slug === 'alpha-community' && /youtube/i.test(entry.reason)
        )
      );
    });

    await t.test('an image used twice gets two rows', async () => {
      await reset();
      await run();
      const [cover] = await rows(
        "SELECT relative_path FROM community_images WHERE community_id = 1 AND role = 'cover'"
      );
      const gallery = await rows(
        "SELECT relative_path FROM community_images WHERE community_id = 1 AND role = 'gallery' ORDER BY display_position"
      );
      assert.equal(gallery.length, 2);
      assert.equal(
        new Set([cover.relative_path, ...gallery.map((image) => image.relative_path)]).size,
        3
      );
      for (const image of [cover, ...gallery]) {
        await stat(path.join(uploadRoot, image.relative_path));
      }
    });

    await t.test('publishing needs the minimum; a page without a cover stays a draft', async () => {
      await reset();
      const report = await run();
      const statuses = await rows(
        'SELECT community_id, glocal_status FROM community_profiles ORDER BY community_id'
      );
      assert.deepEqual(
        statuses.map((row) => row.glocal_status),
        ['published', 'draft']
      );
      assert.deepEqual(
        report.communities.draft.map((entry) => entry.slug),
        ['beta-community']
      );
      assert.match(report.communities.draft[0].reason, /cover/);
    });

    await t.test('second run changes nothing', async () => {
      await reset();
      await run();
      const before = await snapshot();
      const [profileBefore] = await rows('SELECT * FROM community_profiles WHERE community_id = 1');
      const report = await run();
      assert.deepEqual(await snapshot(), before);
      assert.deepEqual(
        (await rows('SELECT * FROM community_profiles WHERE community_id = 1'))[0],
        profileBefore
      );
      assert.deepEqual(report.communities.imported, []);
      assert.deepEqual(report.communities.existing.sort(), ['alpha-community', 'beta-community']);
      assert.equal(report.updated.community_profiles, 0);
      assert.equal(report.files, 0);
      assert.equal(
        Object.values(report.rows).reduce((sum, value) => sum + value, 0),
        0
      );
    });

    await t.test('a run without --replace completes a half-imported community', async () => {
      await reset();
      // The first run stops inside alpha's people: the leader is added, the next person fails.
      const CommunityService = fromMain('src/services/CommunityService');
      const original = CommunityService.addMember;
      let calls = 0;
      CommunityService.addMember = async (...args) => {
        calls += 1;
        if (calls === 2) throw new Error('injected failure after the leader');
        return original(...args);
      };
      let first;
      try {
        first = await run();
      } finally {
        CommunityService.addMember = original;
      }
      assert.deepEqual(
        first.communities.failed.map((entry) => entry.slug),
        ['alpha-community']
      );
      assert.equal(exitCodeFor(first), 1);
      assert.equal(await count('community_members', 'community_id = 1'), 1);
      assert.equal(await count('community_timeline_items', 'community_id = 1'), 0);
      assert.equal(await count('community_links', 'community_id = 1'), 0);
      const [half] = await rows('SELECT glocal_status FROM community_profiles WHERE community_id = 1');
      assert.equal(half.glocal_status, 'draft');
      // An editor changes the tagline in between; a run without --replace keeps it.
      await pool.query(
        "UPDATE community_profiles SET tagline_en = 'Edited in the editor' WHERE community_id = 1"
      );
      const [profileBefore] = await rows('SELECT * FROM community_profiles WHERE community_id = 1');
      const membersBefore = await rows('SELECT * FROM community_members ORDER BY id');
      const imagesBefore = await rows('SELECT * FROM community_images ORDER BY id');
      const filesBefore = await listFiles(uploadRoot);

      const second = await run();
      assert.deepEqual(second.communities.failed, []);
      assert.equal(exitCodeFor(second), 0);
      assert.deepEqual(second.communities.existing.sort(), ['alpha-community', 'beta-community']);
      assert.equal(second.updated.community_profiles, 0);
      assert.equal(second.updated.community_members, 0);
      // Completed as a clean run would have left it, and published.
      assert.equal(await count('community_members', 'community_id = 1'), 3);
      assert.equal(await count('community_timeline_items', 'community_id = 1'), 2);
      assert.equal(await count('community_videos', 'community_id = 1'), 1);
      assert.equal(await count('community_links', 'community_id = 1'), 6);
      assert.equal(await count('community_images', 'community_id = 1'), 7);
      assert.equal((await listFiles(uploadRoot)).length, 7);
      // The profile row is not updated: only publishing touched it.
      const [profileAfter] = await rows('SELECT * FROM community_profiles WHERE community_id = 1');
      const publishing = [
        'glocal_status',
        'published_at',
        'published_by',
        'glocal_order',
        'is_featured',
        'updated_at'
      ];
      const withoutPublishing = (row) =>
        Object.fromEntries(Object.entries(row).filter(([name]) => !publishing.includes(name)));
      assert.deepEqual(withoutPublishing(profileAfter), withoutPublishing(profileBefore));
      assert.equal(profileAfter.tagline_en, 'Edited in the editor');
      assert.equal(profileAfter.glocal_status, 'published');
      // Every earlier row and file is still there, unchanged; nothing was retired.
      const membersAfter = await rows('SELECT * FROM community_members ORDER BY id');
      assert.deepEqual(membersAfter.slice(0, membersBefore.length), membersBefore);
      const imagesAfter = await rows('SELECT * FROM community_images ORDER BY id');
      assert.deepEqual(imagesAfter.slice(0, imagesBefore.length), imagesBefore);
      const filesAfter = await listFiles(uploadRoot);
      for (const file of filesBefore) assert.ok(filesAfter.includes(file), file);
      assert.equal(await count('image_retirements'), 0);
    });

    await t.test('a failed file system probe stops the run before any write', async () => {
      await reset();
      const before = await snapshot();
      const fsPromises = require('node:fs/promises');
      const originalLink = fsPromises.link;
      // Staging and the upload folders on different file systems: the store's hard link fails.
      fsPromises.link = async () => {
        throw Object.assign(new Error('EXDEV: cross-device link not permitted'), { code: 'EXDEV' });
      };
      try {
        await assert.rejects(run(), /upload root[\s\S]*EXDEV[\s\S]*same file system/i);
        await assert.rejects(run({ dryRun: true }), /EXDEV/);
      } finally {
        fsPromises.link = originalLink;
      }
      assert.deepEqual(await snapshot(), before);
      assert.deepEqual(await listFiles(uploadRoot), []);

      // A real failure: a file where the communities folder belongs.
      await rm(path.join(uploadRoot, 'communities'), { recursive: true, force: true });
      await writeFile(path.join(uploadRoot, 'communities'), 'not a folder');
      try {
        await assert.rejects(run(), /upload root/i);
        const counts = await snapshot();
        assert.deepEqual(counts.counts, before.counts);
      } finally {
        await rm(path.join(uploadRoot, 'communities'), { force: true });
      }
    });

    await t.test('--replace updates matched members but never deletes', async () => {
      await reset();
      // An account-linked member that is already shown, as in the development database: it
      // matches by display name and keeps its consent and display.
      await pool.query(
        'INSERT INTO community_members (id, community_id, user_id, role, show_on_glocal, ' +
          'glocal_consent_by, glocal_consent_at, display_name_en, title_en) VALUES ' +
          `(900, 1, 4, 'member', 1, ${ADMIN}, '2026-01-01 00:00:00', 'Member One', 'Old title')`
      );
      await run();
      // Without --replace the match was skipped: no duplicate, no photo, nothing changed.
      assert.equal(
        await count('community_members', "community_id = 1 AND display_name_en = 'Member One'"),
        1
      );
      let [matched] = await rows('SELECT * FROM community_members WHERE id = 900');
      assert.equal(matched.title_en, 'Old title');
      assert.equal(matched.photo_image_id, null);
      assert.equal(await count('community_members', 'community_id = 1'), 3);

      // Edit something the import owns, to see --replace restore it, and keep a snapshot.
      await pool.query(
        "UPDATE community_members SET title_en = 'Edited' WHERE community_id = 1 AND is_leader = 1"
      );
      const before = await snapshot();
      const ids = (await rows('SELECT id FROM community_members ORDER BY id')).map((row) => row.id);
      const imageIds = (await rows('SELECT id FROM community_images ORDER BY id')).map(
        (row) => row.id
      );
      const report = await run({ replace: true });
      assert.deepEqual(report.communities.failed, []);

      [matched] = await rows('SELECT * FROM community_members WHERE id = 900');
      assert.equal(matched.title_en, 'Craftsperson');
      assert.notEqual(matched.photo_image_id, null);
      assert.equal(matched.show_on_glocal, 1);
      assert.equal(matched.glocal_consent_by, ADMIN);
      assert.equal(matched.user_id, 4);
      const [leader] = await rows(
        'SELECT title_en FROM community_members WHERE community_id = 1 AND is_leader = 1'
      );
      assert.equal(leader.title_en, 'Leader');

      // Nothing was deleted: every earlier row id and every earlier file is still there, and the
      // only additions are the photo that was attached.
      const after = await snapshot();
      for (const table of COMMUNITY_TABLES) {
        assert.ok(after.counts[table] >= before.counts[table], table);
      }
      assert.deepEqual(
        (await rows('SELECT id FROM community_members ORDER BY id')).map((row) => row.id),
        ids
      );
      const imagesAfter = (await rows('SELECT id FROM community_images ORDER BY id')).map(
        (row) => row.id
      );
      assert.deepEqual(imagesAfter.slice(0, imageIds.length), imageIds);
      assert.equal(imagesAfter.length, imageIds.length + 1);
      for (const file of before.files) assert.ok(after.files.includes(file), file);
      assert.equal(await count('image_retirements'), 0);
    });

    await t.test('missing source images are listed, not fatal', async () => {
      await reset();
      const report = await run();
      assert.deepEqual(report.communities.failed, []);
      assert.deepEqual([...report.missingFiles].sort(), [
        'images/communities/alpha-community/gallery-missing.png',
        'images/communities/alpha-community/member-missing.png',
        'images/communities/beta-community/cover-missing.png'
      ]);
      assert.equal(await count('community_images', 'community_id = 1'), 7);
    });

    await t.test('an unreadable image fails only that image', async () => {
      await reset();
      const broken = path.join(glocal, 'public/images/communities/alpha-community/gallery-1.png');
      const good = await sharp(broken).toBuffer();
      await writeFile(broken, 'not an image');
      try {
        const report = await run();
        assert.deepEqual(report.communities.failed, []);
        assert.ok(report.skippedOther.some((entry) => /gallery-1/.test(entry.what)));
        assert.equal(await count('community_images', "community_id = 1 AND role = 'gallery'"), 1);
        assert.deepEqual(await listFiles(path.join(uploadRoot, 'staging')), []);
      } finally {
        await writeFile(broken, good);
      }
    });

    await t.test('product covers are added only to products without images', async () => {
      await reset();
      const withImages = await insertProduct();
      const without = await insertProduct();
      const noCover = await insertProduct();
      const failing = await insertProduct();
      await pool.query(
        'INSERT INTO product_images (product_id, role, relative_path, mime_type, size_bytes) ' +
          `VALUES (${withImages}, 'thumbnail', 'products/thumbnail/${withImages}/existing.png', 'image/png', 1)`
      );
      const productMap = [
        { glocalId: 'prod-001', productId: withImages },
        { glocalId: 'prod-002', productId: without },
        { glocalId: 'prod-404', productId: without },
        { glocalId: 'prod-002', productId: 9999 },
        { glocalId: 'prod-003', productId: noCover }
      ];
      const productRows = () => rows('SELECT * FROM products ORDER BY id');
      const productsBefore = await productRows();
      const dry = await run({ productMap, dryRun: true });
      assert.equal(await count('product_images'), 1);
      assert.equal(dry.rows.product_images, 1);

      const report = await run({ productMap });
      // U11: only the cover is imported, and no products row is touched: the gallery path
      // updates next_gallery_image_number, so it is not used.
      assert.deepEqual(await productRows(), productsBefore);
      assert.deepEqual(
        (
          await rows('SELECT role FROM product_images WHERE product_id = ? ORDER BY role', [
            withImages
          ])
        ).map((row) => row.role),
        ['thumbnail']
      );
      const added = await rows(
        'SELECT role, image_number, display_position, relative_path FROM product_images ' +
          'WHERE product_id = ?',
        [without]
      );
      assert.deepEqual(
        added.map((row) => [row.role, row.image_number, row.display_position]),
        [['cover', null, null]]
      );
      for (const row of added) await stat(path.join(uploadRoot, row.relative_path));
      assert.equal(await count('product_images', `product_id = ${noCover}`), 0);
      assert.equal(report.rows.product_images, 1);
      assert.deepEqual(
        report.products.imported.map((entry) => [entry.glocalId, entry.productId, entry.images]),
        [['prod-002', without, 1]]
      );
      assert.equal(
        report.products.skipped.filter((entry) => /already has images/.test(entry.reason)).length,
        1
      );
      assert.ok(
        report.products.skipped.some((entry) => /prod-404/.test(entry.reason + entry.glocalId))
      );
      assert.ok(report.products.skipped.some((entry) => entry.productId === 9999));
      // A product whose cover is missing is skipped, not reported as imported.
      assert.ok(
        report.products.skipped.some(
          (entry) => entry.productId === noCover && /missing/.test(entry.reason)
        )
      );
      assert.ok(report.missingFiles.includes('images/products/p3/missing.png'));
      assert.deepEqual(report.products.failed, []);
      assert.equal(exitCodeFor(report), 0);

      // A second run adds nothing: the product now has a row.
      const again = await snapshot();
      await run({ productMap });
      assert.deepEqual(await snapshot(), again);
      assert.deepEqual(await productRows(), productsBefore);

      // A product import that throws is reported as failed, not as imported, and the exit code
      // turns to 1.
      const ProductService = fromMain('src/services/ProductService');
      const original = ProductService.uploadProductImages;
      ProductService.uploadProductImages = async () => {
        throw new Error('injected product failure');
      };
      try {
        const failed = await run({ productMap: [{ glocalId: 'prod-002', productId: failing }] });
        assert.deepEqual(failed.products.imported, []);
        assert.equal(failed.products.failed.length, 1);
        assert.match(failed.products.failed[0].error, /injected product failure/);
        assert.equal(exitCodeFor(failed), 1);
      } finally {
        ProductService.uploadProductImages = original;
      }
      assert.equal(await count('product_images', `product_id = ${failing}`), 0);
      assert.deepEqual(await listFiles(path.join(uploadRoot, 'staging')), []);
    });

    await t.test('an existing cover is never replaced', async () => {
      await reset();
      // A community with a cover (from an editor) and no profile row: the import fills the rest
      // but leaves the cover row and its file as they are.
      const stored = 'communities/1/cover/cover_00000000-0000-4000-8000-000000000001.png';
      await mkdir(path.join(uploadRoot, path.dirname(stored)), { recursive: true });
      await copyFile(
        path.join(glocal, 'public/images/communities/alpha-community/leader.png'),
        path.join(uploadRoot, stored)
      );
      await pool.query(
        'INSERT INTO community_images (community_id, role, relative_path, mime_type, size_bytes, ' +
          `version) VALUES (1, 'cover', '${stored}', 'image/png', 100, 7)`
      );
      const coverRow = () =>
        rows("SELECT * FROM community_images WHERE role = 'cover' AND community_id = 1");
      const before = await coverRow();
      const coverFiles = () => listFiles(path.join(uploadRoot, 'communities/1/cover'));
      const filesBefore = await coverFiles();
      const report = await run();
      assert.deepEqual(report.communities.failed, []);
      assert.deepEqual(await coverRow(), before);
      assert.deepEqual(await coverFiles(), filesBefore);
      assert.equal((await coverRow())[0].version, 7);
      assert.equal(await count('image_retirements'), 0);
      // Everything else was imported: the other six alpha images (the cover is the one kept).
      assert.equal(await count('community_images', 'community_id = 1'), 7);
      assert.equal((await listFiles(uploadRoot)).length, 1 + 6 + 0);
      const [profile] = await rows(
        'SELECT glocal_status FROM community_profiles WHERE community_id = 1'
      );
      assert.equal(profile.glocal_status, 'published');
    });

    await t.test('a repeated name in one community is skipped and reported', async () => {
      await reset();
      const original = await readFile(
        path.join(glocal, 'src/lib/catalog/data/communities.json'),
        'utf8'
      );
      const data = JSON.parse(original);
      // Member Two appears twice, with a photo each time; the leader's name is repeated too.
      const alpha = data[0];
      alpha.members.push({
        ...alpha.members[0],
        role: { th: 'ช่างอื่น', en: 'Another role' },
        photo: 'images/communities/alpha-community/gallery-1.png'
      });
      const file = path.join(glocal, 'src/lib/catalog/data/communities.json');
      try {
        await writeFile(file, JSON.stringify(data));
        for (const replace of [false, true]) {
          await reset();
          const report = await run({ replace });
          assert.deepEqual(report.communities.failed, []);
          const named = await rows(
            "SELECT * FROM community_members WHERE community_id = 1 AND display_name_en = 'Member One'"
          );
          assert.equal(named.length, 1);
          assert.equal(named[0].title_en, 'Craftsperson');
          assert.notEqual(named[0].photo_image_id, null);
          // One photo row for the person: nothing was replaced or removed.
          assert.equal(await count('community_images', "community_id = 1 AND role = 'person'"), 2);
          assert.deepEqual(
            report.matchedPeople
              .filter((entry) => entry.name === 'Member One')
              .map((entry) => entry.action),
            ['repeated name in this run, skipped']
          );
          assert.equal(await count('image_retirements'), 0);
        }
        // Dry run: the same report, nothing written.
        await reset();
        const dry = await run({ dryRun: true, replace: true });
        assert.equal(dry.rows.community_members, 4);
      } finally {
        await writeFile(file, original);
      }
    });

    await t.test('fails fast when the upload switch is off', async () => {
      await reset();
      const before = await snapshot();
      const original = { ...config.communityImages };
      const originalProduct = { ...config.productImages };
      try {
        config.communityImages.uploadsEnabled = false;
        await assert.rejects(
          run(),
          /Set COMMUNITY_IMAGE_UPLOADS_ENABLED=true for the import process/
        );
        await assert.rejects(run({ dryRun: true }), /COMMUNITY_IMAGE_UPLOADS_ENABLED/);
        config.communityImages.uploadsEnabled = true;
        config.productImages.uploadsEnabled = false;
        await assert.rejects(
          run({ productMap: [{ glocalId: 'prod-001', productId: 1 }] }),
          /Set PRODUCT_IMAGE_METADATA_UPLOADS_ENABLED=true for the import process/
        );
        // Without a product map the product switch does not matter.
        await run({ dryRun: true });
      } finally {
        Object.assign(config.communityImages, original);
        Object.assign(config.productImages, originalProduct);
      }
      assert.deepEqual(await snapshot(), before);
    });

    await t.test('refuses an actor that is not an active admin', async () => {
      await reset();
      await assert.rejects(run({ actor: 1 }), /admin/);
      await assert.rejects(run({ actor: 4242 }), /admin/);
      assert.deepEqual(await listFiles(uploadRoot), []);
    });
  }
);

test('importGlocalCommunities reads its command line', () => {
  const { parseArguments } = fromMain('scripts/importGlocalCommunities');
  assert.deepEqual(
    parseArguments([
      '--glocal',
      '/tmp/glocal',
      '--actor',
      '7',
      '--dry-run',
      '--replace',
      '--product-map',
      'prod-001=12,prod-002=13'
    ]),
    {
      glocal: '/tmp/glocal',
      actor: 7,
      dryRun: true,
      replace: true,
      productMap: [
        { glocalId: 'prod-001', productId: 12 },
        { glocalId: 'prod-002', productId: 13 }
      ]
    }
  );
  for (const bad of [
    [],
    ['--glocal', '/x'],
    ['--glocal', '/x', '--actor', 'abc'],
    ['--glocal', '/x', '--actor', '1', '--nope'],
    ['--glocal', '/x', '--actor', '1', '--product-map', 'prod-001']
  ]) {
    assert.throws(() => parseArguments(bad), /Usage|Invalid/, JSON.stringify(bad));
  }
});
