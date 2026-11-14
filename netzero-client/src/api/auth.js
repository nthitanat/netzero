import { axiosInstance } from './client';
import { authHttp, sessionCoordinator } from './sessionCoordinator';

function safeError(error) {
  const status = error.response?.status || 0;
  const message = error.response?.data?.message || (error.request
    ? 'Network error. Please check your connection.' : error.message || 'Authentication failed');
  return Object.assign(new Error(message), { status, code: error.response?.data?.code || error.code,
    errors: error.response?.data?.errors || [] });
}

class AuthService {
  async signIn(route, input) {
    const attempt = await sessionCoordinator.beginSignIn();
    try {
      const { data: result } = await authHttp.post('/api/v1/auth/' + route, input);
      if (!result.success) throw new Error('Sign-in was not completed');
      await sessionCoordinator.installSession({ pair: result.data, user: result.data?.user, ...attempt });
      return result;
    } catch (error) { throw safeError(error); }
  }

  register(userData) { return this.signIn('register', userData); }
  login(credentials) { return this.signIn('login', credentials); }

  async verifyToken() {
    const expected = await sessionCoordinator.current();
    const reply = await axiosInstance.get('/api/v1/auth/verify', { expectedAuthGeneration: expected.generation });
    if (reply.data.success && reply.data.data?.user) {
      await sessionCoordinator.updateUser(reply.data.data.user, reply.config.authSession);
    }
    return reply.data;
  }

  async restore() {
    // Clear obsolete access-only state once. Current credentials have one durable owner.
    try { localStorage.removeItem('authToken'); localStorage.removeItem('userData'); } catch {}
    let state;
    try {
      state = await sessionCoordinator.ensureAccess();
      if (state.pair) await this.verifyToken();
    } catch (error) {
      const expected = error.config?.authSession || state;
      if (expected && (error.response?.status === 401 || error.response?.data?.code === 'REAUTHENTICATION_REQUIRED')) {
        await sessionCoordinator.forget(expected);
      }
    }
    return sessionCoordinator.current();
  }

  async refreshToken() {
    const state = await sessionCoordinator.renewSession({ force: true });
    return { success: true, data: { ...state.pair, token: state.pair.accessToken, user: state.user } };
  }

  logout() { return sessionCoordinator.signOut(); }
  subscribe(listener) { return sessionCoordinator.subscribe(listener); }
  readSession() { return sessionCoordinator.readSession(); }
  getToken() { return this.readSession().pair?.accessToken || null; }
  getUserData() { return this.readSession().user; }
  isAuthenticated() { return Boolean(this.getToken() && this.getUserData()); }
  hasRole(role) { return this.getUserData()?.role === role; }
  isAdmin() { return this.hasRole('admin'); }
  clearAuthData(expected = this.readSession()) { return sessionCoordinator.forget(expected); }
  saveUser(user, expected = this.readSession()) { return sessionCoordinator.updateUser(user, expected); }
  getAuthHeaders() { const token = this.getToken(); return token ? { Authorization: 'Bearer ' + token } : {}; }
  isTokenExpired() { return (this.readSession().pair?.accessTokenExpiresAt || 0) <= Math.floor(Date.now() / 1000); }
}

export const authService = new AuthService();
export default authService;
