import { act, renderHook, waitFor } from '@testing-library/react';
import useCommunityProfile from './useCommunityProfile';
import { communitiesService } from '../../../api/communities';
import { ApiError, API_ERROR_TYPES } from '../../../api/types';

jest.mock('../../../api/communities', () => ({
  communitiesService: {
    getProfile: jest.fn(), updateProfile: jest.fn(), updateGlocalSettings: jest.fn(),
    createTimelineItem: jest.fn(), updateTimelineItem: jest.fn(), deleteTimelineItem: jest.fn(), reorderTimeline: jest.fn(),
    createVideo: jest.fn(), updateVideo: jest.fn(), deleteVideo: jest.fn(), reorderVideos: jest.fn(),
    createLink: jest.fn(), updateLink: jest.fn(), deleteLink: jest.fn(), reorderLinks: jest.fn(),
    uploadCover: jest.fn(), uploadGalleryImages: jest.fn(), reorderGallery: jest.fn(), updateImageAlt: jest.fn(),
    deleteGalleryImage: jest.fn(), uploadTimelineImage: jest.fn(), removeTimelineImage: jest.fn(),
    uploadVideoThumbnail: jest.fn(), removeVideoThumbnail: jest.fn()
  }
}));

const image = (id, role, displayPosition = null) => ({
  id, role, displayPosition, url: `https://api.example.invalid/img/${id}`, width: 800, height: 600,
  alt: { th: `alt ${id}`, en: null }, version: 1
});
const payload = (overrides = {}) => ({
  community: { id: 4, slug: 'khun-sathan', name: { th: 'ขุนสถาน', en: 'Khun Sathan' }, status: 'active' },
  profile: {
    tagline: { th: 'คำโปรย', en: 'Tagline' }, story: { th: 'เรื่องราว', en: null }, storyDetails: null, schedule: null,
    establishedYear: 2012, registrationOpen: true, glocalStatus: 'draft', isFeatured: false, glocalOrder: 2, version: 3
  },
  images: [image(12, 'gallery', 2), image(11, 'gallery', 1), image(10, 'cover')],
  timeline: [{ id: 21, periodLabel: '2024', title: { th: 'เริ่ม', en: null }, description: null, image: null }],
  videos: [{ id: 31, provider: 'youtube', key: 'dQw4w9WgXcQ', title: { th: 'วิดีโอ', en: 'Video' }, thumbnail: null }],
  links: [{ id: 41, kind: 'phone', value: '0812345678', label: { th: 'โทร', en: null }, isPublic: false, displayPosition: 1 }],
  ...overrides
});
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
};
const refused = (message, status) => new ApiError(message, API_ERROR_TYPES.SERVER_ERROR, status);
const ready = async (communityId = 4) => {
  const hook = renderHook(({ id }) => useCommunityProfile(id), { initialProps: { id: communityId } });
  await waitFor(() => expect(hook.result.current.status).toBe('ready'));
  return hook;
};

beforeEach(() => {
  jest.resetAllMocks();
  communitiesService.getProfile.mockResolvedValue(payload());
});

test('loads the editor data', async () => {
  const { result } = await ready();

  expect(communitiesService.getProfile).toHaveBeenCalledWith(4);
  const { data } = result.current;
  expect(data.community).toEqual({ id: 4, slug: 'khun-sathan', name: { th: 'ขุนสถาน', en: 'Khun Sathan' }, status: 'active' });
  expect(data.profile.tagline).toEqual({ th: 'คำโปรย', en: 'Tagline' });
  expect(data.profile.story).toEqual({ th: 'เรื่องราว', en: '' });
  expect(data.profile.storyDetails).toEqual({ th: '', en: '' });
  expect(data.profile).toMatchObject({ establishedYear: 2012, registrationOpen: true, glocalStatus: 'draft', glocalOrder: 2, version: 3 });
  expect(data.cover.id).toBe(10);
  expect(data.gallery.map(entry => entry.id)).toEqual([11, 12]);
  expect(data.gallery[0].alt).toEqual({ th: 'alt 11', en: '' });
  expect(data.timeline[0]).toMatchObject({ id: 21, periodLabel: '2024', title: { th: 'เริ่ม', en: '' }, description: { th: '', en: '' }, image: null });
  expect(data.videos[0]).toMatchObject({ id: 31, videoKey: 'dQw4w9WgXcQ', thumbnail: null });
  expect(data.links[0]).toMatchObject({ id: 41, kind: 'phone', isPublic: false });
  expect(result.current.error).toBeNull();
});

