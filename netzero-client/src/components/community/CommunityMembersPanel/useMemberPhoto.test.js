import { act, renderHook, waitFor } from '@testing-library/react';
import useMemberPhoto from './useMemberPhoto';
import { communitiesService } from '../../../api/communities';
import { ApiError, API_ERROR_TYPES } from '../../../api/types';

jest.mock('../../../api/communities', () => ({ communitiesService: { fetchMemberPhoto: jest.fn() } }));

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
};

let created;
beforeEach(() => {
  jest.resetAllMocks();
  created = 0;
  URL.createObjectURL = jest.fn(() => `blob:preview-${++created}`);
  URL.revokeObjectURL = jest.fn();
});

test('loads the signed-in preview as a blob URL', async () => {
  const blob = new Blob(['x'], { type: 'image/jpeg' });
  communitiesService.fetchMemberPhoto.mockResolvedValue(blob);

  const { result } = renderHook(() => useMemberPhoto({ communityId: 4, memberId: 16101, version: 1 }));
  expect(result.current).toEqual({ src: null, status: 'loading' });
  await waitFor(() => expect(result.current.status).toBe('ready'));

  expect(communitiesService.fetchMemberPhoto).toHaveBeenCalledWith(4, 16101);
  expect(URL.createObjectURL).toHaveBeenCalledWith(blob);
  expect(result.current.src).toBe('blob:preview-1');
});

test('revokes photo previews when the version changes and on unmount', async () => {
  communitiesService.fetchMemberPhoto.mockResolvedValue(new Blob(['x']));
  const { result, rerender, unmount } = renderHook(
    ({ version }) => useMemberPhoto({ communityId: 4, memberId: 16101, version }),
    { initialProps: { version: 1 } }
  );
  await waitFor(() => expect(result.current.src).toBe('blob:preview-1'));

  rerender({ version: 2 });
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview-1');
  expect(result.current.src).toBeNull();
  await waitFor(() => expect(result.current.src).toBe('blob:preview-2'));

  unmount();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview-2');
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
});

test('a 404 gives no photo and no blob URL', async () => {
  communitiesService.fetchMemberPhoto.mockRejectedValue(new ApiError('Not found', API_ERROR_TYPES.SERVER_ERROR, 404));
  const { result } = renderHook(() => useMemberPhoto({ communityId: 4, memberId: 16101, version: 1 }));

  await waitFor(() => expect(result.current.status).toBe('empty'));
  expect(result.current.src).toBeNull();
  expect(URL.createObjectURL).not.toHaveBeenCalled();
});

test('other failures show as failed without a photo', async () => {
  communitiesService.fetchMemberPhoto.mockRejectedValue(new ApiError('Boom', API_ERROR_TYPES.SERVER_ERROR, 500));
  const { result } = renderHook(() => useMemberPhoto({ communityId: 4, memberId: 16101, version: 1 }));

  await waitFor(() => expect(result.current.status).toBe('failed'));
  expect(result.current.src).toBeNull();
});

test('requests nothing for a member without a photo', () => {
  const { result } = renderHook(() => useMemberPhoto({ communityId: 4, memberId: 16101, version: null }));

  expect(result.current).toEqual({ src: null, status: 'idle' });
  expect(communitiesService.fetchMemberPhoto).not.toHaveBeenCalled();
});

test('a late preview of an earlier version is never shown or leaked', async () => {
  const slow = deferred();
  communitiesService.fetchMemberPhoto.mockImplementation((communityId, memberId) =>
    (communityId === 4 ? slow.promise : Promise.resolve(new Blob(['y']))));
  const { result, rerender } = renderHook(
    ({ communityId }) => useMemberPhoto({ communityId, memberId: 16101, version: 1 }),
    { initialProps: { communityId: 4 } }
  );
  rerender({ communityId: 5 });
  await waitFor(() => expect(result.current.status).toBe('ready'));
  await act(async () => slow.resolve(new Blob(['x'])));

  expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  expect(result.current.src).toBe('blob:preview-1');
});
