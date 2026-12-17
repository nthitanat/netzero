import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import CommunityMembersPanel from './CommunityMembersPanel';
import { communitiesService } from '../../../api/communities';
import { ApiError, API_ERROR_TYPES } from '../../../api/types';
import { useAuth } from '../../../contexts/AuthContext';

jest.mock('../../../contexts/AuthContext', () => ({ useAuth: jest.fn() }));
jest.mock('../../../api/communities', () => ({
  communitiesService: {
    listMembers: jest.fn(), addMember: jest.fn(), updateMember: jest.fn(), removeMember: jest.fn(),
    linkMemberAccount: jest.fn(), unlinkMemberAccount: jest.fn(), uploadMemberPhoto: jest.fn(),
    removeMemberPhoto: jest.fn(), fetchMemberPhoto: jest.fn()
  }
}));

const account = {
  memberId: 8101, userId: 9101, hasAccount: true, firstName: 'Pok', lastName: 'Eco',
  displayName: { th: null, en: 'Pok' }, title: null, occupation: null, expertise: [], cuAlumni: null, cuDetails: null,
  photo: { url: 'https://api.example.invalid/public/pok.jpg', version: 3 }, role: 'head', isLeader: false,
  showOnGlocal: false, displayOrder: 0, glocalConsent: null
};
const profileOnly = {
  memberId: 8102, userId: null, hasAccount: false, firstName: null, lastName: null,
  displayName: { th: 'ลุงสม', en: null }, title: { th: null, en: null }, occupation: null, expertise: [],
  cuAlumni: null, cuDetails: null, photo: null, role: 'member', isLeader: true, showOnGlocal: false, displayOrder: 1,
  glocalConsent: null
};

beforeEach(() => {
  jest.resetAllMocks();
  useAuth.mockReturnValue({ user: { id: 1003, role: 'seller' }, refreshMemberships: jest.fn() });
  URL.createObjectURL = jest.fn(() => 'blob:signed-in-preview');
  URL.revokeObjectURL = jest.fn();
  communitiesService.listMembers.mockResolvedValue([account, profileOnly]);
  communitiesService.fetchMemberPhoto.mockResolvedValue(new Blob(['x']));
});

test('marks members with and without an account and previews the photo through the signed-in route', async () => {
  render(<CommunityMembersPanel communityId={4} communityName="ขุนสถาน" />);

  const profileRow = (await screen.findByText('ลุงสม', { selector: 'strong' })).closest('li');
  expect(within(profileRow).getByText('ไม่มีบัญชี (No account)')).toBeTruthy();
  expect(within(profileRow).getByText('ผู้นำชุมชน')).toBeTruthy();
  const accountRow = screen.getByText('Pok Eco', { selector: 'strong' }).closest('li');
  expect(within(accountRow).getByText('มีบัญชี')).toBeTruthy();
  await waitFor(() => expect(within(accountRow).getByRole('img').getAttribute('src')).toBe('blob:signed-in-preview'));
  expect(communitiesService.fetchMemberPhoto).toHaveBeenCalledWith(4, 8101);
  expect(communitiesService.fetchMemberPhoto).toHaveBeenCalledTimes(1);
});

test('adds a profile-only member from a name, with no email', async () => {
  communitiesService.addMember.mockResolvedValue(profileOnly);
  render(<CommunityMembersPanel communityId={4} />);
  await screen.findByText('ลุงสม', { selector: 'strong' });

  await userEvent.click(screen.getByLabelText(/เฉพาะโปรไฟล์/));
  await userEvent.type(screen.getByLabelText('ชื่อที่แสดง (ไทย)'), ' ป้าแดง ');
  await userEvent.click(screen.getByRole('button', { name: 'เพิ่มสมาชิก' }));

  await waitFor(() => expect(communitiesService.addMember)
    .toHaveBeenCalledWith(4, { profile: { displayName: { th: 'ป้าแดง', en: '' } } }));
  expect(await screen.findByText('เพิ่มสมาชิกแล้ว')).toBeTruthy();
});

test('asks for a name before adding a profile-only member', async () => {
  render(<CommunityMembersPanel communityId={4} />);
  await screen.findByText('ลุงสม', { selector: 'strong' });

  await userEvent.click(screen.getByLabelText(/เฉพาะโปรไฟล์/));
  await userEvent.click(screen.getByRole('button', { name: 'เพิ่มสมาชิก' }));

  expect((await screen.findByRole('alert')).textContent).toContain('ชื่อ');
  expect(communitiesService.addMember).not.toHaveBeenCalled();
});

