import { act, renderHook, waitFor } from '@testing-library/react';
import useCommunityMembers from './useCommunityMembers';
import { communitiesService } from '../../../api/communities';
import { ApiError, API_ERROR_TYPES } from '../../../api/types';
import { useAuth } from '../../../contexts/AuthContext';

jest.mock('../../../contexts/AuthContext', () => ({ useAuth: jest.fn() }));
jest.mock('../../../api/communities', () => ({
  communitiesService: {
    listMembers: jest.fn(), addMember: jest.fn(), updateMember: jest.fn(), removeMember: jest.fn(),
    linkMemberAccount: jest.fn(), unlinkMemberAccount: jest.fn(), uploadMemberPhoto: jest.fn(), removeMemberPhoto: jest.fn()
  }
}));

const member = userId => ({
  memberId: userId + 7000, userId, hasAccount: true, firstName: 'User', lastName: String(userId), role: 'member', showOnGlocal: false
});
const profileOnly = memberId => ({
  memberId, userId: null, hasAccount: false, firstName: null, lastName: null, displayName: { th: 'ลุงสม', en: '' },
  role: 'member', showOnGlocal: false
});
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
};

beforeEach(() => {
  jest.resetAllMocks();
  useAuth.mockReturnValue({ user: { id: 1003, role: 'seller' }, refreshMemberships: jest.fn() });
});

test('ignores members of a community that is no longer selected', async () => {
  const slow = deferred();
  communitiesService.listMembers.mockImplementation(id => (id === 4 ? slow.promise : Promise.resolve([member(500)])));

  const { result, rerender } = renderHook(({ communityId }) => useCommunityMembers(communityId), { initialProps: { communityId: 4 } });
  rerender({ communityId: 5 });
  await waitFor(() => expect(result.current.status).toBe('ready'));
  await act(async () => slow.resolve([member(400)]));

  expect(result.current.members.map(entry => entry.userId)).toEqual([500]);
});

test('shows the server message when a change is refused', async () => {
  communitiesService.listMembers.mockResolvedValue([member(1003)]);
  communitiesService.removeMember.mockRejectedValue(
    new ApiError('A community must keep at least one head', API_ERROR_TYPES.SERVER_ERROR, 409)
  );
  const { result } = renderHook(() => useCommunityMembers(4));
  await waitFor(() => expect(result.current.status).toBe('ready'));

  let succeeded;
  await act(async () => { succeeded = await result.current.removeMember(8003); });

  expect(succeeded).toBe(false);
  expect(result.current.error).toBe('A community must keep at least one head');
  expect(result.current.members.map(entry => entry.userId)).toEqual([1003]);
  expect(result.current.pending).toBe(false);
});

test('does not start a second change while one is pending', async () => {
  communitiesService.listMembers.mockResolvedValue([member(9101)]);
  const slow = deferred();
  communitiesService.updateMember.mockReturnValue(slow.promise);
  const { result } = renderHook(() => useCommunityMembers(4));
  await waitFor(() => expect(result.current.status).toBe('ready'));

  let first, second;
  act(() => { first = result.current.saveMember(16101, { role: 'head' }); });
  await act(async () => { second = await result.current.saveMember(16101, { role: 'member' }); });
  await act(async () => { slow.resolve({}); await first; });

  expect(second).toBe(false);
  expect(communitiesService.updateMember).toHaveBeenCalledTimes(1);
  expect(communitiesService.updateMember).toHaveBeenCalledWith(4, 16101, { role: 'head' });
});

test('refreshes the signed-in account memberships after changing itself', async () => {
  const auth = { user: { id: 1003, role: 'seller' }, refreshMemberships: jest.fn() };
  useAuth.mockReturnValue(auth);
  communitiesService.listMembers.mockResolvedValue([member(1003)]);
  communitiesService.removeMember.mockResolvedValue(undefined);
  const { result } = renderHook(() => useCommunityMembers(4));
  await waitFor(() => expect(result.current.status).toBe('ready'));

  await act(async () => { await result.current.removeMember(8003); });

  expect(auth.refreshMemberships).toHaveBeenCalledTimes(1);
});

