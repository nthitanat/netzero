import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import CommunityManagement from './CommunityManagement';
import { useAuth } from '../../contexts/AuthContext';

jest.mock('../../contexts/AuthContext', () => ({ useAuth: jest.fn() }));
jest.mock('../../components/common', () => ({
  FloatingNavBar: () => null, GoogleIcon: () => null, OrganicDecoration: () => null
}));
jest.mock('../../components/community/CommunityMembersPanel/CommunityMembersPanel', () => ({ communityId }) => <div>members of {communityId}</div>);
jest.mock('../../components/community/CommunityProfilePanel/CommunityProfilePanel', () => ({ communityId }) => <div>page of {communityId}</div>);
jest.mock('../../components/community/CommunityAdminPanel/CommunityAdminPanel', () => () => <div>all communities</div>);
jest.mock('../../components/community/CommunityAdminPanel/useCommunityAdmin', () => () => ({ communities: [], status: 'ready' }));

const head = { user: { id: 1003, role: 'seller' }, membershipStatus: 'ready', isLoading: false,
  memberships: [{ role: 'head', community: { id: 4, name: { th: 'ขุนสถาน', en: 'Khun Sathan' }, status: 'active' } }] };

const renderPage = () => render(<MemoryRouter><CommunityManagement /></MemoryRouter>);

test('a head sees Members and Community page tabs, not the admin list', async () => {
  useAuth.mockReturnValue(head);
  renderPage();

  expect(screen.getByText('members of 4')).toBeTruthy();
  expect(screen.queryByRole('tab', { name: 'ชุมชนทั้งหมด' })).toBeNull();
  await userEvent.click(screen.getByRole('tab', { name: 'หน้าชุมชน' }));
  expect(screen.getByText('page of 4')).toBeTruthy();
  expect(screen.queryByText('members of 4')).toBeNull();
});

test('an admin also sees the all-communities tab', async () => {
  useAuth.mockReturnValue({ ...head, user: { id: 1, role: 'admin' }, memberships: [] });
  renderPage();

  await userEvent.click(screen.getByRole('tab', { name: 'ชุมชนทั้งหมด' }));
  expect(screen.getByText('all communities')).toBeTruthy();
  expect(screen.getByRole('tab', { name: 'หน้าชุมชน' })).toBeTruthy();
});
