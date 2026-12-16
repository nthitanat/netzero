import React, { createContext, useContext, useReducer, useRef, useEffect, useCallback } from 'react';
import { authService } from '../api/auth';
import { userService } from '../api/users';
import { communitiesService } from '../api/communities';

// Action types for authentication state management
const AUTH_ACTIONS = {
  SET_LOADING: 'SET_LOADING',
  SET_USER: 'SET_USER',
  SET_ERROR: 'SET_ERROR',
  CLEAR_ERROR: 'CLEAR_ERROR',
  LOGOUT: 'LOGOUT',
  UPDATE_USER: 'UPDATE_USER',
  SET_MEMBERSHIPS: 'SET_MEMBERSHIPS'
};

// Initial authentication state
const initialState = {
  user: null,
  isAuthenticated: false,
  isLoading: true,
  error: null,
  // Community memberships: display only; the server decides every right (design section 13).
  memberships: [],
  membershipStatus: 'idle'
};

// Authentication reducer to manage state changes
const authReducer = (state, action) => {
  switch (action.type) {
    case AUTH_ACTIONS.SET_LOADING:
      return {
        ...state,
        isLoading: action.payload,
        error: null
      };

    case AUTH_ACTIONS.SET_USER: {
      // A different account never inherits the previous account's memberships, not even for one render.
      const accountChanged = (state.user?.id ?? null) !== (action.payload?.id ?? null);
      return {
        ...state,
        user: action.payload,
        isAuthenticated: !!action.payload,
        isLoading: false,
        error: null,
        ...(accountChanged && { memberships: [], membershipStatus: 'idle' })
      };
    }

    case AUTH_ACTIONS.SET_ERROR:
      return {
        ...state,
        error: action.payload,
        isLoading: false
      };

    case AUTH_ACTIONS.CLEAR_ERROR:
      return {
        ...state,
        error: null
      };

    case AUTH_ACTIONS.LOGOUT:
      return {
        ...state,
        user: null,
        isAuthenticated: false,
        isLoading: false,
        error: null,
        memberships: [],
        membershipStatus: 'idle'
      };

    case AUTH_ACTIONS.SET_MEMBERSHIPS:
      return {
        ...state,
        memberships: action.payload.memberships,
        membershipStatus: action.payload.status
      };

    case AUTH_ACTIONS.UPDATE_USER:
      return {
        ...state,
        user: action.payload,
        isAuthenticated: true,
        error: null
      };

    default:
      return state;
  }
};

// Create authentication context
const AuthContext = createContext(null);