test('loads nothing without a community and reports a failed load', async () => {
  const none = renderHook(() => useCommunityProfile(null));
  expect(none.result.current.status).toBe('idle');
  expect(communitiesService.getProfile).not.toHaveBeenCalled();

  communitiesService.getProfile.mockRejectedValue(refused('Not allowed', 403));
  const { result } = renderHook(() => useCommunityProfile(4));
  await waitFor(() => expect(result.current.status).toBe('failed'));
  expect(result.current.error).toBe('Not allowed');
  expect(result.current.data).toBeNull();
});

test('saves with the current version', async () => {
  communitiesService.updateProfile.mockResolvedValue({});
  const { result } = await ready();
  communitiesService.getProfile.mockResolvedValue(payload({ profile: { ...payload().profile, version: 4 } }));

  let saved;
  await act(async () => { saved = await result.current.saveProfile({ tagline: { th: 'ใหม่', en: 'New' } }); });

  expect(saved).toBe(true);
  expect(communitiesService.updateProfile).toHaveBeenCalledWith(4, { version: 3, tagline: { th: 'ใหม่', en: 'New' } });
  expect(result.current.data.profile.version).toBe(4);
  expect(result.current.notice).toBeTruthy();
  expect(result.current.error).toBeNull();
});

test('shows the conflict message and reloads after 409', async () => {
  communitiesService.updateProfile.mockRejectedValue(refused('This page was changed by someone else', 409));
  const { result } = await ready();
  communitiesService.getProfile.mockResolvedValue(payload({ profile: { ...payload().profile, version: 5 } }));

  let saved;
  await act(async () => { saved = await result.current.saveProfile({ story: { th: 'ของฉัน', en: '' } }); });

  expect(saved).toBe(false);
  expect(result.current.error).toBe('Someone else changed this page. Reload to see the latest.');
  expect(result.current.conflict).toBe(true);
  expect(communitiesService.getProfile).toHaveBeenCalledTimes(2);
  expect(result.current.data.profile.version).toBe(5);

  communitiesService.updateProfile.mockResolvedValue({});
  await act(async () => { await result.current.saveProfile({ story: { th: 'ของฉัน', en: '' } }); });
  expect(communitiesService.updateProfile).toHaveBeenLastCalledWith(4, { version: 5, story: { th: 'ของฉัน', en: '' } });
  expect(result.current.conflict).toBe(false);
});

test('shows the server message for a refusal that is not a version conflict', async () => {
  communitiesService.updateProfile.mockRejectedValue(refused('This community is archived', 409));
  const { result } = await ready();

  await act(async () => { await result.current.saveProfile({ tagline: { th: 'x', en: 'x' } }); });

  expect(result.current.error).toBe('This community is archived');
  expect(result.current.conflict).toBe(false);
  expect(communitiesService.getProfile).toHaveBeenCalledTimes(1);
});

test('shows the publishing message from the server', async () => {
  communitiesService.updateGlocalSettings.mockRejectedValue(refused('A published page needs a tagline, a story and a cover', 409));
  const { result } = await ready();

  let saved;
  await act(async () => { saved = await result.current.saveGlocalSettings({ glocalStatus: 'published', isFeatured: false, glocalOrder: 2 }); });

  expect(saved).toBe(false);
  expect(communitiesService.updateGlocalSettings).toHaveBeenCalledWith(4, { glocalStatus: 'published', isFeatured: false, glocalOrder: 2 });
  expect(result.current.error).toBe('A published page needs a tagline, a story and a cover');
  expect(result.current.data.profile.glocalStatus).toBe('draft');
});

