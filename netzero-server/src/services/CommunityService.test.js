jest.mock('../models/Community', () => ({
  findById: jest.fn(),
  findBySlug: jest.fn(),
  findAll: jest.fn(),
  findAllWithHeadCounts: jest.fn(),
  insert: jest.fn(),
  updateById: jest.fn(),
  lockForShare: jest.fn()
}));
jest.mock('../models/CommunityMember', () => ({
  findRole: jest.fn(),
  listHeadCommunityIds: jest.fn(),
  listForUser: jest.fn(),
  listMembers: jest.fn(),
  listPublicMembers: jest.fn(),
  findMember: jest.fn(),
  insert: jest.fn(),
  updateByKey: jest.fn(),
  deleteByKey: jest.fn(),
  lockActiveHeads: jest.fn()
}));
jest.mock('../models/User', () => ({ findByEmail: jest.fn() }));
jest.mock('../config/database', () => ({ withTransaction: jest.fn() }));

const Community = require('../models/Community');
const CommunityMember = require('../models/CommunityMember');
const User = require('../models/User');
const { withTransaction } = require('../config/database');
const Service = require('./CommunityService');

const tx = { execute: jest.fn() };
const head = { userId: 4, role: 'seller' };
const member = { userId: 6, role: 'user' };
const admin = { userId: 3, role: 'admin' };
const activeCommunity = { communityId: 1, slug: 'hmong-nan-khun-sathan', status: 'active' };
const memberRow = (userId, role) => ({
  communityId: 1,
  userId,
  role,
  showOnGlocal: false,
  firstName: 'First',
  lastName: 'Last',
  email: `user${userId}@example.test`,
  isActive: true
});

beforeEach(() => {
  jest.clearAllMocks();
  withTransaction.mockImplementation((operation) => operation(tx));
  Community.findById.mockResolvedValue(activeCommunity);
  Community.lockForShare.mockResolvedValue(activeCommunity);
  CommunityMember.lockActiveHeads.mockResolvedValue([4]);
  CommunityMember.findMember.mockImplementation(async ({ userId }) =>
    memberRow(userId, userId === 4 || userId === 5 ? 'head' : 'member')
  );
  CommunityMember.updateByKey.mockResolvedValue(true);
  CommunityMember.deleteByKey.mockResolvedValue(true);
  CommunityMember.findRole.mockResolvedValue(null);
});

