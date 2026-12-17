jest.mock('../models/Community', () => ({
  findById: jest.fn(),
  findBySlug: jest.fn(),
  lockForShare: jest.fn()
}));
jest.mock('../models/CommunityMember', () => ({
  findRole: jest.fn(),
  listHeadCommunityIds: jest.fn()
}));

const Community = require('../models/Community');
const CommunityMember = require('../models/CommunityMember');
const Access = require('./CommunityAccessService');

const tx = { execute: jest.fn() };
const product = { ownerId: 1, communityId: 10 };
const event = { organizerId: 1, communityId: 10 };
const activeCommunity = { communityId: 10, slug: 'hmong-nan-khun-sathan', status: 'active' };

beforeEach(() => {
  jest.clearAllMocks();
});

const matrix = [
  ['admin', { userId: 9, role: 'admin' }, null, true],
  ['creator', { userId: 1, role: 'user' }, null, true],
  ['head of the community', { userId: 4, role: 'user' }, 'head', true],
  ['member of the community', { userId: 6, role: 'user' }, 'member', false],
  ['outsider', { userId: 2, role: 'user' }, null, false]
];

describe.each(matrix)('canManageProduct for the %s', (name, actor, role, expected) => {
  test(`returns ${expected}`, async () => {
    CommunityMember.findRole.mockResolvedValue(role);
    await expect(Access.canManageProduct({ actor, product }, { tx })).resolves.toBe(expected);
  });
});

describe.each(matrix)('canManageEvent for the %s', (name, actor, role, expected) => {
  test(`returns ${expected}`, async () => {
    CommunityMember.findRole.mockResolvedValue(role);
    await expect(Access.canManageEvent({ actor, event }, { tx })).resolves.toBe(expected);
  });
});

test('canManageProduct passes { tx, lock } to findRole', async () => {
  CommunityMember.findRole.mockResolvedValue('head');
  await Access.canManageProduct(
    { actor: { userId: 4, role: 'user' }, product },
    { tx, lock: 'share' }
  );
  expect(CommunityMember.findRole).toHaveBeenCalledWith(
    { communityId: 10, userId: 4 },
    { tx, lock: 'share' }
  );
});

test('a product without a community never asks for a role', async () => {
  await expect(
    Access.canManageProduct(
      { actor: { userId: 4, role: 'user' }, product: { ownerId: 1, communityId: null } },
      { tx }
    )
  ).resolves.toBe(false);
  expect(CommunityMember.findRole).not.toHaveBeenCalled();
});

test('an event without an organizer is not managed by an anonymous match', async () => {
  CommunityMember.findRole.mockResolvedValue(null);
  await expect(
    Access.canManageEvent(
      { actor: { userId: 4, role: 'user' }, event: { organizerId: null, communityId: null } },
      { tx }
    )
  ).resolves.toBe(false);
});

test('assertCanManageProduct rejects with FORBIDDEN', async () => {
  CommunityMember.findRole.mockResolvedValue('member');
  await expect(
    Access.assertCanManageProduct({ actor: { userId: 6, role: 'user' }, product }, { tx })
  ).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'Product not found or access denied' });
});

test('assertCanManageEvent rejects with FORBIDDEN', async () => {
  CommunityMember.findRole.mockResolvedValue(null);
  await expect(
    Access.assertCanManageEvent({ actor: { userId: 2, role: 'user' }, event }, { tx })
  ).rejects.toMatchObject({
    code: 'FORBIDDEN',
    message: 'User does not have permission to access this event'
  });
});

test('isProductCreatorOrHead is false for an admin who is neither', async () => {
  CommunityMember.findRole.mockResolvedValue(null);
  await expect(
    Access.isProductCreatorOrHead({ actor: { userId: 9, role: 'admin' }, product }, { tx })
  ).resolves.toBe(false);
});

test('isProductCreatorOrHead is true for the creator and for a head', async () => {
  await expect(
    Access.isProductCreatorOrHead({ actor: { userId: 1, role: 'user' }, product }, { tx })
  ).resolves.toBe(true);
  CommunityMember.findRole.mockResolvedValue('head');
  await expect(
    Access.isProductCreatorOrHead({ actor: { userId: 4, role: 'user' }, product }, { tx })
  ).resolves.toBe(true);
});

test('isProductManager decides from the given head community ids without queries', () => {
  const headCommunityIds = new Set([10]);
  const actor = { userId: 4, role: 'user' };
  expect(Access.isProductManager({ actor, product, headCommunityIds })).toBe(true);
  expect(
    Access.isProductManager({
      actor,
      product: { ownerId: 1, communityId: 11 },
      headCommunityIds
    })
  ).toBe(false);
  expect(CommunityMember.findRole).not.toHaveBeenCalled();
});

test('listHeadCommunityIds returns a set for the actor', async () => {
  CommunityMember.listHeadCommunityIds.mockResolvedValue([10, 12]);
  const ids = await Access.listHeadCommunityIds({ actor: { id: 4, role: 'user' } }, { tx });
  expect(ids).toEqual(new Set([10, 12]));
  expect(CommunityMember.listHeadCommunityIds).toHaveBeenCalledWith({ userId: 4 }, { tx });
});

