import { act, renderHook, waitFor } from '@testing-library/react';
import useCommunityAdmin from './useCommunityAdmin';
import { communitiesService } from '../../../api/communities';

jest.mock('../../../api/communities', () => ({
  communitiesService: { listAllCommunities: jest.fn(), createCommunity: jest.fn(), updateCommunity: jest.fn() }
}));

const community = status => ({ id: 1, slug: 'c-1', name: { th: 'ก', en: 'A' }, type: 'community', region: null, province: null, status, activeHeadCount: 1 });

test('archives through updateCommunity with status archived and reloads', async () => {
  communitiesService.listAllCommunities
    .mockResolvedValueOnce([community('active')])
    .mockResolvedValueOnce([community('archived')]);
  communitiesService.updateCommunity.mockResolvedValue(community('archived'));
  const { result } = renderHook(() => useCommunityAdmin(true));
  await waitFor(() => expect(result.current.status).toBe('ready'));

  let succeeded;
  await act(async () => { succeeded = await result.current.setArchived(1, true); });

  expect(succeeded).toBe(true);
  expect(communitiesService.updateCommunity).toHaveBeenCalledWith(1, { status: 'archived' });
  expect(communitiesService.listAllCommunities).toHaveBeenCalledTimes(2);
  expect(result.current.communities[0].status).toBe('archived');
});

test('does not load when not enabled', () => {
  const { result } = renderHook(() => useCommunityAdmin(false));

  expect(communitiesService.listAllCommunities).not.toHaveBeenCalled();
  expect(result.current.status).toBe('idle');
});

test('reports an invalid form without calling the server', async () => {
  communitiesService.listAllCommunities.mockResolvedValue([]);
  const { result } = renderHook(() => useCommunityAdmin(true));
  await waitFor(() => expect(result.current.status).toBe('ready'));

  let succeeded;
  await act(async () => {
    succeeded = await result.current.create({ slug: '123', nameTh: 'ก', nameEn: 'A', type: 'community', region: '', province: '' });
  });

  expect(succeeded).toBe(false);
  expect(result.current.error).toMatch('slug');
  expect(communitiesService.createCommunity).not.toHaveBeenCalled();
});
