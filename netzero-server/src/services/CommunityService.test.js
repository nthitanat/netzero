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
  findMemberById: jest.fn(),
  insertAccount: jest.fn(),
  insertProfile: jest.fn(),
  updateById: jest.fn(),
  deleteById: jest.fn(),
  linkAccount: jest.fn(),
  unlinkAccount: jest.fn(),
  lockActiveHeads: jest.fn()
}));
jest.mock('../models/CommunityImage', () => ({
  insert: jest.fn(),
  replaceFile: jest.fn(),
  findById: jest.fn(),
  deleteById: jest.fn()
}));
jest.mock('../models/User', () => ({ findByEmail: jest.fn() }));
jest.mock('../config/database', () => ({ withTransaction: jest.fn() }));
jest.mock('../adapters/communityImageStorage', () => ({
  commitUpload: jest.fn(),
  discardStoredImage: jest.fn(),
  discardUploads: jest.fn(),
  resolveStoragePath: jest.fn((relativePath) => `/uploads/${relativePath}`)
}));
jest.mock('./ImageRetirementService', () => ({
  recordImageRetirement: jest.fn()
}));

const config = require('../config/env');
const Community = require('../models/Community');
const CommunityMember = require('../models/CommunityMember');
const CommunityImage = require('../models/CommunityImage');
const User = require('../models/User');
const imageStorage = require('../adapters/communityImageStorage');
const { recordImageRetirement } = require('./ImageRetirementService');
const { withTransaction } = require('../config/database');
const Service = require('./CommunityService');

const tx = { execute: jest.fn() };
const head = { userId: 4, role: 'seller' };
const otherHead = { userId: 5, role: 'seller' };
const member = { userId: 6, role: 'user' };
const admin = { userId: 3, role: 'admin' };
const activeCommunity = {
  communityId: 1,
  slug: 'hmong-nan-khun-sathan',
  status: 'active'
};
const names = { displayNameTh: 'ชื่อ', displayNameEn: 'Name' };
// Rows of community 1: 14 and 15 are heads (users 4 and 5), 16 is a member (user 6), 17 has no
// account, 18 is linked to user 9 and has no display name, 19 has a photo.
const rows = {
  14: { userId: 4, role: 'head', ...names },
  15: { userId: 5, role: 'head', ...names },
  16: { userId: 6, role: 'member', ...names },
  17: { userId: null, role: 'member', ...names },
  18: { userId: 9, role: 'member', displayNameTh: null, displayNameEn: null },
  19: { userId: null, role: 'member', ...names, photoImageId: 70 }
};
const memberRow = (memberId, overrides = {}) => ({
  memberId,
  communityId: 1,
  role: 'member',
  isLeader: false,
  showOnGlocal: false,
  glocalConsentBy: null,
  glocalConsentAt: null,
  displayNameTh: null,
  displayNameEn: null,
  photoImageId: null,
  photoVersion: null,
  firstName: 'First',
  lastName: 'Last',
  email: `member${memberId}@example.test`,
  isActive: true,
  ...rows[memberId],
  ...overrides
});
const plainImage = {
  imageId: 70,
  communityId: 1,
  role: 'person',
  relativePath: 'communities/1/person/person_old.jpg'
};
const file = { path: '/uploads/staging/x.upload', mimetype: 'image/png' };

