import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { AuthProvider, useAuth } from './AuthContext';
import { authService } from '../api/auth';

jest.mock('../api/auth', () => ({ authService: {
  restore: jest.fn(), subscribe: jest.fn(() => () => {}), clearAuthData: jest.fn(),
  isAuthenticated: jest.fn(() => true), isTokenExpired: jest.fn(() => true)
} }));
jest.mock('../api/users', () => ({ userService: {} }));
function Identity() {
  const auth = useAuth();
  return <span>{auth.isLoading ? 'Loading' : auth.user?.firstName || 'Signed out'}</span>;
}
test('restores an expired but renewable session through the coordinator', async () => {
  authService.subscribe.mockReturnValue(() => {});
  authService.restore.mockResolvedValue({ user: { id: 7, firstName: 'Returning' } });
  render(<AuthProvider><Identity /></AuthProvider>);
  await waitFor(() => expect(screen.getByText('Returning').textContent).toBe('Returning'));
  expect(authService.clearAuthData).not.toHaveBeenCalled();
});
