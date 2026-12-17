import { act, renderHook, waitFor } from '@testing-library/react';
import useCommunityMembers from './useCommunityMembers';
import { communitiesService } from '../../../api/communities';
import { ApiError, API_ERROR_TYPES } from '../../../api/types';
import { useAuth } from '../../../contexts/AuthContext';

jest.mock('../../../contexts/AuthContext', () => ({ useAuth: jest.fn() }));
jest.mock('../../../api/communities', () => ({
  communitiesService: { listMembers: jest.fn(), addMember: jest.fn(), updateMember: jest.fn(), removeMember: jest.fn() }
}));

const member = userId => ({ memberId: userId + 7000, userId, firstName: 'User', lastName: String(userId), role: 'member', showOnGlocal: false });
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
};

beforeEach(() => {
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
  act(() => { first = result.current.updateMember(16101, { role: 'head' }); });
  await act(async () => { second = await result.current.updateMember(16101, { role: 'member' }); });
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