test('reloads after an order conflict', async () => {
  communitiesService.reorderTimeline.mockRejectedValue(refused('The order does not match the current items', 409));
  const { result } = await ready();
  const added = payload({
    timeline: [...payload().timeline, { id: 22, periodLabel: '2025', title: { th: 'ใหม่', en: null }, description: null, image: null }]
  });
  communitiesService.getProfile.mockResolvedValue(added);

  let done;
  await act(async () => { done = await result.current.timeline.reorder([21]); });

  expect(done).toBe(false);
  expect(communitiesService.reorderTimeline).toHaveBeenCalledWith(4, [21]);
  expect(communitiesService.getProfile).toHaveBeenCalledTimes(2);
  expect(result.current.data.timeline.map(item => item.id)).toEqual([21, 22]);
  expect(result.current.error).toBe('The order does not match the current items');
});

test('list actions create, update, remove and reorder, then reload', async () => {
  Object.values(communitiesService).forEach(fn => fn.mockResolvedValue({}));
  communitiesService.getProfile.mockResolvedValue(payload());
  const { result } = await ready();

  await act(async () => { await result.current.timeline.create({ periodLabel: '2026', title: { th: 'ก', en: '' }, description: { th: '', en: '' } }); });
  await act(async () => { await result.current.videos.create({ url: 'https://youtu.be/dQw4w9WgXcQ', title: { th: 'ว', en: '' } }); });
  await act(async () => { await result.current.links.update(41, { kind: 'phone', value: '0812345678', label: { th: '', en: '' }, isPublic: true }); });
  await act(async () => { await result.current.videos.remove(31); });
  await act(async () => { await result.current.links.reorder([41]); });

  expect(communitiesService.createTimelineItem).toHaveBeenCalledWith(4, { periodLabel: '2026', title: { th: 'ก', en: '' }, description: { th: '', en: '' } });
  expect(communitiesService.createVideo).toHaveBeenCalledWith(4, { url: 'https://youtu.be/dQw4w9WgXcQ', title: { th: 'ว', en: '' } });
  expect(communitiesService.updateLink).toHaveBeenCalledWith(4, 41, { kind: 'phone', value: '0812345678', label: { th: '', en: '' }, isPublic: true });
  expect(communitiesService.deleteVideo).toHaveBeenCalledWith(4, 31);
  expect(communitiesService.reorderLinks).toHaveBeenCalledWith(4, [41]);
  expect(communitiesService.getProfile).toHaveBeenCalledTimes(6);
});

test('image actions call the matching routes', async () => {
  Object.values(communitiesService).forEach(fn => fn.mockResolvedValue({}));
  communitiesService.getProfile.mockResolvedValue(payload());
  const { result } = await ready();
  const file = new File(['x'], 'a.png', { type: 'image/png' });

  await act(async () => { await result.current.images.uploadCover(file); });
  await act(async () => { await result.current.images.reorder([12, 11]); });
  await act(async () => { await result.current.images.updateAlt(11, { th: 'ก', en: 'a' }); });
  await act(async () => { await result.current.images.remove(11); });
  await act(async () => { await result.current.images.uploadTimelineImage(21, file); });
  await act(async () => { await result.current.images.removeTimelineImage(21); });
  await act(async () => { await result.current.images.uploadVideoThumbnail(31, file); });
  await act(async () => { await result.current.images.removeVideoThumbnail(31); });

  expect(communitiesService.uploadCover).toHaveBeenCalledWith(4, file);
  expect(communitiesService.reorderGallery).toHaveBeenCalledWith(4, [12, 11]);
  expect(communitiesService.updateImageAlt).toHaveBeenCalledWith(4, 11, { th: 'ก', en: 'a' });
  expect(communitiesService.deleteGalleryImage).toHaveBeenCalledWith(4, 11);
  expect(communitiesService.uploadTimelineImage).toHaveBeenCalledWith(4, 21, file);
  expect(communitiesService.removeTimelineImage).toHaveBeenCalledWith(4, 21);
  expect(communitiesService.uploadVideoThumbnail).toHaveBeenCalledWith(4, 31, file);
  expect(communitiesService.removeVideoThumbnail).toHaveBeenCalledWith(4, 31);
});