test('links an account to a profile-only member and shows the server message when refused', async () => {
  communitiesService.linkMemberAccount.mockRejectedValue(
    new ApiError('That account is already a member of this community', API_ERROR_TYPES.SERVER_ERROR, 409)
  );
  render(<CommunityMembersPanel communityId={4} />);
  const row = (await screen.findByText('ลุงสม', { selector: 'strong' })).closest('li');

  await userEvent.click(within(row).getByRole('button', { name: 'แก้ไข' }));
  await userEvent.type(within(row).getByLabelText('อีเมลบัญชีที่จะเชื่อม'), 'pok@example.com{enter}');

  await waitFor(() => expect(communitiesService.linkMemberAccount).toHaveBeenCalledWith(4, 8102, 'pok@example.com'));
  expect((await screen.findByRole('alert')).textContent).toContain('That account is already a member of this community');
  expect(communitiesService.updateMember).not.toHaveBeenCalled();
});

test('unlinking asks first and shows the server message when a head is refused', async () => {
  communitiesService.unlinkMemberAccount.mockRejectedValue(
    new ApiError('Only an admin or the linked member can unlink an account', API_ERROR_TYPES.SERVER_ERROR, 403)
  );
  jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  render(<CommunityMembersPanel communityId={4} />);
  const row = (await screen.findByText('Pok Eco', { selector: 'strong' })).closest('li');
  await userEvent.click(within(row).getByRole('button', { name: 'แก้ไข' }));

  await userEvent.click(within(row).getByRole('button', { name: 'ยกเลิกการเชื่อมบัญชี' }));
  expect(communitiesService.unlinkMemberAccount).not.toHaveBeenCalled();
  await userEvent.click(within(row).getByRole('button', { name: 'ยกเลิกการเชื่อมบัญชี' }));

  expect((await screen.findByRole('alert')).textContent).toContain('Only an admin or the linked member can unlink an account');
  expect(communitiesService.unlinkMemberAccount).toHaveBeenCalledWith(4, 8101);
});

test('saves the leader flag and CU details without writing back unset names', async () => {
  communitiesService.updateMember.mockResolvedValue(profileOnly);
  render(<CommunityMembersPanel communityId={4} />);
  const row = (await screen.findByText('Pok Eco', { selector: 'strong' })).closest('li');
  await userEvent.click(within(row).getByRole('button', { name: 'แก้ไข' }));

  expect(within(row).getByLabelText('ชื่อที่แสดง (ไทย)').value).toBe('');
  await userEvent.click(within(row).getByLabelText(/เป็นผู้นำชุมชน/));
  await userEvent.click(within(row).getByLabelText(/CU alumni/));
  await userEvent.click(within(row).getByRole('button', { name: 'เพิ่มโครงการวิจัย' }));
  await userEvent.type(within(row).getByLabelText('โครงการวิจัย 1 (ไทย)'), 'โครงการ ก');
  await userEvent.type(within(row).getByLabelText('โครงการวิจัย 1 (อังกฤษ)'), 'Project A');
  await userEvent.click(within(row).getByRole('button', { name: 'บันทึก' }));

  await waitFor(() => expect(communitiesService.updateMember).toHaveBeenCalledWith(4, 8101, {
    isLeader: true,
    cuAlumni: true,
    cuDetails: {
      researchProjects: [{ th: 'โครงการ ก', en: 'Project A' }],
      collaborations: [], advisor: null, faculty: null, major: null, graduationYear: null
    }
  }));
});

test('uploads a member photo from the editor', async () => {
  communitiesService.uploadMemberPhoto.mockResolvedValue({});
  render(<CommunityMembersPanel communityId={4} />);
  const row = (await screen.findByText('ลุงสม', { selector: 'strong' })).closest('li');
  await userEvent.click(within(row).getByRole('button', { name: 'แก้ไข' }));
  const file = new File(['x'], 'somchai.jpg', { type: 'image/jpeg' });

  await userEvent.upload(within(row).getByLabelText('อัปโหลดรูป'), file);

  await waitFor(() => expect(communitiesService.uploadMemberPhoto).toHaveBeenCalledWith(4, 8102, file));
});

test('a replaced photo is fetched again from the signed-in preview', async () => {
  const replaced = { ...account, photo: { url: 'https://api.example.invalid/public/pok.jpg?v=4', version: 4 } };
  communitiesService.listMembers.mockResolvedValueOnce([account, profileOnly]).mockResolvedValue([replaced, profileOnly]);
  communitiesService.uploadMemberPhoto.mockResolvedValue({});
  URL.createObjectURL = jest.fn()
    .mockReturnValueOnce('blob:first-photo')
    .mockReturnValueOnce('blob:replaced-photo');
  render(<CommunityMembersPanel communityId={4} />);
  const row = (await screen.findByText('Pok Eco', { selector: 'strong' })).closest('li');
  await waitFor(() => expect(within(row).getByRole('img').getAttribute('src')).toBe('blob:first-photo'));
  await userEvent.click(within(row).getByRole('button', { name: 'แก้ไข' }));

  await userEvent.upload(within(row).getByLabelText('เปลี่ยนรูป'), new File(['y'], 'new.jpg', { type: 'image/jpeg' }));

  await waitFor(() => expect(within(row).getAllByRole('img')[0].getAttribute('src')).toBe('blob:replaced-photo'));
  expect(communitiesService.fetchMemberPhoto).toHaveBeenCalledTimes(2);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:first-photo');
});