beforeEach(() => {
  jest.resetAllMocks();
  imageStorage.resolveStoragePath.mockImplementation((relativePath) => `/uploads/${relativePath}`);
  config.communityImages.uploadsEnabled = true;
  config.communityImages.retirementEnabled = true;
  withTransaction.mockImplementation((operation) => operation(tx));
  Community.findById.mockResolvedValue(activeCommunity);
  Community.lockForShare.mockResolvedValue(activeCommunity);
  CommunityMember.lockActiveHeads.mockResolvedValue([4]);
  CommunityMember.findMemberById.mockImplementation(async ({ memberId }) =>
    rows[memberId] ? memberRow(memberId) : null
  );
  CommunityMember.findMember.mockResolvedValue(null);
  CommunityMember.updateById.mockResolvedValue(true);
  CommunityMember.deleteById.mockResolvedValue(true);
  CommunityMember.linkAccount.mockResolvedValue(true);
  CommunityMember.unlinkAccount.mockResolvedValue(true);
  CommunityMember.insertAccount.mockResolvedValue(20);
  CommunityMember.insertProfile.mockResolvedValue(21);
  CommunityMember.findRole.mockResolvedValue(null);
  CommunityImage.findById.mockImplementation(async ({ imageId }) =>
    imageId === 70 ? plainImage : { imageId, communityId: 1, role: 'person', relativePath: 'x', version: 1 }
  );
  CommunityImage.insert.mockResolvedValue(71);
  CommunityImage.deleteById.mockResolvedValue(true);
  imageStorage.commitUpload.mockResolvedValue({
    filename: 'person_new.jpg',
    storagePath: 'communities/1/person/person_new.jpg',
    mimetype: 'image/jpeg',
    size: 10,
    width: 4,
    height: 3
  });
  imageStorage.discardUploads.mockResolvedValue();
  imageStorage.discardStoredImage.mockResolvedValue();
});