test('a refused batch leaves the gallery unchanged', async () => {
  communitiesService.uploadGalleryImages.mockRejectedValue(refused('This file is too large.', 413));
  const { result } = await ready();
  const before = result.current.data;
  const files = Array.from({ length: 10 }, (_, index) => new File(['x'], `${index}.png`, { type: 'image/png' }));

  let done;
  await act(async () => { done = await result.current.images.uploadGallery(files); });

  expect(done).toBe(false);
  expect(communitiesService.uploadGalleryImages).toHaveBeenCalledWith(4, files);
  expect(result.current.error).toContain('This file is too large.');
  expect(result.current.error).toMatch(/10/);
  expect(result.current.error).toMatch(/60/);
  expect(result.current.data).toBe(before);
  expect(communitiesService.getProfile).toHaveBeenCalledTimes(1);
});

test('a gallery refusal at the 60 image limit keeps the server message', async () => {
  communitiesService.uploadGalleryImages.mockRejectedValue(refused('A gallery holds at most 60 images', 409));
  const { result } = await ready();

  await act(async () => { await result.current.images.uploadGallery([new File(['x'], 'a.png')]); });

  expect(result.current.error).toBe('A gallery holds at most 60 images');
});

test('ignores results for a community that is no longer selected', async () => {
  const slowLoad = deferred();
  communitiesService.getProfile.mockImplementation(id => (id === 4 ? slowLoad.promise : Promise.resolve(payload({
    community: { id: 5, slug: 'other', name: { th: 'อื่น', en: 'Other' }, status: 'active' }
  }))));
  const { result, rerender } = renderHook(({ id }) => useCommunityProfile(id), { initialProps: { id: 4 } });
  rerender({ id: 5 });
  await waitFor(() => expect(result.current.status).toBe('ready'));
  await act(async () => slowLoad.resolve(payload()));

  expect(result.current.data.community.id).toBe(5);
});

test('ignores a save that finishes after another community was selected', async () => {
  const slowSave = deferred();
  communitiesService.updateProfile.mockReturnValue(slowSave.promise);
  const { result, rerender } = await ready();
  communitiesService.getProfile.mockResolvedValue(payload({
    community: { id: 5, slug: 'other', name: { th: 'อื่น', en: 'Other' }, status: 'active' }
  }));

  let saving;
  act(() => { saving = result.current.saveProfile({ tagline: { th: 'x', en: 'x' } }); });
  rerender({ id: 5 });
  await waitFor(() => expect(result.current.data?.community.id).toBe(5));
  slowSave.reject(refused('Boom', 500));
  let saved;
  await act(async () => { saved = await saving; });

  expect(saved).toBe(false);
  expect(result.current.error).toBeNull();
  expect(result.current.notice).toBeNull();
  expect(result.current.pending).toBe(false);
  expect(communitiesService.getProfile).toHaveBeenCalledTimes(2);
});

test('does not start a second change while one is pending', async () => {
  const slowSave = deferred();
  communitiesService.updateProfile.mockReturnValue(slowSave.promise);
  const { result } = await ready();

  let first, second;
  act(() => { first = result.current.saveProfile({ tagline: { th: 'a', en: 'a' } }); });
  await act(async () => { second = await result.current.saveProfile({ tagline: { th: 'b', en: 'b' } }); });
  await act(async () => { slowSave.resolve({}); await first; });

  expect(second).toBe(false);
  expect(communitiesService.updateProfile).toHaveBeenCalledTimes(1);
});

test('saves the first edit of a page with no profile row using version 0', async () => {
  communitiesService.getProfile.mockResolvedValue(payload({ profile: { ...payload().profile, tagline: null, version: 0 } }));
  communitiesService.updateProfile.mockResolvedValue({});
  const { result } = await ready();

  await act(async () => { await result.current.saveProfile({ tagline: { th: 'ก', en: '' } }); });

  expect(communitiesService.updateProfile).toHaveBeenCalledWith(4, { version: 0, tagline: { th: 'ก', en: '' } });
});

test('a different 409 does not start the conflict flow', async () => {
  communitiesService.updateProfile.mockRejectedValue(refused('A published page needs a tagline, a story and a cover', 409));
  const { result } = await ready();

  await act(async () => { await result.current.saveProfile({ tagline: { th: 'x', en: 'x' } }); });

  expect(result.current.error).toBe('A published page needs a tagline, a story and a cover');
  expect(result.current.conflict).toBe(false);
  expect(communitiesService.getProfile).toHaveBeenCalledTimes(1);
});
