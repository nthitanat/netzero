import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { AuthProvider, useAuth } from './AuthContext';
import { authService } from '../api/auth';
import { communitiesService } from '../api/communities';

jest.mock('../api/auth', () => ({ authService: {
  restore: jest.fn(), subscribe: jest.fn(() => () => {}), clearAuthData: jest.fn(),
  isAuthenticated: jest.fn(() => true), isTokenExpired: jest.fn(() => true),
  readSession: jest.fn(() => ({ generation: 'initial', user: null }))
} }));
jest.mock('../api/users', () => ({ userService: {} }));
jest.mock('../api/communities', () => ({ communitiesService: { getMyMemberships: jest.fn() } }));

function Identity() {
  const auth = useAuth();
  return <span>{auth.isLoading ? 'Loading' : auth.user?.firstName || 'Signed out'}</span>;
}

function MembershipProbe() {
  const { user, memberships, membershipStatus } = useAuth();
  const ids = memberships.map(membership => membership.community.id).join(',');
  return <span data-testid="probe">{`user=${user?.id ?? 'none'} status=${membershipStatus} communities=${ids}`}</span>;
}

const probe = () => screen.getByTestId('probe').textContent;

function signInAs(userId, generation) {
  authService.restore.mockResolvedValue({ user: { id: userId, firstName: 'Returning' } });
  authService.readSession.mockReturnValue({ generation, user: { id: userId } });
}

// Create React App resets mock implementations before each test, so defaults live here.
beforeEach(() => {
  authService.subscribe.mockReturnValue(() => {});
  authService.readSession.mockReturnValue({ generation: 'initial', user: null });
});

test('restores an expired but renewable session through the coordinator', async () => {
  authService.restore.mockResolvedValue({ user: { id: 7, firstName: 'Returning' } });
  communitiesService.getMyMemberships.mockResolvedValue([]);
  render(<AuthProvider><Identity /></AuthProvider>);
  await waitFor(() => expect(screen.getByText('Returning').textContent).toBe('Returning'));
  expect(authService.clearAuthData).not.toHaveBeenCalled();
});

test('loads memberships after a restored sign-in', async () => {
  signInAs(7, 'g1');
  communitiesService.getMyMemberships.mockResolvedValue([{ community: { id: 4 }, role: 'head' }]);

  render(<AuthProvider><MembershipProbe /></AuthProvider>);

  await waitFor(() => expect(probe()).toBe('user=7 status=ready communities=4'));
});

test('keeps the user signed in when memberships fail', async () => {
  signInAs(7, 'g1');
  communitiesService.getMyMemberships.mockRejectedValue(new Error('Network error occurred'));

  render(<AuthProvider><MembershipProbe /></AuthProvider>);

  await waitFor(() => expect(probe()).toBe('user=7 status=failed communities='));
});

test('ignores memberships that arrive after the account changed', async () => {
  signInAs(7, 'g1');
  let resolveMemberships;
  communitiesService.getMyMemberships.mockReturnValue(new Promise(resolve => { resolveMemberships = resolve; }));
  let sessionListener;
  authService.subscribe.mockImplementation(listener => { sessionListener = listener; return () => {}; });

  render(<AuthProvider><MembershipProbe /></AuthProvider>);
  await waitFor(() => expect(probe()).toBe('user=7 status=loading communities='));

  authService.readSession.mockReturnValue({ generation: 'g2', user: null });
  act(() => sessionListener({ user: null }));
  await act(async () => resolveMemberships([{ community: { id: 4 }, role: 'head' }]));

  expect(probe()).toBe('user=none status=idle communities=');
});

test('never shows the previous account memberships after an account switch', async () => {
  signInAs(7, 'g1');
  communitiesService.getMyMemberships.mockResolvedValueOnce([{ community: { id: 4 }, role: 'head' }]);
  let sessionListener;
  authService.subscribe.mockImplementation(listener => { sessionListener = listener; return () => {}; });
  const renders = [];
  function Recorder() {
    const { user, memberships } = useAuth();
    renders.push({ user: user?.id ?? null, communities: memberships.map(membership => membership.community.id) });
    return null;
  }

  render(<AuthProvider><Recorder /><MembershipProbe /></AuthProvider>);
  await waitFor(() => expect(probe()).toBe('user=7 status=ready communities=4'));
  communitiesService.getMyMemberships.mockReturnValue(new Promise(() => {}));
  authService.readSession.mockReturnValue({ generation: 'g2', user: { id: 8 } });
  act(() => sessionListener({ user: { id: 8, firstName: 'Next' } }));

  expect(renders.filter(entry => entry.user === 8 && entry.communities.length > 0)).toEqual([]);
  expect(probe()).toBe('user=8 status=loading communities=');
});

test('keeps memberships while they refresh and when a refresh fails', async () => {
  signInAs(7, 'g1');
  communitiesService.getMyMemberships.mockResolvedValueOnce([{ community: { id: 4 }, role: 'head' }]);
  let refresh;
  function Refresher() {
    refresh = useAuth().refreshMemberships;
    return null;
  }
  render(<AuthProvider><Refresher /><MembershipProbe /></AuthProvider>);
  await waitFor(() => expect(probe()).toBe('user=7 status=ready communities=4'));

  let failRefresh;
  communitiesService.getMyMemberships.mockReturnValue(new Promise((_, reject) => { failRefresh = reject; }));
  let pending;
  act(() => { pending = refresh(); });
  expect(probe()).toBe('user=7 status=ready communities=4');
  await act(async () => { failRefresh(new Error('Network error occurred')); await pending; });
  expect(probe()).toBe('user=7 status=ready communities=4');
});