describe('assertCanUseCommunity', () => {
  const member = { userId: 6, role: 'user' };

  test('rejects an unknown community with NOT_FOUND', async () => {
    Community.lockForShare.mockResolvedValue(null);
    await expect(
      Access.assertCanUseCommunity(
        { actor: member, communityId: 99, requiredRole: 'member' },
        { tx }
      )
    ).rejects.toMatchObject({ code: 'NOT_FOUND', message: 'Community not found' });
    expect(Community.lockForShare).toHaveBeenCalledWith(99, { tx });
  });

  test('rejects an archived community with CONFLICT, even for an admin', async () => {
    Community.lockForShare.mockResolvedValue({ ...activeCommunity, status: 'archived' });
    await expect(
      Access.assertCanUseCommunity(
        { actor: { userId: 9, role: 'admin' }, communityId: 10, requiredRole: 'head' },
        { tx }
      )
    ).rejects.toMatchObject({ code: 'CONFLICT', message: 'Community is archived' });
  });

  test('accepts a member when membership is required', async () => {
    Community.lockForShare.mockResolvedValue(activeCommunity);
    CommunityMember.findRole.mockResolvedValue('member');
    await expect(
      Access.assertCanUseCommunity(
        { actor: member, communityId: 10, requiredRole: 'member' },
        { tx }
      )
    ).resolves.toEqual(activeCommunity);
    expect(CommunityMember.findRole).toHaveBeenCalledWith(
      { communityId: 10, userId: 6 },
      { tx, lock: 'share' }
    );
  });

  test('rejects a member when a head is required', async () => {
    Community.lockForShare.mockResolvedValue(activeCommunity);
    CommunityMember.findRole.mockResolvedValue('member');
    await expect(
      Access.assertCanUseCommunity({ actor: member, communityId: 10, requiredRole: 'head' }, { tx })
    ).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'Not allowed in this community' });
  });

  test('accepts a head when a head is required', async () => {
    Community.lockForShare.mockResolvedValue(activeCommunity);
    CommunityMember.findRole.mockResolvedValue('head');
    await expect(
      Access.assertCanUseCommunity(
        { actor: { userId: 4, role: 'user' }, communityId: 10, requiredRole: 'head' },
        { tx }
      )
    ).resolves.toEqual(activeCommunity);
  });

  test('rejects an outsider', async () => {
    Community.lockForShare.mockResolvedValue(activeCommunity);
    CommunityMember.findRole.mockResolvedValue(null);
    await expect(
      Access.assertCanUseCommunity(
        { actor: { userId: 2, role: 'user' }, communityId: 10, requiredRole: 'member' },
        { tx }
      )
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  test('accepts an admin without a membership lookup', async () => {
    Community.lockForShare.mockResolvedValue(activeCommunity);
    await expect(
      Access.assertCanUseCommunity(
        { actor: { userId: 9, role: 'admin' }, communityId: 10, requiredRole: 'head' },
        { tx }
      )
    ).resolves.toEqual(activeCommunity);
    expect(CommunityMember.findRole).not.toHaveBeenCalled();
  });
});

describe('assertCanEditProfile', () => {
  const archived = { ...activeCommunity, status: 'archived' };
  const adminActor = { userId: 9, role: 'admin' };
  const headActor = { userId: 4, role: 'user' };

  test('rejects an unknown community with NOT_FOUND', async () => {
    Community.lockForShare.mockResolvedValue(null);
    await expect(
      Access.assertCanEditProfile({ actor: adminActor, communityId: 99 }, { tx })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  test('an admin edits an active or an archived community without a role lookup', async () => {
    CommunityMember.findRole.mockClear();
    Community.lockForShare.mockResolvedValue(activeCommunity);
    await expect(
      Access.assertCanEditProfile({ actor: adminActor, communityId: 10 }, { tx })
    ).resolves.toEqual(activeCommunity);
    Community.lockForShare.mockResolvedValue(archived);
    await expect(
      Access.assertCanEditProfile({ actor: adminActor, communityId: 10 }, { tx })
    ).resolves.toEqual(archived);
    expect(CommunityMember.findRole).not.toHaveBeenCalled();
  });

  test('a head edits an active community, with the member row locked for share', async () => {
    Community.lockForShare.mockResolvedValue(activeCommunity);
    CommunityMember.findRole.mockResolvedValue('head');
    await expect(
      Access.assertCanEditProfile({ actor: headActor, communityId: 10 }, { tx })
    ).resolves.toEqual(activeCommunity);
    expect(CommunityMember.findRole).toHaveBeenCalledWith(
      { communityId: 10, userId: 4 },
      { tx, lock: 'share' }
    );
  });

  test('a head of an archived community gets CONFLICT', async () => {
    Community.lockForShare.mockResolvedValue(archived);
    CommunityMember.findRole.mockResolvedValue('head');
    await expect(
      Access.assertCanEditProfile({ actor: headActor, communityId: 10 }, { tx })
    ).rejects.toMatchObject({ code: 'CONFLICT', message: 'Community is archived' });
  });

  test('a plain member and an outsider get FORBIDDEN, even on an archived community', async () => {
    for (const role of ['member', null]) {
      for (const community of [activeCommunity, archived]) {
        Community.lockForShare.mockResolvedValue(community);
        CommunityMember.findRole.mockResolvedValue(role);
        await expect(
          Access.assertCanEditProfile(
            { actor: { userId: 6, role: 'user' }, communityId: 10 },
            { tx }
          )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      }
    }
  });
});
