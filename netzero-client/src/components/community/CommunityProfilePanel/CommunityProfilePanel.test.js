import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import CommunityProfilePanel from './CommunityProfilePanel';
import { communitiesService } from '../../../api/communities';
import { ApiError, API_ERROR_TYPES } from '../../../api/types';
import { useAuth } from '../../../contexts/AuthContext';

jest.mock('../../../contexts/AuthContext', () => ({ useAuth: jest.fn() }));
jest.mock('../../../api/communities', () => ({
  communitiesService: {
    getProfile: jest.fn(), updateProfile: jest.fn(), updateGlocalSettings: jest.fn(),
    createTimelineItem: jest.fn(), updateTimelineItem: jest.fn(), deleteTimelineItem: jest.fn(), reorderTimeline: jest.fn(),
    createVideo: jest.fn(), updateVideo: jest.fn(), deleteVideo: jest.fn(), reorderVideos: jest.fn(),
    createLink: jest.fn(), updateLink: jest.fn(), deleteLink: jest.fn(), reorderLinks: jest.fn(),
    uploadCover: jest.fn(), uploadGalleryImages: jest.fn(), reorderGallery: jest.fn(), updateImageAlt: jest.fn(),
    deleteGalleryImage: jest.fn(), uploadTimelineImage: jest.fn(), removeTimelineImage: jest.fn(),
    uploadVideoThumbnail: jest.fn(), removeVideoThumbnail: jest.fn()
  }
}));

const image = (id, role, displayPosition = null) => ({
  id, role, displayPosition, url: `https://api.example.invalid/img/${id}`, width: 800, height: 600,
  alt: { th: `รูป ${id}`, en: null }, version: 1
});
const payload = (status = 'active', overrides = {}) => ({
  community: { id: 4, slug: 'khun-sathan', name: { th: 'ขุนสถาน', en: 'Khun Sathan' }, status },
  profile: {
    tagline: { th: 'คำโปรย', en: 'Tagline' }, story: { th: 'เรื่องราว', en: 'Story' }, storyDetails: null, schedule: null,
    establishedYear: 2012, registrationOpen: false, glocalStatus: 'draft', isFeatured: false, glocalOrder: 2, version: 3
  },
  images: [image(10, 'cover'), image(11, 'gallery', 1), image(12, 'gallery', 2)],
  timeline: [{ id: 21, periodLabel: '2024', title: { th: 'เริ่ม', en: null }, description: null, image: null }],
  videos: [{ id: 31, provider: 'youtube', key: 'dQw4w9WgXcQ', title: { th: 'วิดีโอ', en: 'Video' }, thumbnail: null }],
  links: [],
  ...overrides
});
const refused = (message, statusCode) => new ApiError(message, API_ERROR_TYPES.SERVER_ERROR, statusCode);
const open = async (role = 'seller') => {
  useAuth.mockReturnValue({ user: { id: 1003, role } });
  render(<CommunityProfilePanel communityId={4} communityName="ขุนสถาน" />);
  await screen.findByLabelText('คำโปรย (ไทย)');
};

beforeEach(() => {
  jest.resetAllMocks();
  communitiesService.getProfile.mockResolvedValue(payload());
  window.confirm = jest.fn(() => true);
});

test('shows the profile text in the form', async () => {
  await open();

  expect(screen.getByLabelText('คำโปรย (ไทย)').value).toBe('คำโปรย');
  expect(screen.getByLabelText('คำโปรย (อังกฤษ)').value).toBe('Tagline');
  expect(screen.getByLabelText('ปีที่ก่อตั้ง').value).toBe('2012');
});

test('hides Glocal settings from heads', async () => {
  await open('seller');

  expect(screen.queryByRole('tab', { name: /Glocal/ })).toBeNull();
  expect(screen.queryByLabelText('สถานะบน Glocal')).toBeNull();
});