// Authentication provider component
export const AuthProvider = ({ children }) => {
  const [state, dispatch] = useReducer(authReducer, initialState);

  const action = useRef(0);

  useEffect(() => {
    let active = true;
    const unsubscribe = authService.subscribe(session => {
      if (active) dispatch({ type: AUTH_ACTIONS.SET_USER, payload: session.user });
    });
    const revision = action.current;
    authService.restore().then(session => {
      if (active && action.current === revision) dispatch({ type: AUTH_ACTIONS.SET_USER, payload: session.user });
    }).catch(() => {
      if (active && action.current === revision) dispatch({ type: AUTH_ACTIONS.SET_ERROR, payload: 'Session storage is unavailable' });
    });
    return () => { active = false; unsubscribe(); };
  }, []);

  const signIn = useCallback(async (method, input) => {
    const revision = ++action.current;
    dispatch({ type: AUTH_ACTIONS.SET_LOADING, payload: true });
    try {
      const response = await authService[method](input);
      if (action.current !== revision) return { success: false, error: 'The active sign-in changed' };
      const user = response.data.user;
      dispatch({ type: AUTH_ACTIONS.SET_USER, payload: user });
      return { success: true, user };
    } catch (error) {
      if (action.current === revision) dispatch({ type: AUTH_ACTIONS.SET_ERROR, payload: error.message });
      return { success: false, error: error.message };
    }
  }, []);
  const login = useCallback(credentials => signIn('login', credentials), [signIn]);
  const register = useCallback(input => signIn('register', input), [signIn]);

  const logout = useCallback(async () => {
    const revision = ++action.current;
    try {
      const result = await authService.logout();
      if (action.current === revision && !authService.isAuthenticated() && result.revocation === 'unconfirmed') {
        dispatch({ type: AUTH_ACTIONS.SET_ERROR, payload: 'Signed out here. Server sign-out could not be confirmed.' });
      }
      return result;
    } catch {
      if (action.current === revision) dispatch({ type: AUTH_ACTIONS.SET_ERROR, payload: 'Could not clear this session. Please retry.' });
      return { success: false, revocation: 'unconfirmed' };
    }
  }, []);

  // Update user profile function
  const updateProfile = useCallback(async (userData) => {
    const generation = authService.readSession().generation;
    dispatch({ type: AUTH_ACTIONS.CLEAR_ERROR });

    try {
      const response = await userService.updateCurrentUser(userData);
      
      if (authService.readSession().generation !== generation) return { success: false, error: 'The active sign-in changed' };
      if (response.success && response.data.user) {
        dispatch({ type: AUTH_ACTIONS.UPDATE_USER, payload: response.data.user });
        return { success: true, user: response.data.user };
      } else {
        throw new Error(response.message || 'Profile update failed');
      }
    } catch (error) {
      if (authService.readSession().generation !== generation) return { success: false, error: error.message };
      const errorMessage = error.message || 'Profile update failed. Please try again.';
      dispatch({ type: AUTH_ACTIONS.SET_ERROR, payload: errorMessage });
      return { success: false, error: errorMessage };
    }
  }, []);

  // Update password function
  const updatePassword = useCallback(async (passwordData) => {
    const generation = authService.readSession().generation;
    dispatch({ type: AUTH_ACTIONS.CLEAR_ERROR });

    try {
      const response = await userService.updateCurrentUserPassword(passwordData);
      
      if (authService.readSession().generation !== generation) return { success: false, error: 'The active sign-in changed' };
      if (response.success) {
        return { success: true, message: response.message };
      } else {
        throw new Error(response.message || 'Password update failed');
      }
    } catch (error) {
      if (authService.readSession().generation !== generation) return { success: false, error: error.message };
      const errorMessage = error.message || 'Password update failed. Please try again.';
      dispatch({ type: AUTH_ACTIONS.SET_ERROR, payload: errorMessage });
      return { success: false, error: errorMessage };
    }
  }, []);

  // Delete account function
  const deleteAccount = useCallback(async () => {
    const generation = authService.readSession().generation;
    dispatch({ type: AUTH_ACTIONS.CLEAR_ERROR });

    try {
      const response = await userService.deleteCurrentUser();
      
      if (response.success) {
        return { success: true, message: response.message };
      } else {
        throw new Error('Account deletion failed');
      }
    } catch (error) {
      if (authService.readSession().generation !== generation) return { success: false, error: error.message };
      const errorMessage = error.message || 'Account deletion failed. Please try again.';
      dispatch({ type: AUTH_ACTIONS.SET_ERROR, payload: errorMessage });
      return { success: false, error: errorMessage };
    }
  }, []);

  // Refresh user data
  const refreshUser = useCallback(async () => {
    const generation = authService.readSession().generation;
    try {
      const response = await userService.getCurrentUser();
      
      if (authService.readSession().generation !== generation) return { success: false, error: 'The active sign-in changed' };
      if (response.success && response.data.user) {
        dispatch({ type: AUTH_ACTIONS.SET_USER, payload: response.data.user });
        return { success: true };
      } else {
        throw new Error('Failed to refresh user data');
      }
    } catch (error) {
      if (authService.readSession().generation !== generation) return { success: false, error: error.message };
      return { success: false, error: error.message };
    }
  }, []);

  // Loads the signed-in account's community memberships. Every result is dropped when the
  // session generation or account changed while it was pending, or when `isCurrent` says so.
  // A failure never signs anyone out; on first load it only leaves the community menus hidden.
  // A refresh keeps the current memberships until its result arrives, and keeps them if it fails.
  const loadMemberships = useCallback(async (userId, { isCurrent = () => true, refresh = false } = {}) => {
    const generation = authService.readSession().generation;
    const stillCurrent = () => isCurrent() && authService.readSession().generation === generation &&
      authService.readSession().user?.id === userId;
    if (!refresh && stillCurrent()) {
      dispatch({ type: AUTH_ACTIONS.SET_MEMBERSHIPS, payload: { memberships: [], status: 'loading' } });
    }
    try {
      const memberships = await communitiesService.getMyMemberships();
      if (stillCurrent()) {
        dispatch({ type: AUTH_ACTIONS.SET_MEMBERSHIPS, payload: { memberships: memberships || [], status: 'ready' } });
      }
    } catch {
      if (!refresh && stillCurrent()) {
        dispatch({ type: AUTH_ACTIONS.SET_MEMBERSHIPS, payload: { memberships: [], status: 'failed' } });
      }
    }
  }, []);

  const signedInUserId = state.user?.id;
  useEffect(() => {
    if (!signedInUserId) {
      dispatch({ type: AUTH_ACTIONS.SET_MEMBERSHIPS, payload: { memberships: [], status: 'idle' } });
      return undefined;
    }
    let current = true;
    loadMemberships(signedInUserId, { isCurrent: () => current });
    return () => { current = false; };
  }, [signedInUserId, loadMemberships]);

  const refreshMemberships = useCallback(async () => {
    if (signedInUserId) await loadMemberships(signedInUserId, { refresh: true });
  }, [signedInUserId, loadMemberships]);

  // Clear error function
  const clearError = useCallback(() => {
    dispatch({ type: AUTH_ACTIONS.CLEAR_ERROR });
  }, []);

  // Check if user has specific role
  const hasRole = useCallback((role) => {
    return state.user && state.user.role === role;
  }, [state.user]);

  // Check if user is admin
  const isAdmin = useCallback(() => {
    return hasRole('admin');
  }, [hasRole]);

  // Get user display name
  const getDisplayName = useCallback(() => {
    return userService.getDisplayName(state.user);
  }, [state.user]);

  // Get user initials
  const getUserInitials = useCallback(() => {
    return userService.getUserInitials(state.user);
  }, [state.user]);

  // Context value
  const value = {
    // State
    user: state.user,
    isAuthenticated: state.isAuthenticated,
    isLoading: state.isLoading,
    error: state.error,
    memberships: state.memberships,
    membershipStatus: state.membershipStatus,

    // Actions
    login,
    register,
    logout,
    updateProfile,
    updatePassword,
    deleteAccount,
    refreshUser,
    refreshMemberships,
    clearError,

    // Utility functions
    hasRole,
    isAdmin,
    getDisplayName,
    getUserInitials
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};

// Custom hook to use authentication context
export const useAuth = () => {
  const context = useContext(AuthContext);
  
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  
  return context;
};

// HOC for components that require authentication
export const withAuth = (Component) => {
  return function AuthenticatedComponent(props) {
    const { isAuthenticated, isLoading } = useAuth();
    
    if (isLoading) {
      return <div>Loading...</div>;
    }
    
    if (!isAuthenticated) {
      return <div>Please log in to access this content.</div>;
    }
    
    return <Component {...props} />;
  };
};

// HOC for components that require specific roles
export const withRole = (Component, requiredRole) => {
  return function RoleProtectedComponent(props) {
    const { hasRole, isLoading, isAuthenticated } = useAuth();
    
    if (isLoading) {
      return <div>Loading...</div>;
    }
    
    if (!isAuthenticated) {
      return <div>Please log in to access this content.</div>;
    }
    
    if (!hasRole(requiredRole)) {
      return <div>You don't have permission to access this content.</div>;
    }
    
    return <Component {...props} />;
  };
};

export default AuthContext;