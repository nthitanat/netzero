import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import FloatingNavBar from './FloatingNavBar';
import { useAuth } from '../../../contexts/AuthContext';

jest.mock('../../../contexts/AuthContext', () => ({ useAuth: jest.fn() }));

const community = id => ({ id, slug: 'community-' + id, name: { th: 'ชุมชน ' + id, en: 'Community ' + id }, status: 'active' });

function renderMenuFor(user, memberships) {
  useAuth.mockReturnValue({
    isAuthenticated: true,
    user,
    memberships,
    membershipStatus: 'ready',
    getDisplayName: () => 'Test User',
    getUserInitials: () => 'TU',
    logout: jest.fn(),
    login: jest.fn(),
    register: jest.fn(),
    clearError: jest.fn(),
    error: null,
    isLoading: false
  });
  render(<MemoryRouter><FloatingNavBar /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'User menu' }));
}

const menuButtons = name => screen.queryAllByRole('button', { name: new RegExp(name) });

test('a head with role seller sees both dashboards and community management', () => {
  renderMenuFor({ id: 2, role: 'seller' }, [{ community: community(4), role: 'head' }]);

  expect(menuButtons('Seller Dashboard').length).toBeGreaterThan(0);
  expect(menuButtons('Event Dashboard').length).toBeGreaterThan(0);
  expect(menuButtons('จัดการชุมชน').length).toBeGreaterThan(0);
});

test('a plain member sees the seller dashboard only', () => {
  renderMenuFor({ id: 3, role: 'user' }, [{ community: community(4), role: 'member' }]);

  expect(menuButtons('Seller Dashboard').length).toBeGreaterThan(0);
  expect(menuButtons('Event Dashboard')).toHaveLength(0);
  expect(menuButtons('จัดการชุมชน')).toHaveLength(0);
});

test('a plain user with no memberships sees neither dashboard', () => {
  renderMenuFor({ id: 3, role: 'user' }, []);

  expect(menuButtons('Seller Dashboard')).toHaveLength(0);
  expect(menuButtons('Event Dashboard')).toHaveLength(0);
});