test('ignores results for a community that is no longer selected', async () => {
  communitiesService.listMembers.mockImplementation(id => Promise.resolve([member(id === 4 ? 400 : 500)]));
  const slowLink = deferred();
  communitiesService.linkMemberAccount.mockReturnValue(slowLink.promise);
  const { result, rerender } = renderHook(({ communityId }) => useCommunityMembers(communityId), { initialProps: { communityId: 4 } });
  await waitFor(() => expect(result.current.status).toBe('ready'));

  let linking;
  act(() => { linking = result.current.linkAccount(7400, 'somchai@example.com'); });
  rerender({ communityId: 5 });
  await waitFor(() => expect(result.current.members.map(entry => entry.userId)).toEqual([500]));
  let reported;
  await act(async () => {
    slowLink.reject(new ApiError('This account is already a member of this community', API_ERROR_TYPES.SERVER_ERROR, 409));
    reported = await linking;
  });

  expect(reported).toBe(false);
  expect(result.current.error).toBeNull();
  expect(result.current.pending).toBe(false);
  expect(result.current.members.map(entry => entry.userId)).toEqual([500]);
});

test('adds a profile-only member', async () => {
  communitiesService.listMembers
    .mockResolvedValueOnce([member(1003)])
    .mockResolvedValueOnce([member(1003), profileOnly(8101)]);
  communitiesService.addMember.mockResolvedValue(profileOnly(8101));
  const { result } = renderHook(() => useCommunityMembers(4));
  await waitFor(() => expect(result.current.status).toBe('ready'));

  let succeeded;
  await act(async () => { succeeded = await result.current.addProfileMember({ displayName: { th: 'ลุงสม', en: '' } }); });

  expect(succeeded).toBe(true);
  expect(communitiesService.addMember).toHaveBeenCalledWith(4, { profile: { displayName: { th: 'ลุงสม', en: '' } } });
  expect(result.current.members.map(entry => entry.hasAccount)).toEqual([true, false]);
  expect(result.current.error).toBeNull();
});

test('adds an existing account by email', async () => {
  communitiesService.listMembers.mockResolvedValue([]);
  communitiesService.addMember.mockResolvedValue(member(9101));
  const { result } = renderHook(() => useCommunityMembers(4));
  await waitFor(() => expect(result.current.status).toBe('ready'));

  await act(async () => { await result.current.addAccountMember({ email: 'pok@example.com', role: 'head' }); });

  expect(communitiesService.addMember).toHaveBeenCalledWith(4, { email: 'pok@example.com', role: 'head' });
});

test('links an account by email and shows the server message on 409', async () => {
  const auth = { user: { id: 1003, role: 'seller' }, refreshMemberships: jest.fn() };
  useAuth.mockReturnValue(auth);
  communitiesService.listMembers.mockResolvedValue([profileOnly(8101)]);
  communitiesService.linkMemberAccount
    .mockRejectedValueOnce(new ApiError('This account is already a member of this community', API_ERROR_TYPES.SERVER_ERROR, 409))
    .mockResolvedValueOnce({ ...profileOnly(8101), userId: 9101, hasAccount: true });
  const { result } = renderHook(() => useCommunityMembers(4));
  await waitFor(() => expect(result.current.status).toBe('ready'));

  let refused, linked;
  await act(async () => { refused = await result.current.linkAccount(8101, 'pok@example.com'); });
  expect(refused).toBe(false);
  expect(result.current.error).toBe('This account is already a member of this community');
  expect(communitiesService.linkMemberAccount).toHaveBeenCalledWith(4, 8101, 'pok@example.com');

  await act(async () => { linked = await result.current.linkAccount(8101, 'pok@example.com'); });
  expect(linked).toBe(true);
  expect(result.current.error).toBeNull();
  expect(auth.refreshMemberships).toHaveBeenCalledTimes(1);
});

test('unlink by the member hides them', async () => {
  const auth = { user: { id: 1003, role: 'seller' }, refreshMemberships: jest.fn() };
  useAuth.mockReturnValue(auth);
  const shown = { ...member(1003), displayName: { th: 'ผู้ใช้', en: 'User' }, showOnGlocal: true };
  const hidden = { ...shown, userId: null, hasAccount: false, showOnGlocal: false, glocalConsent: null };
  communitiesService.listMembers.mockResolvedValueOnce([shown]).mockResolvedValueOnce([hidden]);
  communitiesService.unlinkMemberAccount.mockResolvedValue(hidden);
  const { result } = renderHook(() => useCommunityMembers(4));
  await waitFor(() => expect(result.current.status).toBe('ready'));

  await act(async () => { await result.current.unlinkAccount(shown.memberId); });

  expect(communitiesService.unlinkMemberAccount).toHaveBeenCalledWith(4, shown.memberId);
  expect(result.current.members).toEqual([hidden]);
  expect(auth.refreshMemberships).toHaveBeenCalledTimes(1);
});