test('self may only hide themselves', async () => {
  await Service.updateMember({
    actor: member,
    communityId: 1,
    userId: 6,
    updates: { showOnGlocal: false }
  });
  expect(CommunityMember.updateByKey).toHaveBeenCalledWith(
    { communityId: 1, userId: 6, updates: { showOnGlocal: false } },
    { tx }
  );
  for (const updates of [{ displayOrder: 2 }, { showOnGlocal: true }]) {
    await expect(
      Service.updateMember({
        actor: member,
        communityId: 1,
        userId: 6,
        updates,
        hasMemberAgreed: true
      })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  }
  await expect(
    Service.updateMember({
      actor: member,
      communityId: 1,
      userId: 7,
      updates: { showOnGlocal: false }
    })
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
});

test('showing a member requires agreement and records consent', async () => {
  await expect(
    Service.updateMember({
      actor: head,
      communityId: 1,
      userId: 6,
      updates: { showOnGlocal: true }
    })
  ).rejects.toMatchObject({ code: 'VALIDATION' });
  expect(CommunityMember.updateByKey).not.toHaveBeenCalled();
  await Service.updateMember({
    actor: head,
    communityId: 1,
    userId: 6,
    updates: { showOnGlocal: true },
    hasMemberAgreed: true
  });
  expect(CommunityMember.updateByKey).toHaveBeenCalledWith(
    {
      communityId: 1,
      userId: 6,
      updates: { showOnGlocal: true, glocalConsentBy: 4, glocalConsentAt: expect.any(Date) }
    },
    { tx }
  );
});

test('the last head cannot be demoted or leave', async () => {
  await expect(
    Service.updateMember({ actor: head, communityId: 1, userId: 4, updates: { role: 'member' } })
  ).rejects.toMatchObject({ code: 'CONFLICT', message: 'A community must keep at least one head' });
  await expect(
    Service.removeMember({ actor: head, communityId: 1, userId: 4 })
  ).rejects.toMatchObject({ code: 'CONFLICT' });
  expect(CommunityMember.updateByKey).not.toHaveBeenCalled();
  expect(CommunityMember.deleteByKey).not.toHaveBeenCalled();
  CommunityMember.lockActiveHeads.mockResolvedValue([4, 5]);
  await Service.updateMember({
    actor: head,
    communityId: 1,
    userId: 4,
    updates: { role: 'member' }
  });
  expect(CommunityMember.updateByKey).toHaveBeenCalled();
});

test('heads are locked before the target member', async () => {
  await Service.updateMember({
    actor: head,
    communityId: 1,
    userId: 6,
    updates: { displayOrder: 3 }
  });
  expect(CommunityMember.lockActiveHeads).toHaveBeenCalledWith({ communityId: 1 }, { tx });
  expect(CommunityMember.findMember).toHaveBeenCalledWith(
    { communityId: 1, userId: 6 },
    { tx, lock: 'update' }
  );
  expect(CommunityMember.lockActiveHeads.mock.invocationCallOrder[0]).toBeLessThan(
    CommunityMember.findMember.mock.invocationCallOrder[0]
  );
});

test('an admin may remove the last head', async () => {
  await Service.removeMember({ actor: admin, communityId: 1, userId: 4 });
  expect(CommunityMember.deleteByKey).toHaveBeenCalledWith({ communityId: 1, userId: 4 }, { tx });
});

test('a member may leave', async () => {
  await Service.removeMember({ actor: member, communityId: 1, userId: 6 });
  expect(CommunityMember.deleteByKey).toHaveBeenCalledWith({ communityId: 1, userId: 6 }, { tx });
});

test('archived communities refuse members', async () => {
  Community.lockForShare.mockResolvedValue({ ...activeCommunity, status: 'archived' });
  await expect(
    Service.addMember({
      actor: head,
      communityId: 1,
      data: { email: 'new@example.test', role: 'member' }
    })
  ).rejects.toMatchObject({ code: 'CONFLICT', message: 'Community is archived' });
  expect(User.findByEmail).not.toHaveBeenCalled();
});

test('adding an unknown account is not found and a duplicate conflicts', async () => {
  CommunityMember.findRole.mockResolvedValue('head');
  User.findByEmail.mockResolvedValue(null);
  const add = () =>
    Service.addMember({
      actor: head,
      communityId: 1,
      data: { email: 'new@example.test', role: 'member' }
    });
  await expect(add()).rejects.toMatchObject({ code: 'NOT_FOUND', message: 'Account not found' });
  User.findByEmail.mockResolvedValue({ userId: 9, isActive: true });
  CommunityMember.insert.mockRejectedValue(
    Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' })
  );
  await expect(add()).rejects.toMatchObject({ code: 'CONFLICT', message: 'Already a member' });
});

test('adding a member records who added them', async () => {
  CommunityMember.findRole.mockResolvedValue('head');
  User.findByEmail.mockResolvedValue({ userId: 9, isActive: true });
  CommunityMember.insert.mockResolvedValue();
  await Service.addMember({
    actor: head,
    communityId: 1,
    data: { email: 'new@example.test', role: 'member' }
  });
  expect(User.findByEmail).toHaveBeenCalledWith('new@example.test', { tx });
  expect(CommunityMember.insert).toHaveBeenCalledWith(
    { communityId: 1, userId: 9, role: 'member', addedBy: 4 },
    { tx }
  );
});

test('heads never see email; admins do', async () => {
  CommunityMember.listMembers.mockResolvedValue([memberRow(6, 'member')]);
  CommunityMember.findRole.mockResolvedValue('head');
  const forHead = await Service.listMembers({ actor: head, communityId: 1 });
  expect(forHead[0]).not.toHaveProperty('email');
  const forAdmin = await Service.listMembers({ actor: admin, communityId: 1 });
  expect(forAdmin[0].email).toBe('user6@example.test');
  CommunityMember.findRole.mockResolvedValue('member');
  await expect(Service.listMembers({ actor: member, communityId: 1 })).rejects.toMatchObject({
    code: 'FORBIDDEN'
  });
});

test('listCommunities attaches public members in one query', async () => {
  Community.findAll.mockResolvedValue([
    { communityId: 1, slug: 'a' },
    { communityId: 2, slug: 'b' }
  ]);
  CommunityMember.listPublicMembers.mockResolvedValue([
    { communityId: 2, userId: 9, role: 'member' }
  ]);
  const communities = await Service.listCommunities({ page: {} });
  expect(Community.findAll).toHaveBeenCalledWith({ status: 'active', limit: 50, offset: 0 });
  expect(CommunityMember.listPublicMembers).toHaveBeenCalledTimes(1);
  expect(CommunityMember.listPublicMembers).toHaveBeenCalledWith({ communityIds: [1, 2] });
  expect(communities.map((community) => community.members.length)).toEqual([0, 1]);
});

test('an archived community is not found by slug', async () => {
  Community.findBySlug.mockResolvedValue({ ...activeCommunity, status: 'archived' });
  await expect(Service.getCommunityBySlug({ slug: 'hmong-nan-khun-sathan' })).rejects.toMatchObject(
    {
      code: 'NOT_FOUND'
    }
  );
});

test('listAllCommunities returns every status with active head counts', async () => {
  Community.findAllWithHeadCounts.mockResolvedValue([
    { communityId: 1, status: 'active', activeHeadCount: 1 },
    { communityId: 2, status: 'archived', activeHeadCount: 0 }
  ]);
  const communities = await Service.listAllCommunities({ page: { limit: 500 } });
  expect(Community.findAllWithHeadCounts).toHaveBeenCalledWith({ limit: 100, offset: 0 });
  expect(communities.map((community) => community.activeHeadCount)).toEqual([1, 0]);
});