test('shows Glocal settings to admins and saves them', async () => {
  communitiesService.updateGlocalSettings.mockResolvedValue({});
  await open('admin');

  await userEvent.click(screen.getByRole('tab', { name: /Glocal/ }));
  await userEvent.selectOptions(screen.getByLabelText('สถานะบน Glocal'), 'published');
  await userEvent.click(screen.getByLabelText(/แนะนำ/));
  await userEvent.click(screen.getByRole('button', { name: 'บันทึกการตั้งค่า Glocal' }));

  expect(communitiesService.updateGlocalSettings).toHaveBeenCalledWith(4, { glocalStatus: 'published', isFeatured: true, glocalOrder: 2 });
});

test('shows the server message when publishing is refused', async () => {
  communitiesService.updateGlocalSettings.mockRejectedValue(refused('A published page needs a tagline, a story and a cover', 409));
  await open('admin');

  await userEvent.click(screen.getByRole('tab', { name: /Glocal/ }));
  await userEvent.selectOptions(screen.getByLabelText('สถานะบน Glocal'), 'published');
  await userEvent.click(screen.getByRole('button', { name: 'บันทึกการตั้งค่า Glocal' }));

  expect((await screen.findByRole('alert')).textContent).toBe('A published page needs a tagline, a story and a cover');
});

test('archived community shows an archived notice', async () => {
  communitiesService.getProfile.mockResolvedValue(payload('archived'));
  communitiesService.updateProfile.mockResolvedValue({});
  await open('admin');

  expect(screen.getByRole('status').textContent).toMatch(/เก็บถาวร/);
  await userEvent.type(screen.getByLabelText('คำโปรย (ไทย)'), '!');
  const save = screen.getByRole('button', { name: 'บันทึก' });
  expect(save.disabled).toBe(false);
  await userEvent.click(save);
  expect(communitiesService.updateProfile).toHaveBeenCalledWith(4, { version: 3, tagline: { th: 'คำโปรย!', en: 'Tagline' } });
});

test('saves only the edited fields with the current version', async () => {
  communitiesService.updateProfile.mockResolvedValue({});
  await open();
  expect(screen.getByRole('button', { name: 'บันทึก' }).disabled).toBe(true);

  await userEvent.clear(screen.getByLabelText('ปีที่ก่อตั้ง'));
  await userEvent.type(screen.getByLabelText('ปีที่ก่อตั้ง'), '2015');
  await userEvent.click(screen.getByLabelText('เปิดรับสมัคร'));
  await userEvent.click(screen.getByRole('button', { name: 'บันทึก' }));

  expect(communitiesService.updateProfile).toHaveBeenCalledWith(4, { version: 3, establishedYear: 2015, registrationOpen: true });
});

test('rejects an invalid year before calling the server', async () => {
  await open();

  await userEvent.clear(screen.getByLabelText('ปีที่ก่อตั้ง'));
  await userEvent.type(screen.getByLabelText('ปีที่ก่อตั้ง'), '12');
  await userEvent.click(screen.getByRole('button', { name: 'บันทึก' }));

  expect((await screen.findByRole('alert')).textContent).toMatch(/ปีที่ก่อตั้ง/);
  expect(communitiesService.updateProfile).not.toHaveBeenCalled();
});

test('keeps the unsaved text after a version conflict until the user discards it', async () => {
  communitiesService.updateProfile.mockRejectedValue(refused('This page was changed by someone else', 409));
  await open();
  communitiesService.getProfile.mockResolvedValue({
    ...payload(), profile: { ...payload().profile, tagline: { th: 'ของคนอื่น', en: 'Theirs' }, story: { th: 'ใหม่จากคนอื่น', en: 'New' }, version: 4 }
  });

  await userEvent.clear(screen.getByLabelText('คำโปรย (ไทย)'));
  await userEvent.type(screen.getByLabelText('คำโปรย (ไทย)'), 'ของฉัน');
  await userEvent.click(screen.getByRole('button', { name: 'บันทึก' }));

  expect((await screen.findByRole('alert')).textContent).toBe('Someone else changed this page. Reload to see the latest.');
  await waitFor(() => expect(screen.getByLabelText('เรื่องราว (ไทย)').value).toBe('ใหม่จากคนอื่น'));
  expect(screen.getByLabelText('คำโปรย (ไทย)').value).toBe('ของฉัน');

  await userEvent.click(screen.getByRole('button', { name: 'ใช้ข้อมูลล่าสุด' }));
  expect(screen.getByLabelText('คำโปรย (ไทย)').value).toBe('ของคนอื่น');
});