test('unlink that deletes a nameless row reloads without it (204)', async () => {
  communitiesService.listMembers.mockResolvedValueOnce([member(1003)]).mockResolvedValueOnce([]);
  communitiesService.unlinkMemberAccount.mockResolvedValue(undefined);
  const { result } = renderHook(() => useCommunityMembers(4));
  await waitFor(() => expect(result.current.status).toBe('ready'));

  await act(async () => { await result.current.unlinkAccount(8003); });

  expect(result.current.members).toEqual([]);
  expect(result.current.error).toBeNull();
});

test('shows the server message when a head tries to unlink', async () => {
  communitiesService.listMembers.mockResolvedValue([member(9101)]);
  communitiesService.unlinkMemberAccount.mockRejectedValue(
    new ApiError('Demote the head before unlinking the account', API_ERROR_TYPES.SERVER_ERROR, 403)
  );
  const { result } = renderHook(() => useCommunityMembers(4));
  await waitFor(() => expect(result.current.status).toBe('ready'));

  let succeeded;
  await act(async () => { succeeded = await result.current.unlinkAccount(16101); });

  expect(succeeded).toBe(false);
  expect(result.current.error).toBe('Demote the head before unlinking the account');
});

test('uploads and removes a member photo, then reloads the list', async () => {
  const file = new File(['x'], 'pok.jpg', { type: 'image/jpeg' });
  communitiesService.listMembers.mockResolvedValue([member(9101)]);
  communitiesService.uploadMemberPhoto.mockResolvedValue({ memberId: 16101 });
  communitiesService.removeMemberPhoto.mockResolvedValue(undefined);
  const { result } = renderHook(() => useCommunityMembers(4));
  await waitFor(() => expect(result.current.status).toBe('ready'));

  await act(async () => { await result.current.uploadPhoto(16101, file); });
  await act(async () => { await result.current.removePhoto(16101); });

  expect(communitiesService.uploadMemberPhoto).toHaveBeenCalledWith(4, 16101, file);
  expect(communitiesService.removeMemberPhoto).toHaveBeenCalledWith(4, 16101);
  expect(communitiesService.listMembers).toHaveBeenCalledTimes(3);
});

test('shows the upload message when a photo is refused', async () => {
  communitiesService.listMembers.mockResolvedValue([member(9101)]);
  communitiesService.uploadMemberPhoto.mockRejectedValue(
    new ApiError('This file is too large.', API_ERROR_TYPES.SERVER_ERROR, 413)
  );
  const { result } = renderHook(() => useCommunityMembers(4));
  await waitFor(() => expect(result.current.status).toBe('ready'));

  let succeeded;
  await act(async () => { succeeded = await result.current.uploadPhoto(16101, new File(['x'], 'big.jpg')); });

  expect(succeeded).toBe(false);
  expect(result.current.error).toBe('This file is too large.');
});

test('a change that finishes after switching communities leaves the new community alone', async () => {
  communitiesService.listMembers.mockImplementation(id => Promise.resolve([member(id === 4 ? 400 : 500)]));
  const slowRemove = deferred();
  communitiesService.removeMember.mockReturnValue(slowRemove.promise);
  const { result, rerender } = renderHook(({ communityId }) => useCommunityMembers(communityId), { initialProps: { communityId: 4 } });
  await waitFor(() => expect(result.current.status).toBe('ready'));

  let removal;
  act(() => { removal = result.current.removeMember(7400); });
  rerender({ communityId: 5 });
  await waitFor(() => expect(result.current.members.map(entry => entry.userId)).toEqual([500]));
  let reported;
  await act(async () => { slowRemove.resolve(); reported = await removal; });

  expect(reported).toBe(false);
  expect(result.current.status).toBe('ready');
  expect(result.current.members.map(entry => entry.userId)).toEqual([500]);
});
