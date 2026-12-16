import { axiosInstance } from './client';
import { communitiesService } from './communities';
import { productsService } from './products';

jest.mock('./client', () => {
  const http = { get: jest.fn(), post: jest.fn(), patch: jest.fn(), put: jest.fn(), delete: jest.fn() };
  return { __esModule: true, default: http, axiosInstance: http };
});

beforeEach(() => jest.clearAllMocks());

test('returns memberships from /communities/my', async () => {
  const memberships = [{ community: { id: 4, slug: 'hmong-nan-khun-sathan' }, role: 'head' }];
  axiosInstance.get.mockResolvedValue({ data: { success: true, data: memberships, count: 1 } });

  await expect(communitiesService.getMyMemberships()).resolves.toEqual(memberships);
  expect(axiosInstance.get).toHaveBeenCalledWith('/api/v1/communities/my');
});

test('surfaces the server message and status', async () => {
  axiosInstance.post.mockRejectedValue({
    message: 'Request failed with status code 409',
    response: { status: 409, data: { success: false, message: 'Already a member' } }
  });

  const failure = communitiesService.addMember(4, { email: 'a@b.c', role: 'member' });

  await expect(failure).rejects.toMatchObject({ message: 'Already a member', statusCode: 409 });
  expect(axiosInstance.post).toHaveBeenCalledWith('/api/v1/communities/4/members', {
    email: 'a@b.c',
    role: 'member'
  });
});

test('lists every active community page by page', async () => {
  const full = Array.from({ length: 100 }, (_, index) => ({ id: index + 1 }));
  axiosInstance.get
    .mockResolvedValueOnce({ data: { success: true, data: full } })
    .mockResolvedValueOnce({ data: { success: true, data: [{ id: 101 }] } });

  const communities = await communitiesService.listActiveCommunities();

  expect(communities).toHaveLength(101);
  expect(axiosInstance.get).toHaveBeenNthCalledWith(2, '/api/v1/communities', {
    params: { limit: 100, offset: 100 }
  });
});

test('returns null when a product has no Glocal listing', async () => {
  axiosInstance.get.mockResolvedValue({ data: { success: true, data: null } });

  await expect(productsService.getGlocalListing(9004)).resolves.toBeNull();
  expect(axiosInstance.get).toHaveBeenCalledWith('/api/v1/products/9004/glocal-listing');
});