test('moves a gallery image down and reorders by id', async () => {
  communitiesService.reorderGallery.mockResolvedValue({});
  await open();

  await userEvent.click(screen.getByRole('tab', { name: /รูปภาพ/ }));
  await userEvent.click(screen.getByRole('button', { name: 'ย้ายรูปในแกลเลอรี 1 ลง' }));

  expect(communitiesService.reorderGallery).toHaveBeenCalledWith(4, [12, 11]);
  expect(screen.getByRole('button', { name: 'ย้ายรูปในแกลเลอรี 1 ขึ้น' }).disabled).toBe(true);
});

test('uploads gallery files together and shows a refusal', async () => {
  communitiesService.uploadGalleryImages.mockRejectedValue(refused('This file is too large.', 413));
  await open();
  await userEvent.click(screen.getByRole('tab', { name: /รูปภาพ/ }));

  const files = [new File(['a'], 'a.png', { type: 'image/png' }), new File(['b'], 'b.png', { type: 'image/png' })];
  await userEvent.upload(screen.getByLabelText('เพิ่มรูปในแกลเลอรี'), files);

  expect(communitiesService.uploadGalleryImages).toHaveBeenCalledWith(4, files);
  expect((await screen.findByRole('alert')).textContent).toMatch(/This file is too large\..*60/);
});

test('saves alt text for a gallery image', async () => {
  communitiesService.updateImageAlt.mockResolvedValue({});
  await open();
  await userEvent.click(screen.getByRole('tab', { name: /รูปภาพ/ }));

  await userEvent.type(screen.getByLabelText('คำอธิบายรูป 1 (อังกฤษ)'), 'Hall');
  await userEvent.click(screen.getByRole('button', { name: 'บันทึกคำอธิบายรูป 1' }));

  expect(communitiesService.updateImageAlt).toHaveBeenCalledWith(4, 11, { th: 'รูป 11', en: 'Hall' });
});

test('adds a timeline item', async () => {
  communitiesService.createTimelineItem.mockResolvedValue({});
  await open();
  await userEvent.click(screen.getByRole('tab', { name: /ไทม์ไลน์/ }));
  const form = screen.getByRole('form', { name: 'เพิ่มช่วงเวลา' });

  await userEvent.type(within(form).getByLabelText('ช่วงเวลา'), '2026');
  await userEvent.type(within(form).getByLabelText('หัวข้อ (ไทย)'), 'เปิดศูนย์');
  await userEvent.click(within(form).getByRole('button', { name: 'เพิ่ม' }));

  expect(communitiesService.createTimelineItem).toHaveBeenCalledWith(4, {
    periodLabel: '2026', title: { th: 'เปิดศูนย์', en: '' }, description: { th: '', en: '' }
  });
});

test('adds a video from a link', async () => {
  communitiesService.createVideo.mockResolvedValue({});
  await open();
  await userEvent.click(screen.getByRole('tab', { name: /วิดีโอ/ }));
  const form = screen.getByRole('form', { name: 'เพิ่มวิดีโอ' });

  await userEvent.type(within(form).getByLabelText('ลิงก์ YouTube หรือรหัสวิดีโอ'), 'https://youtu.be/dQw4w9WgXcQ');
  await userEvent.type(within(form).getByLabelText('ชื่อวิดีโอ (ไทย)'), 'แนะนำชุมชน');
  await userEvent.click(within(form).getByRole('button', { name: 'เพิ่ม' }));

  expect(communitiesService.createVideo).toHaveBeenCalledWith(4, { url: 'https://youtu.be/dQw4w9WgXcQ', title: { th: 'แนะนำชุมชน', en: '' } });
});

