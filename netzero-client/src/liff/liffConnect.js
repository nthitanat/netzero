import axios from 'axios';
import { createLineApi } from '../api/line';
import { AUTH_LOGIN, AUTH_LOGOUT } from '../api/endpoints';

// Calls made outside the LIFF session (design 6.4, 6.13):
// - a password sign-in whose website pair is held only in memory by the page, used for one
//   connect call and then signed out. It is never installed in any session coordinator and
//   never reaches IndexedDB or the website's storage;
// - undo, which proves the person with a LINE ID token only.
// Failures keep only the status, the code and the server message: never the request, whose
// body holds the password or the ID token.
function safeFailure(error) {
  const status = error?.response?.status;
  const code = error?.response?.data?.code;
  const message = error?.response?.data?.message;
  const safe = new Error(typeof message === 'string' && message ? message : 'Request failed');
  if (Number.isInteger(status)) {
    const data = {};
    if (typeof code === 'string') data.code = code;
    if (typeof message === 'string') data.message = message;
    safe.response = { status, data };
  }
  return safe;
}

export function createLiffConnect({ baseURL = process.env.REACT_APP_API_BASE_URL, adapter } = {}) {
  const options = { baseURL, timeout: 10000, headers: { 'Content-Type': 'application/json' } };
  if (adapter) options.adapter = adapter;
  const http = axios.create(options);
  const guard = async request => { try { return await request(); } catch (error) { throw safeFailure(error); } };
  const withBearer = accessToken =>
    axios.create({ ...options, headers: { ...options.headers, Authorization: 'Bearer ' + accessToken } });

  return {
    http,
    passwordSignIn: ({ email, password }) => guard(async () => {
      const { data: result } = await http.post(AUTH_LOGIN, { email, password });
      if (!result?.success || !result.data?.accessToken) throw new Error('Sign-in was not completed');
      return result.data;
    }),
    // Sends { idToken, confirm: true } with the temporary pair's access token.
    link: (pair, idToken) => guard(() => createLineApi(withBearer(pair.accessToken)).link(idToken)),
    signOut: pair => guard(async () => (await http.post(AUTH_LOGOUT, { refreshToken: pair.refreshToken })).data.data),
    undo: (idToken, undoId) => guard(() => createLineApi(http).undo(idToken, undoId))
  };
}

export const liffConnect = createLiffConnect();
