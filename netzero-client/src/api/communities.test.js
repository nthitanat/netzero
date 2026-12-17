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

const ok = { data: { success: true, data: { ok: true } } };
const base = '/api/v1/communities';
const file = new File(['x'], 'x.png', { type: 'image/png' });

describe('route table', () => {
  const json = [
    ['getProfile', [3], 'get', `${base}/3/profile`, []],
    ['updateProfile', [3, { version: 4, tagline: 'Hi' }], 'patch', `${base}/3/profile`, [{ version: 4, tagline: 'Hi' }]],
    [
      'updateGlocalSettings',
      [3, { glocalStatus: 'published', isFeatured: true, glocalOrder: 2 }],
      'patch',
      `${base}/3/glocal`,
      [{ glocalStatus: 'published', isFeatured: true, glocalOrder: 2 }]
    ],
    ['createTimelineItem', [3, { title: 'A' }], 'post', `${base}/3/timeline`, [{ title: 'A' }]],
    ['updateTimelineItem', [3, 8, { title: 'B' }], 'patch', `${base}/3/timeline/8`, [{ title: 'B' }]],
    ['deleteTimelineItem', [3, 8], 'delete', `${base}/3/timeline/8`, []],
    ['reorderTimeline', [3, [2, 1]], 'put', `${base}/3/timeline/order`, [{ ids: [2, 1] }]],
    ['createVideo', [3, { url: 'u' }], 'post', `${base}/3/videos`, [{ url: 'u' }]],
    ['updateVideo', [3, 8, { title: 'B' }], 'patch', `${base}/3/videos/8`, [{ title: 'B' }]],
    ['deleteVideo', [3, 8], 'delete', `${base}/3/videos/8`, []],
    ['reorderVideos', [3, [2, 1]], 'put', `${base}/3/videos/order`, [{ ids: [2, 1] }]],
    ['createLink', [3, { url: 'u' }], 'post', `${base}/3/links`, [{ url: 'u' }]],
    ['updateLink', [3, 8, { label: 'B' }], 'patch', `${base}/3/links/8`, [{ label: 'B' }]],
    ['deleteLink', [3, 8], 'delete', `${base}/3/links/8`, []],
    ['reorderLinks', [3, [2, 1]], 'put', `${base}/3/links/order`, [{ ids: [2, 1] }]],
    ['reorderGallery', [3, [9, 8]], 'put', `${base}/3/images/gallery/order`, [{ imageIds: [9, 8] }]],
    ['updateImageAlt', [3, 9, 'A cat'], 'patch', `${base}/3/images/9`, [{ alt: 'A cat' }]],
    ['deleteGalleryImage', [3, 9], 'delete', `${base}/3/images/9`, []],
    ['removeTimelineImage', [3, 8], 'delete', `${base}/3/timeline/8/image`, []],
    ['removeVideoThumbnail', [3, 8], 'delete', `${base}/3/videos/8/thumbnail`, []],
    ['linkMemberAccount', [3, 12, 'a@b.c'], 'put', `${base}/3/members/12/account`, [{ email: 'a@b.c' }]],
    ['unlinkMemberAccount', [3, 12], 'delete', `${base}/3/members/12/account`, []],
    ['removeMemberPhoto', [3, 12], 'delete', `${base}/3/members/12/photo`, []],
    ['updateMember', [3, 12, { role: 'head' }], 'patch', `${base}/3/members/12`, [{ role: 'head' }]],
    ['removeMember', [3, 12], 'delete', `${base}/3/members/12`, []]
  ];

  test.each(json)('%s calls its verb, URL and body', async (name, args, verb, url, extra) => {
    axiosInstance[verb].mockResolvedValue(ok);

    await communitiesService[name](...args);

    expect(axiosInstance[verb]).toHaveBeenCalledWith(url, ...extra);
  });

  test.each(json.filter(([name]) => name !== 'removeMember'))('%s resolves to the response data', async (name, args, verb) => {
    axiosInstance[verb].mockResolvedValue(ok);

    await expect(communitiesService[name](...args)).resolves.toEqual({ ok: true });
  });

  test.each(json)('%s rejects with the server message as an ApiError', async (name, args, verb) => {
    axiosInstance[verb].mockRejectedValue({
      message: 'Request failed with status code 409',
      response: { status: 409, data: { success: false, message: 'Version conflict' } }
    });

    await expect(communitiesService[name](...args)).rejects.toMatchObject({
      name: 'ApiError',
      message: 'Version conflict',
      statusCode: 409
    });
  });

  const uploads = [
    ['uploadCover', [3, file], 'post', `${base}/3/images/cover`, 'cover'],
    ['uploadGalleryImages', [3, [file, file]], 'post', `${base}/3/images/gallery`, 'images'],
    ['uploadTimelineImage', [3, 8, file], 'put', `${base}/3/timeline/8/image`, 'image'],
    ['uploadVideoThumbnail', [3, 8, file], 'put', `${base}/3/videos/8/thumbnail`, 'thumbnail'],
    ['uploadMemberPhoto', [3, 12, file], 'put', `${base}/3/members/12/photo`, 'photo']
  ];

  test.each(uploads)('%s sends multipart to its route and field', async (name, args, verb, url, field) => {
    axiosInstance[verb].mockResolvedValue(ok);

    await expect(communitiesService[name](...args)).resolves.toEqual({ ok: true });

    const [path, form] = axiosInstance[verb].mock.calls[0];
    expect(path).toBe(url);
    expect(form.getAll(field)).toHaveLength(Array.isArray(args[args.length - 1]) ? 2 : 1);
  });

  test('an oversized upload rejects with the size message', async () => {
    axiosInstance.post.mockRejectedValue({ message: 'x', response: { status: 413, data: { message: 'raw' } } });

    await expect(communitiesService.uploadCover(3, file)).rejects.toMatchObject({
      message: 'This file is too large.',
      statusCode: 413
    });
  });
});

test('fetchMemberPhoto asks for a blob and resolves to it', async () => {
  const blob = new Blob(['x'], { type: 'image/png' });
  axiosInstance.get.mockResolvedValue({ data: blob });

  await expect(communitiesService.fetchMemberPhoto(3, 12)).resolves.toBe(blob);
  expect(axiosInstance.get).toHaveBeenCalledWith(`${base}/3/members/12/photo`, { responseType: 'blob' });
});

test('fetchMemberPhoto rejects with an ApiError carrying the status', async () => {
  axiosInstance.get.mockRejectedValue({ message: 'nope', response: { status: 404, data: { message: 'No photo' } } });

  await expect(communitiesService.fetchMemberPhoto(3, 12)).rejects.toMatchObject({ statusCode: 404, message: 'No photo' });
});

test('addMember with a profile posts the profile fields flat, with no email and no wrapper', async () => {
  axiosInstance.post.mockResolvedValue(ok);
  const profile = { displayName: { th: 'ก', en: 'A' } };

  await communitiesService.addMember(3, { profile });

  expect(axiosInstance.post).toHaveBeenCalledWith(`${base}/3/members`, { displayName: { th: 'ก', en: 'A' } });
  expect(Object.keys(axiosInstance.post.mock.calls[0][1])).toEqual(['displayName']);
});
