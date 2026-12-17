const assert = require('node:assert/strict');
const { mkdir, mkdtemp } = require('node:fs/promises');
const path = require('node:path');
const test = require('node:test');
const {
  startDatabase,
  applyCanonicalSchema,
  bindFixturePool
} = require('../support/isolatedMysql.cjs');

const fromMain = (relative) => require('../../netzero-server/' + relative);
const mysqld = process.env.NETZERO_TEST_MYSQLD;

// Users: 1 active head, 2 active member, 3 inactive member, 4 active (no membership).
// Communities: 1 and 2 active, 3 archived.
async function seed(pool) {
  await pool.query(
    'INSERT INTO users (id, email, password, firstName, lastName, role, isActive) VALUES ' +
      "(1, 'head@example.test', 'x', 'Head', 'One', 'seller', 1)," +
      "(2, 'member@example.test', 'x', 'Mem', 'Ber', 'user', 1)," +
      "(3, 'inactive@example.test', 'x', 'In', 'Active', 'user', 0)," +
      "(4, 'free@example.test', 'x', 'Free', 'User', 'user', 1)"
  );
  await pool.query(
    'INSERT INTO communities (id, slug, name_th, name_en, type, status) VALUES ' +
      "(1, 'alpha', 'อัลฟา', 'Alpha', 'community', 'active')," +
      "(2, 'beta', 'เบตา', 'Beta', 'community', 'active')," +
      "(3, 'gamma', 'แกมมา', 'Gamma', 'community', 'archived')"
  );
}

function image(communityId, role, extra = {}) {
  return {
    communityId,
    role,
    displayPosition: role === 'gallery' ? (extra.displayPosition ?? 1) : null,
    relativePath: `communities/${communityId}/${role}/${role}_${Math.random().toString(16).slice(2)}.jpg`,
    mimetype: 'image/jpeg',
    size: 1234,
    width: 800,
    height: 600,
    uploadedBy: 1,
    ...extra
  };
}

