import { axiosInstance } from './client';
import { ApiError } from './types';
import { fetchAllPages } from './paging';

const baseUrl = '/api/v1/communities';

/**
 * Communities API (design section 7). Every method resolves to the response's `data`
 * and rejects with an ApiError carrying the server's message and HTTP status.
 *
 * Community: { id, slug, name: { th, en }, type, region, province, status, members?, activeHeadCount? }
 * ManagedMember: { userId, firstName, lastName, email? (admins only), displayName: { th, en },
 *   title: { th, en }, expertise: [{ th, en }], photoUrl, role, showOnGlocal, displayOrder,
 *   joinedAt, glocalConsent }
 */
async function request(send) {
  try {
    const response = await send();
    return response.data.data;
  } catch (error) {
    throw ApiError.fromAxiosError(error);
  }
}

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

  /** Adds an existing account by exact email. @param {{ email: string, role: 'head' | 'member' }} member */
  addMember(communityId, { email, role }) {
    return request(() => axiosInstance.post(`${baseUrl}/${communityId}/members`, { email, role }));
  },

  /** @param {object} updates API-shaped member fields; showOnGlocal true also needs memberAgreed true */
  updateMember(communityId, userId, updates) {
    return request(() => axiosInstance.patch(`${baseUrl}/${communityId}/members/${userId}`, updates));
  },

  /** @returns {Promise<void>} */
  async removeMember(communityId, userId) {
    await request(() => axiosInstance.delete(`${baseUrl}/${communityId}/members/${userId}`));
  }
};

export default communitiesService;