describe('updating members', () => {
  test('self may only hide themselves', async () => {
    await Service.updateMember({
      actor: member,
      communityId: 1,
      memberId: 16,
      updates: { showOnGlocal: false }
    });
    expect(CommunityMember.updateById).toHaveBeenCalledWith(
      { communityId: 1, memberId: 16, updates: { showOnGlocal: false } },
      { tx }
    );
    for (const updates of [{ displayOrder: 2 }, { showOnGlocal: true }]) {
      await expect(
        Service.updateMember({
          actor: member,
          communityId: 1,
          memberId: 16,
          updates,
          hasMemberAgreed: true
        })
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    }
    // Another person's row, and a row with no account, are never "self".
    for (const memberId of [15, 17]) {
      await expect(
        Service.updateMember({
          actor: member,
          communityId: 1,
          memberId,
          updates: { showOnGlocal: false }
        })
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    }
  });

  test('showing a member requires agreement and records consent', async () => {
    await expect(
      Service.updateMember({
        actor: head,
        communityId: 1,
        memberId: 16,
        updates: { showOnGlocal: true }
      })
    ).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(CommunityMember.updateById).not.toHaveBeenCalled();
    await Service.updateMember({
      actor: head,
      communityId: 1,
      memberId: 16,
      updates: { showOnGlocal: true },
      hasMemberAgreed: true
    });
    expect(CommunityMember.updateById).toHaveBeenCalledWith(
      {
        communityId: 1,
        memberId: 16,
        updates: {
          showOnGlocal: true,
          glocalConsentBy: 4,
          glocalConsentAt: expect.any(Date)
        }
      },
      { tx }
    );
  });

  test('the last head cannot be demoted or leave', async () => {
    await expect(
      Service.updateMember({
        actor: head,
        communityId: 1,
        memberId: 14,
        updates: { role: 'member' }
      })
    ).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'A community must keep at least one head'
    });
    await expect(
      Service.removeMember({ actor: head, communityId: 1, memberId: 14 })
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(CommunityMember.updateById).not.toHaveBeenCalled();
    expect(CommunityMember.deleteById).not.toHaveBeenCalled();
    CommunityMember.lockActiveHeads.mockResolvedValue([4, 5]);
    await Service.updateMember({
      actor: head,
      communityId: 1,
      memberId: 14,
      updates: { role: 'member' }
    });
    expect(CommunityMember.updateById).toHaveBeenCalled();
  });

  test('the community, the heads and then the target row are locked in that order', async () => {
    await Service.updateMember({
      actor: head,
      communityId: 1,
      memberId: 16,
      updates: { displayOrder: 3 }
    });
    expect(CommunityMember.lockActiveHeads).toHaveBeenCalledWith({ communityId: 1 }, { tx });
    expect(CommunityMember.findMemberById).toHaveBeenCalledWith(
      { communityId: 1, memberId: 16 },
      { tx, lock: 'update' }
    );
    const order = (mock) => mock.mock.invocationCallOrder[0];
    expect(order(Community.lockForShare)).toBeLessThan(order(CommunityMember.lockActiveHeads));
    expect(order(CommunityMember.lockActiveHeads)).toBeLessThan(
      order(CommunityMember.findMemberById)
    );
  });

  test('a member of another community, or a missing one, is not found', async () => {
    await expect(
      Service.updateMember({
        actor: head,
        communityId: 1,
        memberId: 999,
        updates: { displayOrder: 1 }
      })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  test('a row without an account cannot become a head or lose every display name', async () => {
    await expect(
      Service.updateMember({
        actor: head,
        communityId: 1,
        memberId: 17,
        updates: { role: 'head' }
      })
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(
      Service.updateMember({
        actor: head,
        communityId: 1,
        memberId: 17,
        updates: { displayNameTh: '', displayNameEn: '  ' }
      })
    ).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(CommunityMember.updateById).not.toHaveBeenCalled();
    await Service.updateMember({
      actor: head,
      communityId: 1,
      memberId: 17,
      updates: { displayNameTh: '', occupationTh: 'ช่าง' }
    });
    expect(CommunityMember.updateById).toHaveBeenCalledWith(
      {
        communityId: 1,
        memberId: 17,
        updates: { displayNameTh: null, occupationTh: 'ช่าง' }
      },
      { tx }
    );
  });

  test('a linked row may drop its display names', async () => {
    await Service.updateMember({
      actor: head,
      communityId: 1,
      memberId: 16,
      updates: { displayNameTh: null, displayNameEn: null }
    });
    expect(CommunityMember.updateById).toHaveBeenCalled();
  });

  test('archived communities refuse heads but not an admin or a self-hide', async () => {
    Community.lockForShare.mockResolvedValue({
      ...activeCommunity,
      status: 'archived'
    });
    await expect(
      Service.updateMember({
        actor: head,
        communityId: 1,
        memberId: 16,
        updates: { displayOrder: 1 }
      })
    ).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'Community is archived'
    });
    await expect(
      Service.removeMember({ actor: head, communityId: 1, memberId: 16 })
    ).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'Community is archived'
    });
    expect(CommunityMember.updateById).not.toHaveBeenCalled();
    await Service.updateMember({
      actor: admin,
      communityId: 1,
      memberId: 16,
      updates: { displayOrder: 1 }
    });
    await Service.updateMember({
      actor: member,
      communityId: 1,
      memberId: 16,
      updates: { showOnGlocal: false }
    });
    expect(CommunityMember.updateById).toHaveBeenCalledTimes(2);
  });
});

describe('removing members', () => {
  test('an admin may remove the last head', async () => {
    await Service.removeMember({ actor: admin, communityId: 1, memberId: 14 });
    expect(CommunityMember.deleteById).toHaveBeenCalledWith(
      { communityId: 1, memberId: 14 },
      { tx }
    );
  });

  test('a member may leave and a stranger may not remove', async () => {
    await Service.removeMember({ actor: member, communityId: 1, memberId: 16 });
    expect(CommunityMember.deleteById).toHaveBeenCalledWith(
      { communityId: 1, memberId: 16 },
      { tx }
    );
    await expect(
      Service.removeMember({ actor: member, communityId: 1, memberId: 17 })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  test('removing a member retires their photo in the same transaction', async () => {
    await Service.removeMember({ actor: head, communityId: 1, memberId: 19 });
    expect(CommunityMember.deleteById).toHaveBeenCalledWith(
      { communityId: 1, memberId: 19 },
      { tx }
    );
    expect(CommunityImage.deleteById).toHaveBeenCalledWith({ communityId: 1, imageId: 70 }, { tx });
    expect(recordImageRetirement).toHaveBeenCalledWith(
      {
        resource: 'community',
        resourceId: 1,
        relativePath: plainImage.relativePath
      },
      { tx }
    );
    expect(CommunityMember.deleteById.mock.invocationCallOrder[0]).toBeLessThan(
      CommunityImage.deleteById.mock.invocationCallOrder[0]
    );
  });

  test('nothing is retired while retirement is off', async () => {
    config.communityImages.retirementEnabled = false;
    await Service.removeMember({ actor: head, communityId: 1, memberId: 19 });
    expect(CommunityImage.deleteById).toHaveBeenCalled();
    expect(recordImageRetirement).not.toHaveBeenCalled();
  });
});

describe('adding members', () => {
  test('archived communities refuse members', async () => {
    Community.lockForShare.mockResolvedValue({
      ...activeCommunity,
      status: 'archived'
    });
    await expect(
      Service.addMember({
        actor: head,
        communityId: 1,
        data: { email: 'new@example.test', role: 'member' }
      })
    ).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'Community is archived'
    });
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
    await expect(add()).rejects.toMatchObject({
      code: 'NOT_FOUND',
      message: 'Account not found'
    });
    User.findByEmail.mockResolvedValue({ userId: 9, isActive: true });
    CommunityMember.insertAccount.mockRejectedValue(
      Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' })
    );
    await expect(add()).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'Already a member'
    });
  });

  test('adding by email records who added them and hides the email from a head', async () => {
    CommunityMember.findRole.mockResolvedValue('head');
    User.findByEmail.mockResolvedValue({ userId: 9, isActive: true });
    CommunityMember.findMemberById.mockResolvedValue(memberRow(20, { userId: 9 }));
    const added = await Service.addMember({
      actor: head,
      communityId: 1,
      data: { email: 'new@example.test', role: 'member' }
    });
    expect(User.findByEmail).toHaveBeenCalledWith('new@example.test', { tx });
    expect(CommunityMember.insertAccount).toHaveBeenCalledWith(
      { communityId: 1, userId: 9, role: 'member', addedBy: 4 },
      { tx }
    );
    expect(added).not.toHaveProperty('email');
    const asAdmin = await Service.addMember({
      actor: admin,
      communityId: 1,
      data: { email: 'new@example.test', role: 'member' }
    });
    expect(asAdmin.email).toBe('member20@example.test');
  });

  test('adds a profile-only member with no account', async () => {
    CommunityMember.findRole.mockResolvedValue('head');
    CommunityMember.findMemberById.mockResolvedValue(memberRow(21, { userId: null, ...names }));
    const added = await Service.addMember({
      actor: head,
      communityId: 1,
      data: {
        profile: {
          displayNameTh: 'ป๊อก',
          displayNameEn: ' ',
          occupationEn: 'Weaver',
          isLeader: true
        }
      }
    });
    expect(User.findByEmail).not.toHaveBeenCalled();
    expect(CommunityMember.insertAccount).not.toHaveBeenCalled();
    expect(CommunityMember.insertProfile).toHaveBeenCalledWith(
      {
        communityId: 1,
        profile: {
          displayNameTh: 'ป๊อก',
          displayNameEn: null,
          occupationEn: 'Weaver',
          isLeader: true
        },
        addedBy: 4
      },
      { tx }
    );
    expect(added.memberId).toBe(21);
  });

  test('refuses a profile-only head and a profile with no display name', async () => {
    CommunityMember.findRole.mockResolvedValue('head');
    const add = (profile) => Service.addMember({ actor: head, communityId: 1, data: { profile } });
    await expect(add({ displayNameTh: 'ป๊อก', role: 'head' })).rejects.toMatchObject({
      code: 'VALIDATION'
    });
    await expect(add({ occupationTh: 'ช่าง' })).rejects.toMatchObject({
      code: 'VALIDATION'
    });
    await expect(add({ displayNameTh: '   ', displayNameEn: null })).rejects.toMatchObject({
      code: 'VALIDATION'
    });
    expect(CommunityMember.insertProfile).not.toHaveBeenCalled();
  });

  test('only a head or an admin adds a profile', async () => {
    CommunityMember.findRole.mockResolvedValue('member');
    await expect(
      Service.addMember({
        actor: member,
        communityId: 1,
        data: { profile: { displayNameTh: 'ป๊อก' } }
      })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('linking an account', () => {
  const link = (overrides = {}) =>
    Service.linkMemberAccount({
      actor: head,
      communityId: 1,
      memberId: 17,
      email: 'person@example.test',
      ...overrides
    });

  test('links without acceptance and records who linked', async () => {
    User.findByEmail.mockResolvedValue({ userId: 9, isActive: true });
    const linked = await link();
    expect(User.findByEmail).toHaveBeenCalledWith('person@example.test', {
      tx
    });
    expect(CommunityMember.linkAccount).toHaveBeenCalledWith(
      { memberId: 17, userId: 9, linkedBy: 4 },
      { tx }
    );
    expect(linked).not.toHaveProperty('email');
    expect((await link({ actor: admin })).email).toBe('member17@example.test');
  });

  test('loads the row under its lock after the heads', async () => {
    User.findByEmail.mockResolvedValue({ userId: 9, isActive: true });
    await link();
    expect(CommunityMember.findMemberById).toHaveBeenCalledWith(
      { communityId: 1, memberId: 17 },
      { tx, lock: 'update' }
    );
    expect(CommunityMember.lockActiveHeads.mock.invocationCallOrder[0]).toBeLessThan(
      CommunityMember.findMemberById.mock.invocationCallOrder[0]
    );
  });

  test('an unknown or inactive email is 404 and says nothing else', async () => {
    User.findByEmail.mockResolvedValue(null);
    await expect(link()).rejects.toMatchObject({
      code: 'NOT_FOUND',
      message: 'Account not found'
    });
    expect(CommunityMember.linkAccount).not.toHaveBeenCalled();
  });

  test('refuses an account already in the community and a row that has an account', async () => {
    User.findByEmail.mockResolvedValue({ userId: 6, isActive: true });
    CommunityMember.findMember.mockResolvedValue(memberRow(16));
    await expect(link()).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(CommunityMember.findMember).toHaveBeenCalledWith({ communityId: 1, userId: 6 }, { tx });
    await expect(link({ memberId: 16 })).rejects.toMatchObject({
      code: 'CONFLICT'
    });
    // The linked row is refused before the email is looked up.
    expect(User.findByEmail).toHaveBeenCalledTimes(1);
    expect(CommunityMember.linkAccount).not.toHaveBeenCalled();
  });

  test('a race on the same account is a conflict, not a raw database error', async () => {
    User.findByEmail.mockResolvedValue({ userId: 9, isActive: true });
    CommunityMember.linkAccount.mockRejectedValue(
      Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' })
    );
    await expect(link()).rejects.toMatchObject({ code: 'CONFLICT' });
    CommunityMember.linkAccount.mockResolvedValue(false);
    await expect(link()).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  test('only a head of the community or an admin links, and not into an archived one', async () => {
    await expect(link({ actor: member })).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    await expect(link({ actor: otherHead })).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    Community.lockForShare.mockResolvedValue({
      ...activeCommunity,
      status: 'archived'
    });
    await expect(link()).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(User.findByEmail).not.toHaveBeenCalled();
  });
});

describe('unlinking an account (C17)', () => {
  const unlink = (actor, memberId) =>
    Service.unlinkMemberAccount({ actor, communityId: 1, memberId });

  test('an admin unlink keeps the profile and its display', async () => {
    const result = await unlink(admin, 16);
    expect(CommunityMember.unlinkAccount).toHaveBeenCalledWith(16, { tx });
    expect(CommunityMember.updateById).not.toHaveBeenCalled();
    expect(CommunityMember.deleteById).not.toHaveBeenCalled();
    expect(result).toMatchObject({ memberId: 16 });
  });

  test('an admin unlink without a display name is 409', async () => {
    await expect(unlink(admin, 18)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(CommunityMember.unlinkAccount).not.toHaveBeenCalled();
  });

  test('a self-unlink hides the profile and clears consent', async () => {
    CommunityMember.findMemberById.mockResolvedValue(
      memberRow(16, {
        showOnGlocal: true,
        glocalConsentBy: 4,
        glocalConsentAt: new Date()
      })
    );
    await unlink(member, 16);
    expect(CommunityMember.unlinkAccount).toHaveBeenCalledWith(16, { tx });
    expect(CommunityMember.updateById).toHaveBeenCalledWith(
      {
        communityId: 1,
        memberId: 16,
        updates: {
          showOnGlocal: false,
          glocalConsentBy: null,
          glocalConsentAt: null
        }
      },
      { tx }
    );
  });

  test('a self-unlink of a nameless row deletes it', async () => {
    const result = await unlink({ userId: 9, role: 'user' }, 18);
    expect(CommunityMember.deleteById).toHaveBeenCalledWith(
      { communityId: 1, memberId: 18 },
      { tx }
    );
    expect(CommunityMember.unlinkAccount).not.toHaveBeenCalled();
    expect(result).toBeNull();
  });

  test('a head must be demoted first', async () => {
    CommunityMember.lockActiveHeads.mockResolvedValue([4, 5]);
    await expect(unlink(admin, 15)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(unlink(otherHead, 15)).rejects.toMatchObject({
      code: 'CONFLICT'
    });
    expect(CommunityMember.unlinkAccount).not.toHaveBeenCalled();
    expect(CommunityMember.deleteById).not.toHaveBeenCalled();
  });

  test('only an admin or the linked member may unlink', async () => {
    await expect(unlink(head, 16)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(unlink(member, 15)).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    await expect(unlink(admin, 17)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(unlink(head, 17)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  test('a self-unlink deletes the photo of a nameless row with it', async () => {
    CommunityMember.findMemberById.mockResolvedValue(
      memberRow(18, {
        photoImageId: 70,
        displayNameTh: null,
        displayNameEn: null
      })
    );
    await unlink({ userId: 9, role: 'user' }, 18);
    expect(recordImageRetirement).toHaveBeenCalledWith(
      {
        resource: 'community',
        resourceId: 1,
        relativePath: plainImage.relativePath
      },
      { tx }
    );
  });
});

describe('member photos', () => {
  const upload = (overrides = {}) =>
    Service.uploadMemberPhoto({
      actor: head,
      communityId: 1,
      memberId: 17,
      file,
      ...overrides
    });

  beforeEach(() => {
    CommunityMember.findRole.mockResolvedValue('head');
  });

  test('stores a person image, points the member at it and returns the stored version', async () => {
    CommunityImage.findById.mockImplementation(async ({ imageId }) =>
      imageId === 71 ? { imageId: 71, communityId: 1, version: 3, relativePath: 'p' } : null
    );
    const result = await upload();
    expect(imageStorage.commitUpload).toHaveBeenCalledWith({
      file,
      communityId: 1,
      role: 'person'
    });
    expect(CommunityImage.insert).toHaveBeenCalledWith(
      {
        communityId: 1,
        role: 'person',
        relativePath: 'communities/1/person/person_new.jpg',
        mimetype: 'image/jpeg',
        size: 10,
        width: 4,
        height: 3,
        uploadedBy: 4
      },
      { tx }
    );
    expect(CommunityMember.updateById).toHaveBeenCalledWith(
      { communityId: 1, memberId: 17, updates: { photoImageId: 71 } },
      { tx }
    );
    expect(recordImageRetirement).not.toHaveBeenCalled();
    expect(result.image).toMatchObject({ imageId: 71, version: 3 });
    expect(imageStorage.discardStoredImage).not.toHaveBeenCalled();
  });

  test('replacing a photo keeps its row: new file, higher version, old file retired', async () => {
    CommunityImage.findById.mockImplementation(async ({ imageId }) =>
      imageId === 70 ? { ...plainImage, version: 5 } : null
    );
    const result = await upload({ memberId: 19 });
    expect(CommunityImage.findById).toHaveBeenCalledWith(
      { communityId: 1, imageId: 70 },
      { tx, lock: 'update' }
    );
    expect(CommunityImage.replaceFile).toHaveBeenCalledWith(
      {
        communityId: 1,
        imageId: 70,
        relativePath: 'communities/1/person/person_new.jpg',
        mimetype: 'image/jpeg',
        size: 10,
        width: 4,
        height: 3,
        uploadedBy: 4
      },
      { tx }
    );
    // The member keeps pointing at the same row; no row is added or removed.
    expect(CommunityImage.insert).not.toHaveBeenCalled();
    expect(CommunityImage.deleteById).not.toHaveBeenCalled();
    expect(CommunityMember.updateById).not.toHaveBeenCalled();
    expect(recordImageRetirement).toHaveBeenCalledWith(
      {
        resource: 'community',
        resourceId: 1,
        relativePath: plainImage.relativePath
      },
      { tx }
    );
    expect(result.image).toMatchObject({ imageId: 70 });
  });

  test('a photo reference to a row of another role gets a new person row', async () => {
    CommunityImage.findById.mockImplementation(async ({ imageId }) =>
      imageId === 70 ? { ...plainImage, role: 'gallery' } : { imageId, version: 1 }
    );
    await upload({ memberId: 19 });
    expect(CommunityImage.replaceFile).not.toHaveBeenCalled();
    expect(CommunityImage.insert).toHaveBeenCalled();
    expect(CommunityMember.updateById).toHaveBeenCalledWith(
      { communityId: 1, memberId: 19, updates: { photoImageId: 71 } },
      { tx }
    );
    expect(CommunityImage.deleteById).not.toHaveBeenCalled();
    expect(recordImageRetirement).not.toHaveBeenCalled();
  });

  test('nothing is retired while retirement is off', async () => {
    config.communityImages.retirementEnabled = false;
    await upload({ memberId: 19 });
    expect(CommunityImage.replaceFile).toHaveBeenCalled();
    expect(recordImageRetirement).not.toHaveBeenCalled();
  });

  test('a failed write discards the committed file and the staged upload', async () => {
    CommunityImage.insert.mockRejectedValue(new Error('database down'));
    await expect(upload()).rejects.toThrow('database down');
    expect(imageStorage.discardStoredImage).toHaveBeenCalledWith(
      'communities/1/person/person_new.jpg'
    );
    expect(imageStorage.discardUploads).toHaveBeenCalledWith([file]);
  });

  test('an unknown commit outcome keeps the committed file', async () => {
    withTransaction.mockRejectedValue(
      Object.assign(new Error('commit acknowledgement lost'), {
        commitOutcomeUnknown: true
      })
    );
    await expect(upload()).rejects.toThrow('commit acknowledgement lost');
    expect(imageStorage.discardStoredImage).not.toHaveBeenCalled();
    expect(imageStorage.discardUploads).toHaveBeenCalledWith([file]);
  });

  test('an invalid image is a 400', async () => {
    imageStorage.commitUpload.mockRejectedValue(
      Object.assign(new Error('Invalid or unsupported image file'), {
        code: 'INVALID_IMAGE'
      })
    );
    await expect(upload()).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(imageStorage.discardUploads).toHaveBeenCalledWith([file]);
  });

  test('admission checks the switch, then rights, before any file is stored', async () => {
    config.communityImages.uploadsEnabled = false;
    await expect(
      Service.authorizeMemberPhotoUpload({
        actor: head,
        communityId: 1,
        memberId: 17
      })
    ).rejects.toMatchObject({ code: 'EXTERNAL' });
    config.communityImages.uploadsEnabled = true;
    CommunityMember.findRole.mockResolvedValue('member');
    await expect(
      Service.authorizeMemberPhotoUpload({
        actor: member,
        communityId: 1,
        memberId: 17
      })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    CommunityMember.findRole.mockResolvedValue('head');
    await expect(
      Service.authorizeMemberPhotoUpload({
        actor: head,
        communityId: 1,
        memberId: 999
      })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    Community.findById.mockResolvedValue({
      ...activeCommunity,
      status: 'archived'
    });
    await expect(
      Service.authorizeMemberPhotoUpload({
        actor: head,
        communityId: 1,
        memberId: 17
      })
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await Service.authorizeMemberPhotoUpload({
      actor: admin,
      communityId: 1,
      memberId: 17
    });
    expect(imageStorage.commitUpload).not.toHaveBeenCalled();
  });

  test('the write transaction authorizes again and drops the file when rights vanished', async () => {
    CommunityMember.lockActiveHeads.mockResolvedValue([5]);
    await expect(upload()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(imageStorage.discardStoredImage).toHaveBeenCalled();
    expect(CommunityImage.insert).not.toHaveBeenCalled();
  });

  test('no file is a 400', async () => {
    await expect(upload({ file: undefined })).rejects.toMatchObject({
      code: 'VALIDATION'
    });
    expect(imageStorage.commitUpload).not.toHaveBeenCalled();
  });

  test('removing a photo clears the reference, deletes the row and retires the file', async () => {
    await Service.removeMemberPhoto({
      actor: head,
      communityId: 1,
      memberId: 19
    });
    expect(CommunityMember.updateById).toHaveBeenCalledWith(
      { communityId: 1, memberId: 19, updates: { photoImageId: null } },
      { tx }
    );
    expect(CommunityImage.deleteById).toHaveBeenCalledWith({ communityId: 1, imageId: 70 }, { tx });
    expect(recordImageRetirement).toHaveBeenCalledTimes(1);
    await expect(
      Service.removeMemberPhoto({ actor: head, communityId: 1, memberId: 17 })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      Service.removeMemberPhoto({
        actor: member,
        communityId: 1,
        memberId: 19
      })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  test('the editor preview serves a hidden member photo to a head, an admin and the member', async () => {
    CommunityMember.findMemberById.mockResolvedValue(
      memberRow(19, { userId: 6, showOnGlocal: false, photoVersion: 4 })
    );
    CommunityImage.findById.mockResolvedValue({
      imageId: 70,
      communityId: 1,
      relativePath: 'communities/1/person/person_old.jpg',
      mimetype: 'image/jpeg',
      version: 4
    });
    const expected = {
      filePath: '/uploads/communities/1/person/person_old.jpg',
      mimetype: 'image/jpeg',
      version: 4
    };
    expect(
      await Service.getMemberPhotoForEditor({
        actor: head,
        communityId: 1,
        memberId: 19
      })
    ).toEqual(expected);
    CommunityMember.findRole.mockResolvedValue(null);
    expect(
      await Service.getMemberPhotoForEditor({
        actor: admin,
        communityId: 1,
        memberId: 19
      })
    ).toEqual(expected);
    expect(
      await Service.getMemberPhotoForEditor({
        actor: member,
        communityId: 1,
        memberId: 19
      })
    ).toEqual(expected);
    await expect(
      Service.getMemberPhotoForEditor({
        actor: { userId: 8, role: 'user' },
        communityId: 1,
        memberId: 19
      })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      Service.getMemberPhotoForEditor({
        actor: { userId: 8, role: 'user' },
        communityId: 1,
        memberId: 999
      })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    CommunityMember.findMemberById.mockResolvedValue(memberRow(17));
    CommunityMember.findRole.mockResolvedValue('head');
    await expect(
      Service.getMemberPhotoForEditor({
        actor: head,
        communityId: 1,
        memberId: 17
      })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('listing members', () => {
  test('heads never see email; admins do', async () => {
    CommunityMember.listMembers.mockResolvedValue([memberRow(16)]);
    CommunityMember.findRole.mockResolvedValue('head');
    const forHead = await Service.listMembers({ actor: head, communityId: 1 });
    expect(forHead[0]).not.toHaveProperty('email');
    const forAdmin = await Service.listMembers({
      actor: admin,
      communityId: 1
    });
    expect(forAdmin[0].email).toBe('member16@example.test');
    CommunityMember.findRole.mockResolvedValue('member');
    await expect(Service.listMembers({ actor: member, communityId: 1 })).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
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
  expect(Community.findAll).toHaveBeenCalledWith({
    status: 'active',
    limit: 50,
    offset: 0
  });
  expect(CommunityMember.listPublicMembers).toHaveBeenCalledTimes(1);
  expect(CommunityMember.listPublicMembers).toHaveBeenCalledWith({
    communityIds: [1, 2]
  });
  expect(communities.map((community) => community.members.length)).toEqual([0, 1]);
});

test('an archived community is not found by slug', async () => {
  Community.findBySlug.mockResolvedValue({
    ...activeCommunity,
    status: 'archived'
  });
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
  const communities = await Service.listAllCommunities({
    page: { limit: 500 }
  });
  expect(Community.findAllWithHeadCounts).toHaveBeenCalledWith({
    limit: 100,
    offset: 0
  });
  expect(communities.map((community) => community.activeHeadCount)).toEqual([1, 0]);
});