test(
  'isolated MySQL exercises the community profile models',
  {
    skip: !mysqld && 'Set NETZERO_TEST_MYSQLD to a local MySQL server binary',
    timeout: 120000
  },
  async (t) => {
    process.env.NODE_ENV = 'test';
    const scratch = await mkdtemp('/tmp/netzero-profile-models-');
    process.env.UPLOAD_DIR = path.join(scratch, 'uploads');
    await mkdir(process.env.UPLOAD_DIR);
    const pool = await startDatabase(t, scratch);
    t.after(() => pool.end());
    await applyCanonicalSchema(pool);
    // Models capture the pool when first loaded, so bind before any model is required.
    bindFixturePool(pool);
    await seed(pool);

    const CommunityMember = fromMain('src/models/CommunityMember');
    const CommunityProfile = fromMain('src/models/CommunityProfile');
    const CommunityImage = fromMain('src/models/CommunityImage');
    const CommunityTimelineItem = fromMain('src/models/CommunityTimelineItem');
    const CommunityVideo = fromMain('src/models/CommunityVideo');
    const CommunityLink = fromMain('src/models/CommunityLink');
    const { withTransaction } = fromMain('src/config/database');

    await t.test('profile-only rows have no role', async () => {
      const headId = await CommunityMember.insertAccount({
        communityId: 1,
        userId: 1,
        role: 'head',
        addedBy: null
      });
      const personId = await CommunityMember.insertProfile({
        communityId: 1,
        profile: {
          displayNameTh: 'สมชาย',
          displayNameEn: 'Somchai',
          expertise: ['weaving'],
          cuAlumni: true,
          cuDetails: { faculty: { th: 'วิทย์', en: 'Science' } }
        },
        addedBy: 1
      });
      assert.ok(Number.isInteger(headId) && Number.isInteger(personId) && headId !== personId);

      for (const userId of [1, 2, 3, 4, 99]) {
        const role = await CommunityMember.findRole({ communityId: 1, userId });
        assert.equal(role, userId === 1 ? 'head' : null);
      }
      assert.deepEqual(await CommunityMember.listHeadCommunityIds({ userId: 1 }), [1]);
      await withTransaction(async (tx) => {
        const heads = await CommunityMember.lockActiveHeads({ communityId: 1 }, { tx });
        assert.deepEqual(heads, [1]);
      });
      assert.deepEqual(await CommunityMember.listHeadCommunityIds({ userId: 4 }), []);

      const members = await CommunityMember.listMembers({ communityId: 1 });
      assert.deepEqual(
        members.map((member) => [member.memberId, member.userId]),
        [
          [headId, 1],
          [personId, null]
        ]
      );
      const person = members[1];
      assert.equal(person.displayNameEn, 'Somchai');
      assert.deepEqual(person.expertise, ['weaving']);
      assert.equal(person.cuAlumni, true);
      assert.deepEqual(person.cuDetails, { faculty: { th: 'วิทย์', en: 'Science' } });
      assert.equal(person.isLeader, false);
      assert.equal(person.email, null);
    });

    await t.test('member lookup by id locks only inside a transaction', async () => {
      const [row] = (await CommunityMember.listMembers({ communityId: 1 })).slice(-1);
      await assert.rejects(
        CommunityMember.findMemberById(
          { communityId: 1, memberId: row.memberId },
          { lock: 'update' }
        ),
        /requires a transaction/
      );
      await withTransaction(async (tx) => {
        const found = await CommunityMember.findMemberById(
          { communityId: 1, memberId: row.memberId },
          { tx, lock: 'update' }
        );
        assert.equal(found.memberId, row.memberId);
        assert.equal(
          await CommunityMember.findMemberById({ communityId: 2, memberId: row.memberId }, { tx }),
          null
        );
      });
    });

    await t.test('profile rows update, link, unlink and delete by member id', async () => {
      const personId = (await CommunityMember.listMembers({ communityId: 1 }))[1].memberId;
      assert.equal(
        await CommunityMember.updateById({
          communityId: 1,
          memberId: personId,
          updates: { titleEn: 'Elder', isLeader: true, cuAlumni: null, cuDetails: null }
        }),
        true
      );
      // An undefined field is left alone, never sent to the database as a value.
      assert.equal(
        await CommunityMember.updateById({
          communityId: 1,
          memberId: personId,
          updates: { role: undefined, displayOrder: 4 }
        }),
        true
      );
      let found = await CommunityMember.findMemberById({ communityId: 1, memberId: personId });
      assert.equal(found.role, 'member');
      assert.equal(found.displayOrder, 4);
      assert.equal(found.titleEn, 'Elder');
      assert.equal(found.isLeader, true);
      assert.equal(found.cuAlumni, null);

      assert.equal(
        await CommunityMember.linkAccount({ memberId: personId, userId: 2, linkedBy: 1 }),
        true
      );
      found = await CommunityMember.findMemberById({ communityId: 1, memberId: personId });
      assert.equal(found.userId, 2);
      assert.equal(found.email, 'member@example.test');
      assert.equal(found.linkedBy, 1);
      assert.ok(found.linkedAt);
      assert.equal(await CommunityMember.findRole({ communityId: 1, userId: 2 }), 'member');
      // An already linked row is not relinked.
      assert.equal(
        await CommunityMember.linkAccount({ memberId: personId, userId: 4, linkedBy: 1 }),
        false
      );

      assert.equal(await CommunityMember.unlinkAccount(personId), true);
      found = await CommunityMember.findMemberById({ communityId: 1, memberId: personId });
      assert.equal(found.userId, null);
      assert.equal(found.linkedAt, null);
      assert.equal(await CommunityMember.findRole({ communityId: 1, userId: 2 }), null);

      assert.equal(await CommunityMember.deleteById({ communityId: 2, memberId: personId }), false);
      assert.equal(await CommunityMember.deleteById({ communityId: 1, memberId: personId }), true);
      assert.equal(
        await CommunityMember.findMemberById({ communityId: 1, memberId: personId }),
        null
      );
    });

    await t.test('public members skip hidden and inactive', async () => {
      const visible = await CommunityMember.insertProfile({
        communityId: 2,
        profile: { displayNameTh: 'เห็น', showOnGlocal: true, displayOrder: 2 },
        addedBy: 1
      });
      const leader = await CommunityMember.insertProfile({
        communityId: 2,
        profile: { displayNameTh: 'หัวหน้า', showOnGlocal: true, isLeader: true, displayOrder: 2 },
        addedBy: 1
      });
      await CommunityMember.insertProfile({
        communityId: 2,
        profile: { displayNameTh: 'ซ่อน', showOnGlocal: false, displayOrder: 1 },
        addedBy: 1
      });
      const activeAccount = await CommunityMember.insertAccount({
        communityId: 2,
        userId: 2,
        role: 'member',
        addedBy: 1
      });
      await CommunityMember.updateById({
        communityId: 2,
        memberId: activeAccount,
        updates: { showOnGlocal: true, displayNameTh: 'บัญชี', displayOrder: 0 }
      });
      const inactiveAccount = await CommunityMember.insertAccount({
        communityId: 2,
        userId: 3,
        role: 'member',
        addedBy: 1
      });
      await CommunityMember.updateById({
        communityId: 2,
        memberId: inactiveAccount,
        updates: { showOnGlocal: true, displayNameTh: 'ปิดใช้งาน', displayOrder: 0 }
      });

      assert.deepEqual(await CommunityMember.listPublicMembers({ communityIds: [] }), []);
      const shown = await CommunityMember.listPublicMembers({ communityIds: [2, 3] });
      assert.deepEqual(
        shown.map((member) => member.memberId),
        [activeAccount, visible, leader]
      );
      assert.deepEqual(
        shown.map((member) => member.isLeader),
        [false, false, true]
      );
      assert.ok(shown.every((member) => member.email === undefined));
      // listMembers still lists everyone for the managers.
      assert.equal((await CommunityMember.listMembers({ communityId: 2 })).length, 5);
    });

    await t.test(
      'a public photo needs a shown member with an absent or active account',
      async () => {
        const personImage = await CommunityImage.insert(image(1, 'person'));
        const otherImage = await CommunityImage.insert(image(1, 'person'));
        const shownId = await CommunityMember.insertProfile({
          communityId: 1,
          profile: { displayNameTh: 'โชว์', showOnGlocal: true, photoImageId: personImage },
          addedBy: 1
        });
        const hiddenId = await CommunityMember.insertProfile({
          communityId: 1,
          profile: { displayNameTh: 'ซ่อน', showOnGlocal: false, photoImageId: otherImage },
          addedBy: 1
        });
        const found = await CommunityMember.findPublicPhoto({
          communityId: 1,
          imageId: personImage
        });
        assert.equal(found.memberId, shownId);
        // The image's version, joined with the row, versions the photo URL.
        assert.deepEqual([found.photoImageId, found.photoVersion], [personImage, 1]);
        assert.equal(
          await CommunityMember.findPublicPhoto({ communityId: 1, imageId: otherImage }),
          null
        );
        assert.equal(
          await CommunityMember.findPublicPhoto({ communityId: 2, imageId: personImage }),
          null
        );
        // Linking the hidden member's row to an inactive account keeps it hidden; showing it with
        // an inactive account keeps it hidden too.
        await CommunityMember.updateById({
          communityId: 1,
          memberId: hiddenId,
          updates: { showOnGlocal: true }
        });
        assert.equal(
          (await CommunityMember.findPublicPhoto({ communityId: 1, imageId: otherImage })).memberId,
          hiddenId
        );
        await CommunityMember.linkAccount({ memberId: hiddenId, userId: 3, linkedBy: 1 });
        assert.equal(
          await CommunityMember.findPublicPhoto({ communityId: 1, imageId: otherImage }),
          null
        );
      }
    );

    await t.test('profile insert is idempotent and update rejects a stale version', async () => {
      assert.equal(await CommunityProfile.findByCommunityId(1), null);
      await CommunityProfile.insertDefault(1);
      await CommunityProfile.insertDefault(1);
      const first = await CommunityProfile.findByCommunityId(1);
      assert.equal(first.version, 1);
      assert.equal(first.glocalStatus, 'draft');
      assert.equal(first.registrationOpen, false);

      assert.equal(
        await CommunityProfile.update({
          communityId: 1,
          expectedVersion: 1,
          updates: { taglineTh: 'สโลแกน', registrationOpen: true, establishedYear: 2020 },
          updatedBy: 1
        }),
        true
      );
      const second = await CommunityProfile.findByCommunityId(1);
      assert.equal(second.version, 2);
      assert.equal(second.taglineTh, 'สโลแกน');
      assert.equal(second.registrationOpen, true);
      assert.equal(second.establishedYear, 2020);
      assert.equal(second.updatedBy, 1);

      assert.equal(
        await CommunityProfile.update({
          communityId: 1,
          expectedVersion: 1,
          updates: { taglineTh: 'stale write' },
          updatedBy: 1
        }),
        false
      );
      const after = await CommunityProfile.findByCommunityId(1);
      assert.equal(after.version, 2);
      assert.equal(after.taglineTh, 'สโลแกน');
    });

    await t.test('profile lock requires a transaction', async () => {
      await assert.rejects(
        CommunityProfile.findByCommunityId(1, { lock: 'update' }),
        /requires a transaction/
      );
      await withTransaction(async (tx) => {
        const locked = await CommunityProfile.findByCommunityId(1, { tx, lock: 'update' });
        assert.equal(locked.communityId, 1);
      });
    });

    await t.test('published profiles need an active community and a published status', async () => {
      await CommunityProfile.insertDefault(2);
      await CommunityProfile.insertDefault(3);
      assert.deepEqual(await CommunityProfile.findPublished({ limit: 10, offset: 0 }), []);
      assert.equal(await CommunityProfile.findPublishedBySlug('beta'), null);

      assert.equal(
        await CommunityProfile.setGlocal({
          communityId: 2,
          glocalStatus: 'published',
          isFeatured: true,
          glocalOrder: 1,
          actorId: 1
        }),
        true
      );
      await CommunityProfile.setGlocal({
        communityId: 1,
        glocalStatus: 'published',
        isFeatured: false,
        glocalOrder: 5,
        actorId: 1
      });
      await CommunityProfile.setGlocal({
        communityId: 3,
        glocalStatus: 'published',
        isFeatured: false,
        glocalOrder: 0,
        actorId: 1
      });

      const published = await CommunityProfile.findPublished({ limit: 10, offset: 0 });
      assert.deepEqual(
        published.map((entry) => entry.community.slug),
        ['beta', 'alpha']
      );
      assert.equal(published[0].profile.isFeatured, true);
      assert.equal(published[0].profile.publishedBy, 1);
      assert.ok(published[0].profile.publishedAt);
      assert.equal(published[0].community.nameEn, 'Beta');
      assert.deepEqual(
        (await CommunityProfile.findPublished({ limit: 1, offset: 1 })).map(
          (entry) => entry.community.slug
        ),
        ['alpha']
      );
      const bySlug = await CommunityProfile.findPublishedBySlug('alpha');
      assert.equal(bySlug.community.communityId, 1);
      assert.equal(bySlug.profile.glocalOrder, 5);
      assert.equal(await CommunityProfile.findPublishedBySlug('gamma'), null);

      await CommunityProfile.setGlocal({ communityId: 2, glocalStatus: 'draft', actorId: 1 });
      assert.equal(await CommunityProfile.findPublishedBySlug('beta'), null);
      const draft = await CommunityProfile.findByCommunityId(2);
      assert.equal(draft.glocalStatus, 'draft');
      assert.equal(draft.publishedAt, null);
      assert.equal(draft.isFeatured, true);
    });

    await t.test('images insert, list and reorder the gallery densely', async () => {
      const cover = await CommunityImage.insert(image(1, 'cover'));
      const ids = [];
      for (const position of [1, 2, 3]) {
        ids.push(
          await CommunityImage.insert(image(1, 'gallery', { displayPosition: position * 10 }))
        );
      }
      assert.equal(await CommunityImage.countGallery(1), 3);
      assert.equal(await CommunityImage.nextGalleryPosition(1), 31);
      assert.equal(await CommunityImage.nextGalleryPosition(2), 1);

      const found = await CommunityImage.findById({ communityId: 1, imageId: cover });
      assert.equal(found.role, 'cover');
      assert.equal(found.mimetype, 'image/jpeg');
      assert.equal(found.size, 1234);
      assert.equal(found.version, 1);
      assert.equal(await CommunityImage.findById({ communityId: 2, imageId: cover }), null);

      await CommunityImage.reorderGallery({ communityId: 1, imageIds: [ids[2], ids[0], ids[1]] });
      const gallery = await CommunityImage.listGallery(1);
      assert.deepEqual(
        gallery.map((entry) => [entry.imageId, entry.displayPosition]),
        [
          [ids[2], 1],
          [ids[0], 2],
          [ids[1], 3]
        ]
      );
      assert.equal(await CommunityImage.nextGalleryPosition(1), 4);
      assert.ok((await CommunityImage.listForCommunity(1)).length >= 4);

      assert.equal(
        await CommunityImage.updateAlt({
          communityId: 1,
          imageId: ids[0],
          altTh: 'ภาพ',
          altEn: 'Picture'
        }),
        true
      );
      const alt = await CommunityImage.findById({ communityId: 1, imageId: ids[0] });
      assert.equal(alt.altTh, 'ภาพ');
      assert.equal(alt.altEn, 'Picture');

      assert.equal(await CommunityImage.deleteById({ communityId: 2, imageId: ids[0] }), false);
      assert.equal(await CommunityImage.deleteById({ communityId: 1, imageId: ids[0] }), true);
      assert.equal(await CommunityImage.countGallery(1), 2);
    });

    await t.test('cover lookup is batched', async () => {
      await CommunityImage.insert(image(2, 'cover'));
      let statements = 0;
      const original = pool.execute;
      pool.execute = function counted(...args) {
        statements += 1;
        return original.apply(this, args);
      };
      let covers;
      try {
        covers = await CommunityImage.findCover([1, 2, 3]);
        assert.deepEqual(await CommunityImage.findCover([]), []);
      } finally {
        pool.execute = original;
      }
      assert.equal(statements, 1);
      assert.deepEqual(covers.map((cover) => cover.communityId).sort(), [1, 2]);
      assert.ok(covers.every((cover) => cover.role === 'cover' && cover.relativePath));
    });

    for (const [name, Model, makeFields, updated] of [
      [
        'timeline items',
        () => CommunityTimelineItem,
        (n) => ({ periodLabel: String(2020 + n), titleTh: `หัวข้อ ${n}`, titleEn: `Title ${n}` }),
        { periodLabel: '1999', descriptionEn: 'Later', imageId: null }
      ],
      [
        'videos',
        () => CommunityVideo,
        (n) => ({ videoKey: `abcdefghij${n}`, titleTh: `วิดีโอ ${n}` }),
        { titleEn: 'Renamed' }
      ],
      [
        'links',
        () => CommunityLink,
        (n) => ({ kind: 'website', value: `https://example.test/${n}`, isPublic: n !== 2 }),
        { labelEn: 'Site', isPublic: true }
      ]
    ]) {
      await t.test(`${name} append, update, reorder densely and delete`, async () => {
        const Items = Model();
        const created = [];
        for (const n of [1, 2, 3]) {
          created.push(await Items.insert({ communityId: 1, ...makeFields(n) }));
        }
        let listed = await Items.list(1);
        assert.deepEqual(
          listed.map((item) => [item.id, item.displayPosition]),
          created.map((id, index) => [id, index + 1])
        );
        assert.deepEqual(await Items.list(2), []);

        await Items.reorder({ communityId: 1, ids: [created[1], created[2], created[0]] });
        listed = await Items.list(1);
        assert.deepEqual(
          listed.map((item) => [item.id, item.displayPosition]),
          [
            [created[1], 1],
            [created[2], 2],
            [created[0], 3]
          ]
        );

        assert.equal(
          await Items.update({ communityId: 1, id: created[0], updates: updated }),
          true
        );
        assert.equal(
          await Items.update({ communityId: 2, id: created[0], updates: updated }),
          false
        );
        const found = await Items.findById({ communityId: 1, id: created[0] });
        for (const [key, value] of Object.entries(updated)) assert.equal(found[key], value);
        assert.equal(await Items.findById({ communityId: 2, id: created[0] }), null);

        assert.equal(await Items.deleteById({ communityId: 2, id: created[0] }), false);
        assert.equal(await Items.deleteById({ communityId: 1, id: created[0] }), true);
        const next = await Items.insert({ communityId: 1, ...makeFields(4) });
        const last = (await Items.list(1)).at(-1);
        assert.equal(last.id, next);
        assert.equal(last.displayPosition, 3);
      });
    }

    await t.test('links hide private entries from public listings', async () => {
      const privateId = await CommunityLink.insert({
        communityId: 1,
        kind: 'phone',
        value: '0812345678',
        isPublic: false
      });
      const publicIds = (await CommunityLink.list(1, { publicOnly: true })).map((link) => link.id);
      assert.ok(!publicIds.includes(privateId));
      assert.ok((await CommunityLink.list(1)).some((link) => link.id === privateId));
    });

    await t.test('timeline and video image references stay within the community', async () => {
      const own = await CommunityImage.insert(image(1, 'timeline'));
      const foreign = await CommunityImage.insert(image(2, 'timeline'));
      const itemId = await CommunityTimelineItem.insert({
        communityId: 1,
        periodLabel: '2024',
        titleTh: 'เหตุการณ์',
        imageId: own
      });
      assert.equal(
        (await CommunityTimelineItem.findById({ communityId: 1, id: itemId })).imageId,
        own
      );
      await assert.rejects(
        CommunityTimelineItem.update({ communityId: 1, id: itemId, updates: { imageId: foreign } }),
        { code: 'ER_NO_REFERENCED_ROW_2' }
      );
    });
  }
);
