import { axiosInstance } from './client';
import { ApiError } from './types';
import { fetchAllPages } from './paging';
import { uploadImages } from './imageUpload';

const baseUrl = '/api/v1/communities';

/**
 * Communities API (design section 7). Every method resolves to the response's `data`
 * and rejects with an ApiError carrying the server's message and HTTP status.
 *
 * Community: { id, slug, name: { th, en }, type, region, province, status, members?, activeHeadCount? }
 * ManagedMember: { memberId, userId (null for a profile-only member), hasAccount, firstName, lastName (null without an account),
 *   email? (admins only), displayName: { th, en }, title: { th, en }, occupation: { th, en }, expertise: [{ th, en }],
 *   cuAlumni, cuDetails: { researchProjects, collaborations, advisor, faculty, major, graduationYear } | null,
 *   photo: { url, version } | null, role, isLeader, showOnGlocal, displayOrder, joinedAt, linkedAt, glocalConsent }
 */
async function send(call) {
  try {
    const response = await call();
    return response.data;
  } catch (error) {
    throw ApiError.fromAxiosError(error);
  }
}

const request = async call => (await send(call))?.data;

/** Image uploads refuse with the shared upload messages (see imageUpload.js). */
const upload = async (path, field, files, method) =>
  (await uploadImages({ path: `${baseUrl}/${path}`, field, files, method }))?.data;

const listPages = path =>
  fetchAllPages(page => request(() => axiosInstance.get(path, { params: page })));

