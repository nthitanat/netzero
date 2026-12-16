import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import CommunitySelect from './CommunitySelect';
import { useAuth } from '../../../contexts/AuthContext';
import { communitiesService } from '../../../api/communities';

jest.mock('../../../contexts/AuthContext', () => ({ useAuth: jest.fn() }));
jest.mock('../../../api/communities', () => ({ communitiesService: { listActiveCommunities: jest.fn() } }));

const community = (id, th) => ({ id, slug: 'c-' + id, name: { th, en: 'Community ' + id }, status: 'active' });

test('a head chooses their community or none', () => {
  useAuth.mockReturnValue({ user: { id: 2, role: 'seller' }, memberships: [{ community: community(4, 'ขุนสถาน'), role: 'head' }] });
  const onChange = jest.fn();

  render(<CommunitySelect id="community" purpose="product" value="" onChange={onChange} current={null} allowNone />);

  expect(screen.getByRole('option', { name: 'ไม่ระบุชุมชน' })).toBeTruthy();
  fireEvent.change(screen.getByRole('combobox'), { target: { value: '4' } });
  expect(onChange).toHaveBeenCalledWith('4');
  expect(communitiesService.listActiveCommunities).not.toHaveBeenCalled();
});

test("an admin's choices come from the active community list", async () => {
  useAuth.mockReturnValue({ user: { id: 1, role: 'admin' }, memberships: [] });
  communitiesService.listActiveCommunities.mockResolvedValue([community(7, 'ปางแก')]);

  render(<CommunitySelect id="community" purpose="event" value="" onChange={jest.fn()} current={null} allowNone={false} />);

  expect(await screen.findByRole('option', { name: 'ปางแก' })).toBeTruthy();
  expect(screen.queryByRole('option', { name: 'ไม่ระบุชุมชน' })).toBeNull();
});
