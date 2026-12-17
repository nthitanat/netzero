const assert = require('node:assert/strict');
const { mkdir, mkdtemp, writeFile } = require('node:fs/promises');
const path = require('node:path');
const test = require('node:test');
const {
  startDatabase,
  applyCanonicalSchema,
  bindFixturePool,
  createHttpFixture
} = require('../support/isolatedMysql.cjs');

const mysqld = process.env.NETZERO_TEST_MYSQLD;
const FORBIDDEN_KEYS = [
  'userId',
  'email',
  'phone',
  'firstName',
  'lastName',
  'isActive',
  'memberId',
  'addedBy',
  'linkedBy',
  'glocalConsentBy',
  'uploadedBy'
];

function keysOf(value, found = new Set()) {
  if (Array.isArray(value)) value.forEach((entry) => keysOf(entry, found));
  else if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      found.add(key);
      keysOf(entry, found);
    }
  }
  return found;
}

test(
  'isolated MySQL serves the public Glocal community catalog',
  {
    skip: !mysqld && 'Set NETZERO_TEST_MYSQLD to a local MySQL server binary',
    timeout: 120000
  },
  async (t) => {
    process.env.NODE_ENV = 'test';
    process.env.NETZERO_PUBLIC_API_BASE_URL = 'https://fixture.example.test/netzero-api';
    const scratch = await mkdtemp('/tmp/netzero-glocal-communities-');
    process.env.UPLOAD_DIR = path.join(scratch, 'uploads');
    await mkdir(process.env.UPLOAD_DIR);
    const pool = await startDatabase(t, scratch);
    t.after(() => pool.end());
    await applyCanonicalSchema(pool);
    bindFixturePool(pool);
    const request = await createHttpFixture(t, scratch, {
      actors: { admin: { userId: 3, role: 'admin' } },
      mounts: [
        ['glocal/communities', 'glocalCommunity'],
        ['communities', 'communityProfile'],
        ['communities', 'community']
      ]
    });
    const json = async (response) => response.json();
    const routeOf = (url) => url.slice(url.indexOf('/api/v1/') + '/api/v1/'.length);

    await pool.query(
      'INSERT INTO users (id, email, password, firstName, lastName, role, isActive) VALUES ' +
        "(3, 'admin@example.test', 'x', 'Ad', 'Min', 'admin', 1)," +
        "(10, 'ghost-active@example.test', 'x', 'Activa', 'Account', 'user', 1)," +
        "(11, 'ghost-gone@example.test', 'x', 'Gone', 'Account', 'user', 0)," +
        "(12, 'ghost-bare@example.test', 'x', 'Bare', 'Account', 'user', 1)," +
        "(13, 'agreed@example.test', 'x', 'Agreed', 'Account', 'user', 1)"
    );
    const insertCommunity = async (slug, status, glocalStatus, order) => {
      const [{ insertId }] = await pool.execute(
        'INSERT INTO communities (slug, name_th, name_en, type, region, province, status) ' +
          "VALUES (?, ?, ?, 'community', 'north', 'Nan', ?)",
        [slug, 'ชุมชน ' + slug, '', status]
      );
      await pool.execute(
        'INSERT INTO community_profiles (community_id, tagline_th, tagline_en, story_th, ' +
          'glocal_status, glocal_order, is_featured) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [insertId, 'สโลแกน ' + slug, null, 'เรื่องราว', glocalStatus, order, order === 1 ? 1 : 0]
      );
      return insertId;
    };
    const late = await insertCommunity('late-order', 'active', 'published', 5);
    const first = await insertCommunity('first-order', 'active', 'published', 1);
    const tie = await insertCommunity('tie-order', 'active', 'published', 1);
    await insertCommunity('still-draft', 'active', 'draft', 0);
    await insertCommunity('archived-page', 'archived', 'published', 0);
    const rich = await insertCommunity('rich-page', 'active', 'published', 9);
    await pool.execute(
      'UPDATE community_profiles SET story_en = ?, schedule_th = ?, established_year = 2010, ' +
        'registration_open = 1 WHERE community_id = ?',
      ['English story', 'ทุกเสาร์', rich]
    );

    // Images: files exist on disk so a served image is a real 200.
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==',
      'base64'
    );
    let imageCounter = 0;
    const insertImage = async (communityId, role, position = null, alt = [null, null]) => {
      imageCounter += 1;
      const relative = `communities/${communityId}/${role}/${role}_${imageCounter}.png`;
      await mkdir(path.dirname(path.join(process.env.UPLOAD_DIR, relative)), { recursive: true });
      await writeFile(path.join(process.env.UPLOAD_DIR, relative), png);
      const [{ insertId }] = await pool.execute(
        'INSERT INTO community_images (community_id, role, display_position, relative_path, ' +
          'mime_type, size_bytes, width, height, alt_th, alt_en, version) ' +
          "VALUES (?, ?, ?, ?, 'image/png', ?, 1, 1, ?, ?, 4)",
        [communityId, role, position, relative, png.length, alt[0], alt[1]]
      );
      return insertId;
    };
    const cover = await insertImage(rich, 'cover', null, ['ปก', 'Cover']);
    const galleryTwo = await insertImage(rich, 'gallery', 2);
    const galleryOne = await insertImage(rich, 'gallery', 1, ['หนึ่ง', null]);
    const timelineImage = await insertImage(rich, 'timeline');
    const thumbnail = await insertImage(rich, 'video_thumbnail');
    const leaderPhoto = await insertImage(rich, 'person');
    const memberPhoto = await insertImage(rich, 'person');
    const hiddenPhoto = await insertImage(rich, 'person');
    const goneAccountPhoto = await insertImage(rich, 'person');
    const secondLeaderPhoto = await insertImage(rich, 'person');
    const barePhoto = await insertImage(rich, 'person');
    const firstCover = await insertImage(first, 'cover');

    const insertMember = async (values) => {
      const row = {
        user_id: null,
        role: 'member',
        is_leader: 0,
        show_on_glocal: 1,
        display_name_th: null,
        display_name_en: null,
        title_th: null,
        occupation_en: null,
        expertise: '[]',
        cu_alumni: null,
        cu_details: null,
        photo_image_id: null,
        display_order: 0,
        ...values
      };
      const columns = Object.keys(row);
      await pool.execute(
        `INSERT INTO community_members (community_id, ${columns.join(', ')}) VALUES (?, ${columns.map(() => '?').join(', ')})`,
        [rich, ...columns.map((column) => row[column])]
      );
    };
    await insertMember({
      is_leader: 1,
      display_name_th: 'หัวหน้า',
      display_name_en: 'Leader',
      title_th: 'ประธาน',
      expertise: JSON.stringify([{ th: 'ผัก', en: 'Vegetables' }]),
      cu_alumni: 1,
      cu_details: JSON.stringify({
        researchProjects: [{ th: 'วิจัย', en: null }],
        graduationYear: 2012
      }),
      photo_image_id: leaderPhoto,
      display_order: 2
    });
    await insertMember({
      is_leader: 1,
      user_id: 10,
      role: 'head',
      display_name_th: 'หัวหน้าสอง',
      photo_image_id: secondLeaderPhoto,
      display_order: 1
    });
    await insertMember({
      display_name_th: 'สมาชิก',
      occupation_en: 'Farmer',
      photo_image_id: memberPhoto,
      display_order: 3
    });
    // Hidden by the head: shown nowhere, and its photo does not load.
    await insertMember({
      show_on_glocal: 0,
      display_name_th: 'ซ่อนอยู่',
      photo_image_id: hiddenPhoto,
      display_order: 4
    });
    // Shown, but the linked account is deactivated: the person is gone from the page.
    await insertMember({
      user_id: 11,
      display_name_th: 'บัญชีปิด',
      photo_image_id: goneAccountPhoto,
      display_order: 5
    });
    // Shown with no display name in either language and no recorded agreement: left out, photo
    // included, because only a recorded agreement lets the account's own name be shown.
    await insertMember({ user_id: 12, photo_image_id: barePhoto, display_order: 6 });
    // The same with a recorded agreement: the account name is the last resort.
    await insertMember({
      user_id: 13,
      glocal_consent_by: 3,
      glocal_consent_at: '2026-12-01 10:00:00',
      display_order: 7
    });

    const [[timeline], [video]] = [
      await pool.execute(
        'INSERT INTO community_timeline_items (community_id, period_label, title_th, ' +
          'description_th, image_id, display_position) VALUES (?, ?, ?, ?, ?, 1)',
        [rich, '2024', 'เหตุการณ์', 'รายละเอียด', timelineImage]
      ),
      await pool.execute(
        'INSERT INTO community_videos (community_id, provider, video_key, title_th, ' +
          "thumbnail_image_id, display_position) VALUES (?, 'youtube', 'dQw4w9WgXcQ', 'วิดีโอ', ?, 1)",
        [rich, thumbnail]
      )
    ];
    assert.ok(timeline.insertId && video.insertId);
    await pool.query(
      'INSERT INTO community_links (community_id, kind, value, label_en, is_public, display_position) VALUES ' +
        `(${rich}, 'website', 'https://example.test/site', 'Site', 1, 1),` +
        `(${rich}, 'phone', '0812345678', NULL, 0, 2),` +
        `(${rich}, 'email', 'private@example.test', NULL, 0, 3),` +
        `(${rich}, 'learn_more', 'https://example.test/more', NULL, 1, 4)`
    );

    await t.test('lists only published active communities in order', async () => {
      const response = await request('glocal/communities');
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'public, max-age=60');
      const body = await json(response);
      assert.deepEqual(
        body.data.map((item) => item.slug),
        ['first-order', 'tie-order', 'late-order', 'rich-page']
      );
      assert.deepEqual(
        body.data.map((item) => item.id),
        [first, tie, late, rich]
      );
      const [head] = body.data;
      assert.deepEqual(Object.keys(head).sort(), [
        'cover',
        'id',
        'isFeatured',
        'name',
        'province',
        'region',
        'slug',
        'tagline',
        'type'
      ]);
      assert.deepEqual(head.name, { th: 'ชุมชน first-order', en: 'ชุมชน first-order' });
      assert.deepEqual(head.tagline, { th: 'สโลแกน first-order', en: 'สโลแกน first-order' });
      assert.equal(head.isFeatured, true);
      assert.equal(head.cover.url.endsWith(`/communities/${first}/images/${firstCover}?v=4`), true);
      assert.equal(body.data[1].cover, null);
      const richItem = body.data[3];
      assert.deepEqual(richItem.cover, {
        url: `https://fixture.example.test/netzero-api/api/v1/communities/${rich}/images/${cover}?v=4`,
        width: 1,
        height: 1,
        alt: { th: 'ปก', en: 'Cover' }
      });
      const image = await request(routeOf(richItem.cover.url));
      assert.equal(image.status, 200);
    });

    await t.test('the list is paged', async () => {
      const page = await json(await request('glocal/communities?limit=2&offset=1'));
      assert.deepEqual(
        page.data.map((item) => item.slug),
        ['tie-order', 'late-order']
      );
      assert.equal((await request('glocal/communities?limit=0')).status, 400);
    });

    await t.test('detail 404 for draft, archived, unknown', async () => {
      for (const slug of ['still-draft', 'archived-page', 'no-such-community']) {
        assert.equal((await request('glocal/communities/' + slug)).status, 404, slug);
      }
      assert.equal((await request('glocal/communities/Bad%20Slug')).status, 400);
    });

    const detailResponse = await request('glocal/communities/rich-page');
    assert.equal(detailResponse.status, 200);
    assert.equal(detailResponse.headers.get('cache-control'), 'public, max-age=60');
    const detail = (await json(detailResponse)).data;

    await t.test('detail carries the whole page', async () => {
      assert.deepEqual(detail.story, { th: 'เรื่องราว', en: 'English story' });
      assert.deepEqual(detail.storyDetails, { th: '', en: '' });
      assert.deepEqual(detail.schedule, { th: 'ทุกเสาร์', en: 'ทุกเสาร์' });
      assert.equal(detail.establishedYear, 2010);
      assert.equal(detail.registrationOpen, true);
      assert.deepEqual(
        detail.gallery.map((item) => item.url.split('/images/')[1]),
        [`${galleryOne}?v=4`, `${galleryTwo}?v=4`]
      );
      assert.deepEqual(detail.gallery[0].alt, { th: 'หนึ่ง', en: 'หนึ่ง' });
      assert.equal(detail.gallery[1].alt, null);
      assert.deepEqual(
        detail.timeline.map((item) => [
          item.period,
          item.title.th,
          item.image.url.split('/images/')[1]
        ]),
        [['2024', 'เหตุการณ์', `${timelineImage}?v=4`]]
      );
      assert.deepEqual(
        detail.videos.map((item) => [
          item.provider,
          item.key,
          item.thumbnail.url.split('/images/')[1]
        ]),
        [['youtube', 'dQw4w9WgXcQ', `${thumbnail}?v=4`]]
      );
    });

    await t.test('leaders and members are the shown rows, nobody twice', async () => {
      assert.deepEqual(
        detail.leaders.map((leader) => leader.displayName.th),
        ['หัวหน้าสอง', 'หัวหน้า']
      );
      assert.deepEqual(
        detail.members.map((member) => member.displayName.th),
        ['สมาชิก', 'Agreed Account']
      );
      const leader = detail.leaders[1];
      assert.deepEqual(leader.displayName, { th: 'หัวหน้า', en: 'Leader' });
      assert.deepEqual(leader.title, { th: 'ประธาน', en: 'ประธาน' });
      assert.deepEqual(leader.expertise, [{ th: 'ผัก', en: 'Vegetables' }]);
      assert.equal(leader.cuAlumni, true);
      // Only what Glocal renders: the graduation year stays in the editor.
      assert.deepEqual(leader.cuDetails, {
        researchProjects: [{ th: 'วิจัย', en: 'วิจัย' }],
        collaborations: []
      });
      assert.equal(detail.members[0].occupation.en, 'Farmer');
      assert.equal(detail.members[0].cuAlumni, undefined);
      assert.equal(detail.members[1].photo, null);
    });

    await t.test('hidden member photo is not public', async () => {
      const urls = JSON.stringify(detail);
      assert.equal(urls.includes(`/images/${hiddenPhoto}?`), false);
      assert.equal(
        detail.members.some((member) => member.displayName.th === 'ซ่อนอยู่'),
        false
      );
      assert.equal((await request(`communities/${rich}/images/${hiddenPhoto}`)).status, 404);
      const shown = detail.members[0].photo.url;
      assert.equal(shown.includes(`/images/${memberPhoto}?v=4`), true);
      assert.equal((await request(routeOf(shown))).status, 200);
    });

    await t.test('inactive linked member is not public', async () => {
      const urls = JSON.stringify(detail);
      assert.equal(urls.includes('บัญชีปิด'), false);
      assert.equal(urls.includes(`/images/${goneAccountPhoto}?`), false);
      assert.equal((await request(`communities/${rich}/images/${goneAccountPhoto}`)).status, 404);
    });

    await t.test('a nameless row without recorded agreement is not public', async () => {
      const urls = JSON.stringify(detail);
      assert.equal(urls.includes('Bare'), false);
      assert.equal(urls.includes(`/images/${barePhoto}?`), false);
      assert.equal((await request(`communities/${rich}/images/${barePhoto}`)).status, 404);
      // NetZero's own public community page follows the same rule.
      const netzero = await json(await request('communities/rich-page'));
      assert.deepEqual(
        netzero.data.members.map((member) => member.displayName.th).sort(),
        ['Agreed Account', 'สมาชิก', 'หัวหน้า', 'หัวหน้าสอง'].sort()
      );
      // A row with a display name never shows its account's name, in either language.
      for (const leaked of ['Bare', 'Activa']) {
        assert.equal(JSON.stringify(netzero).includes(leaked), false, leaked);
      }
    });

    await t.test('non-public links are omitted', async () => {
      assert.deepEqual(detail.links, [
        { kind: 'website', value: 'https://example.test/site', label: { th: 'Site', en: 'Site' } },
        { kind: 'learn_more', value: 'https://example.test/more', label: null }
      ]);
      const text = JSON.stringify(detail);
      assert.equal(text.includes('0812345678'), false);
      assert.equal(text.includes('private@example.test'), false);
    });

    await t.test('no account fields', async () => {
      const list = await json(await request('glocal/communities'));
      for (const payload of [list.data, detail]) {
        const keys = keysOf(payload);
        for (const key of FORBIDDEN_KEYS) assert.equal(keys.has(key), false, key);
      }
      const text = JSON.stringify([list, detail]);
      for (const leaked of ['example.test/ghost', '@example.test', 'Activa', 'Gone Account', 'Bare']) {
        assert.equal(text.includes(leaked), false, leaked);
      }
    });
  }
);