export const communitiesService = {
  /** @returns {Promise<Array<{ community: object, role: 'head' | 'member' }>>} the caller's memberships */
  getMyMemberships() {
    return request(() => axiosInstance.get(`${baseUrl}/my`));
  },

  /** @returns {Promise<object[]>} every active community, with its public members */
  listActiveCommunities() {
    return listPages(baseUrl);
  },

  /** Admin only. @returns {Promise<object[]>} every community, archived ones included, with activeHeadCount */
  listAllCommunities() {
    return listPages(`${baseUrl}/admin/list`);
  },

  /** Admin only. @param {{ slug, nameTh, nameEn, type?, region?, province? }} input */
  createCommunity(input) {
    return request(() => axiosInstance.post(baseUrl, input));
  },

  /** Admin only. @param {{ nameTh?, nameEn?, type?, region?, province?, status? }} updates */
  updateCommunity(communityId, updates) {
    return request(() => axiosInstance.patch(`${baseUrl}/${communityId}`, updates));
  },

  /** Heads of the community and admins. @returns {Promise<object[]>} managed members */
  listMembers(communityId) {
    return request(() => axiosInstance.get(`${baseUrl}/${communityId}/members`));
  },

  /**
   * Adds a member: an existing account by exact email, or a profile-only member (no account, role member); the profile's fields
   * (displayName and optional title, occupation, expertise, ...) are posted flat, with no wrapper.
   * @param {{ email: string, role: 'head' | 'member' } | { profile: object }} member
   */
  addMember(communityId, member) {
    const body = member.profile ? { ...member.profile } : { email: member.email, role: member.role };
    return request(() => axiosInstance.post(`${baseUrl}/${communityId}/members`, body));
  },

  /** @param {object} updates API-shaped member fields; showOnGlocal true also needs memberAgreed true */
  updateMember(communityId, memberId, updates) {
    return request(() => axiosInstance.patch(`${baseUrl}/${communityId}/members/${memberId}`, updates));
  },

  /** @returns {Promise<void>} */
  async removeMember(communityId, memberId) {
    await request(() => axiosInstance.delete(`${baseUrl}/${communityId}/members/${memberId}`));
  },

  /** Links a profile-only member to an existing account by exact email. */
  linkMemberAccount(communityId, memberId, email) {
    return request(() => axiosInstance.put(`${baseUrl}/${communityId}/members/${memberId}/account`, { email }));
  },

  unlinkMemberAccount(communityId, memberId) {
    return request(() => axiosInstance.delete(`${baseUrl}/${communityId}/members/${memberId}/account`));
  },

  uploadMemberPhoto(communityId, memberId, file) {
    return upload(`${communityId}/members/${memberId}/photo`, 'photo', file, 'put');
  },

  removeMemberPhoto(communityId, memberId) {
    return request(() => axiosInstance.delete(`${baseUrl}/${communityId}/members/${memberId}/photo`));
  },

  /** Signed-in preview of a member's photo. @returns {Promise<Blob>} */
  fetchMemberPhoto(communityId, memberId) {
    return send(() =>
      axiosInstance.get(`${baseUrl}/${communityId}/members/${memberId}/photo`, { responseType: 'blob' })
    );
  },

  /** Heads and admins. @returns {Promise<object>} the whole editable profile, drafts included */
  getProfile(communityId) {
    return request(() => axiosInstance.get(`${baseUrl}/${communityId}/profile`));
  },

  /** @param {{ version: number }} fields text fields plus the profile version; a stale version is a 409 */
  updateProfile(communityId, { version, ...fields }) {
    return request(() => axiosInstance.patch(`${baseUrl}/${communityId}/profile`, { version, ...fields }));
  },

  /** Admin only. @param {{ glocalStatus, isFeatured, glocalOrder }} settings */
  updateGlocalSettings(communityId, { glocalStatus, isFeatured, glocalOrder }) {
    return request(() =>
      axiosInstance.patch(`${baseUrl}/${communityId}/glocal`, { glocalStatus, isFeatured, glocalOrder })
    );
  },

  createTimelineItem(communityId, item) {
    return request(() => axiosInstance.post(`${baseUrl}/${communityId}/timeline`, item));
  },
  updateTimelineItem(communityId, itemId, updates) {
    return request(() => axiosInstance.patch(`${baseUrl}/${communityId}/timeline/${itemId}`, updates));
  },
  deleteTimelineItem(communityId, itemId) {
    return request(() => axiosInstance.delete(`${baseUrl}/${communityId}/timeline/${itemId}`));
  },
  /** @param {number[]} ids the full ordered list; a list that no longer matches is a 409 */
  reorderTimeline(communityId, ids) {
    return request(() => axiosInstance.put(`${baseUrl}/${communityId}/timeline/order`, { ids }));
  },

  createVideo(communityId, video) {
    return request(() => axiosInstance.post(`${baseUrl}/${communityId}/videos`, video));
  },
  updateVideo(communityId, videoId, updates) {
    return request(() => axiosInstance.patch(`${baseUrl}/${communityId}/videos/${videoId}`, updates));
  },
  deleteVideo(communityId, videoId) {
    return request(() => axiosInstance.delete(`${baseUrl}/${communityId}/videos/${videoId}`));
  },
  reorderVideos(communityId, ids) {
    return request(() => axiosInstance.put(`${baseUrl}/${communityId}/videos/order`, { ids }));
  },

  createLink(communityId, link) {
    return request(() => axiosInstance.post(`${baseUrl}/${communityId}/links`, link));
  },
  updateLink(communityId, linkId, updates) {
    return request(() => axiosInstance.patch(`${baseUrl}/${communityId}/links/${linkId}`, updates));
  },
  deleteLink(communityId, linkId) {
    return request(() => axiosInstance.delete(`${baseUrl}/${communityId}/links/${linkId}`));
  },
  reorderLinks(communityId, ids) {
    return request(() => axiosInstance.put(`${baseUrl}/${communityId}/links/order`, { ids }));
  },

  /** Replaces and retires the old cover. */
  uploadCover(communityId, file) {
    return upload(`${communityId}/images/cover`, 'cover', file);
  },
  /** Up to 10 files per request; one refused file refuses the batch. */
  uploadGalleryImages(communityId, files) {
    return upload(`${communityId}/images/gallery`, 'images', files);
  },
  /** @param {number[]} imageIds the full ordered gallery */
  reorderGallery(communityId, imageIds) {
    return request(() => axiosInstance.put(`${baseUrl}/${communityId}/images/gallery/order`, { imageIds }));
  },
  updateImageAlt(communityId, imageId, alt) {
    return request(() => axiosInstance.patch(`${baseUrl}/${communityId}/images/${imageId}`, { alt }));
  },
  deleteGalleryImage(communityId, imageId) {
    return request(() => axiosInstance.delete(`${baseUrl}/${communityId}/images/${imageId}`));
  },

  uploadTimelineImage(communityId, itemId, file) {
    return upload(`${communityId}/timeline/${itemId}/image`, 'image', file, 'put');
  },
  removeTimelineImage(communityId, itemId) {
    return request(() => axiosInstance.delete(`${baseUrl}/${communityId}/timeline/${itemId}/image`));
  },
  uploadVideoThumbnail(communityId, videoId, file) {
    return upload(`${communityId}/videos/${videoId}/thumbnail`, 'thumbnail', file, 'put');
  },
  removeVideoThumbnail(communityId, videoId) {
    return request(() => axiosInstance.delete(`${baseUrl}/${communityId}/videos/${videoId}/thumbnail`));
  }
};

export default communitiesService;