test('a phone link is not public by default', async () => {
  communitiesService.createLink.mockResolvedValue({});
  await open();
  await userEvent.click(screen.getByRole('tab', { name: /ลิงก์/ }));
  const form = screen.getByRole('form', { name: 'เพิ่มลิงก์' });

  await userEvent.selectOptions(within(form).getByLabelText('ประเภท'), 'phone');
  expect(within(form).getByLabelText('แสดงต่อสาธารณะ').checked).toBe(false);
  await userEvent.type(within(form).getByLabelText('ค่า (ลิงก์ เบอร์ หรืออีเมล)'), '0812345678');
  await userEvent.click(within(form).getByRole('button', { name: 'เพิ่ม' }));

  expect(communitiesService.createLink).toHaveBeenCalledWith(4, {
    kind: 'phone', value: '0812345678', label: { th: '', en: '' }, isPublic: false
  });
});

test('a website link is public by default', async () => {
  await open();
  await userEvent.click(screen.getByRole('tab', { name: /ลิงก์/ }));
  const form = screen.getByRole('form', { name: 'เพิ่มลิงก์' });

  expect(within(form).getByLabelText('แสดงต่อสาธารณะ').checked).toBe(true);
});

test('removes a timeline item after confirmation', async () => {
  communitiesService.deleteTimelineItem.mockResolvedValue({});
  await open();
  await userEvent.click(screen.getByRole('tab', { name: /ไทม์ไลน์/ }));

  await userEvent.click(screen.getByRole('button', { name: 'ลบช่วงเวลา 1' }));

  expect(window.confirm).toHaveBeenCalled();
  expect(communitiesService.deleteTimelineItem).toHaveBeenCalledWith(4, 21);
});

test('does not remove when the confirmation is declined', async () => {
  window.confirm = jest.fn(() => false);
  await open();
  await userEvent.click(screen.getByRole('tab', { name: /วิดีโอ/ }));

  await userEvent.click(screen.getByRole('button', { name: 'ลบวิดีโอ 1' }));

  expect(communitiesService.deleteVideo).not.toHaveBeenCalled();
});

test('reports a failed load', async () => {
  communitiesService.getProfile.mockRejectedValue(refused('Not allowed', 403));
  useAuth.mockReturnValue({ user: { id: 1003, role: 'seller' } });
  render(<CommunityProfilePanel communityId={4} />);

  expect((await screen.findByRole('alert')).textContent).toBe('Not allowed');
});

test('renders nothing without a selected community', () => {
  useAuth.mockReturnValue({ user: { id: 1003, role: 'seller' } });
  const { container } = render(<CommunityProfilePanel communityId={null} />);

  expect(container.firstChild).toBeNull();
});

test('keeps unsaved profile text when switching sub-tabs', async () => {
  await open();

  await userEvent.type(screen.getByLabelText('คำโปรย (ไทย)'), '!');
  await userEvent.click(screen.getByRole('tab', { name: /รูปภาพ/ }));
  await userEvent.click(screen.getByRole('tab', { name: /ข้อมูลหน้า/ }));

  expect(screen.getByLabelText('คำโปรย (ไทย)').value).toBe('คำโปรย!');
});

test('the cover can be replaced but not removed, and a video without a thumbnail says Glocal shows the standard image', async () => {
  await open();
  await userEvent.click(screen.getByRole('tab', { name: /รูปภาพ/ }));

  expect(screen.getByLabelText('เปลี่ยนรูปปก')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'ลบรูปปก' })).toBeNull();

  await userEvent.click(screen.getByRole('tab', { name: /วิดีโอ/ }));
  expect(screen.getByText(/Glocal จะแสดงรูปมาตรฐานแทน/)).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/YouTube ใช้|จาก YouTube/);
});
