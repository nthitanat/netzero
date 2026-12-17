import { buildCommunityInput, buildMemberUpdate, buildProfileMemberInput, isCommunitySlug, toCommunityForm, toMemberForm } from './communityForms';

const member = {
  memberId: 16101,
  userId: 9101,
  hasAccount: true,
  firstName: 'Pok',
  lastName: 'Eco',
  displayName: { th: 'ECO Print by Pok', en: 'ECO Print by Pok' },
  title: { th: 'วิทยากร', en: null },
  occupation: { th: null, en: null },
  expertise: [{ th: 'พิมพ์ลาย', en: 'Eco-Print' }],
  cuAlumni: null,
  cuDetails: null,
  photo: null,
  role: 'member',
  isLeader: false,
  showOnGlocal: false,
  displayOrder: 0,
  joinedAt: '2026-12-16T00:00:00.000Z',
  glocalConsent: null
};

test('requires consent to show a member on Glocal', () => {
  const form = { ...toMemberForm(member), showOnGlocal: true };
  expect(() => buildMemberUpdate(form, member)).toThrow('ยินยอม');
  expect(buildMemberUpdate({ ...form, memberAgreed: true }, member)).toEqual({ showOnGlocal: true, memberAgreed: true });
});

test('switching Glocal display off needs no consent', () => {
  const shown = { ...member, showOnGlocal: true };
  expect(buildMemberUpdate({ ...toMemberForm(shown), showOnGlocal: false }, shown)).toEqual({ showOnGlocal: false });
});

test('sends only changed fields', () => {
  expect(buildMemberUpdate(toMemberForm(member), member)).toEqual({});
  const form = { ...toMemberForm(member), titleEn: 'Facilitator', role: 'head' };
  expect(buildMemberUpdate(form, member)).toEqual({ role: 'head', title: { th: 'วิทยากร', en: 'Facilitator' } });
});

test('has no photo path: photos are uploaded, and the server rejects photoUrl', () => {
  expect(toMemberForm({ ...member, photoUrl: 'images/a.jpg' })).not.toHaveProperty('photoUrl');
  expect(buildMemberUpdate({ ...toMemberForm(member), photoUrl: 'images/a.jpg' }, member)).toEqual({});
});

test('sends the leader flag and occupation when they change', () => {
  const form = { ...toMemberForm(member), isLeader: true, occupationTh: ' เกษตรกร ', occupationEn: 'Farmer' };
  expect(buildMemberUpdate(form, member)).toEqual({ isLeader: true, occupation: { th: 'เกษตรกร', en: 'Farmer' } });
});

test('sends cuAlumni when it changes, treating an unset value as false', () => {
  expect(buildMemberUpdate(toMemberForm(member), member)).toEqual({});
  expect(buildMemberUpdate({ ...toMemberForm(member), cuAlumni: true }, member)).toEqual({ cuAlumni: true });
  const alumnus = { ...member, cuAlumni: true };
  expect(buildMemberUpdate({ ...toMemberForm(alumnus), cuAlumni: false }, alumnus)).toEqual({ cuAlumni: false });
});

const alumnus = {
  ...member,
  cuAlumni: true,
  cuDetails: {
    researchProjects: [{ th: 'โครงการ ก', en: 'Project A' }],
    collaborations: [],
    advisor: { th: 'อ.สมศรี', en: 'Dr. Somsri' },
    faculty: { th: 'วิศวกรรมศาสตร์', en: 'Engineering' },
    major: null,
    graduationYear: 2020
  }
};

test('sends the whole cuDetails when one part changes, keeping the other parts', () => {
  const form = toMemberForm(alumnus);
  form.collaborations = [{ th: ' มูลนิธิ ', en: 'Foundation' }];
  expect(buildMemberUpdate(form, alumnus)).toEqual({
    cuDetails: {
      researchProjects: [{ th: 'โครงการ ก', en: 'Project A' }],
      collaborations: [{ th: 'มูลนิธิ', en: 'Foundation' }],
      advisor: { th: 'อ.สมศรี', en: 'Dr. Somsri' },
      faculty: { th: 'วิศวกรรมศาสตร์', en: 'Engineering' },
      major: null,
      graduationYear: 2020
    }
  });
});

test('leaves cuDetails out when untouched, including when the member has none', () => {
  expect(buildMemberUpdate(toMemberForm(alumnus), alumnus)).toEqual({});
  expect(buildMemberUpdate(toMemberForm(member), member)).toEqual({});
});

test('edits advisor, faculty, major and graduation year', () => {
  const form = { ...toMemberForm(member), cuAlumni: true, majorTh: 'เคมี', majorEn: 'Chemistry', graduationYear: ' 2019 ' };
  expect(buildMemberUpdate(form, member)).toEqual({
    cuAlumni: true,
    cuDetails: { researchProjects: [], collaborations: [], advisor: null, faculty: null, major: { th: 'เคมี', en: 'Chemistry' }, graduationYear: 2019 }
  });
});

test('accepts CU rows and names in one language, as the server does', () => {
  const form = {
    ...toMemberForm(member),
    researchProjects: [{ th: 'โครงการ', en: '' }],
    collaborations: [{ th: 'มูลนิธิ', en: ' ' }],
    advisorTh: 'อาจารย์',
    facultyEn: 'Faculty of Science',
    majorTh: 'เคมี'
  };
  expect(buildMemberUpdate(form, member)).toEqual({
    cuDetails: {
      researchProjects: [{ th: 'โครงการ', en: '' }],
      collaborations: [{ th: 'มูลนิธิ', en: '' }],
      advisor: { th: 'อาจารย์', en: '' },
      faculty: { th: '', en: 'Faculty of Science' },
      major: { th: 'เคมี', en: '' },
      graduationYear: null
    }
  });
});

test('an imported leader with Thai-only CU details can be saved', () => {
  const imported = {
    ...member,
    isLeader: true,
    cuAlumni: true,
    cuDetails: {
      researchProjects: [{ th: 'โครงการวิจัย', en: '' }],
      collaborations: [],
      advisor: { th: 'อาจารย์', en: '' },
      faculty: null,
      major: null,
      graduationYear: 2010
    }
  };
  const form = { ...toMemberForm(imported), majorTh: 'เกษตร' };
  expect(buildMemberUpdate(form, imported).cuDetails.major).toEqual({ th: 'เกษตร', en: '' });
});

test('rejects a CU row without Thai and a bad graduation year', () => {
  const empty = { ...toMemberForm(member), researchProjects: [{ th: ' ', en: '' }] };
  expect(() => buildMemberUpdate(empty, member)).toThrow('โครงการวิจัย');
  // The server keeps Thai required in a list row; English is optional.
  const collaborations = { ...toMemberForm(member), collaborations: [{ th: '', en: 'Foundation' }] };
  expect(() => buildMemberUpdate(collaborations, member)).toThrow('ความร่วมมือ');
  for (const graduationYear of ['abc', '20', '2020.5', '-2020']) {
    expect(() => buildMemberUpdate({ ...toMemberForm(member), graduationYear }, member)).toThrow('ปีที่สำเร็จการศึกษา');
  }
});

test('builds a profile-only member from at least one name', () => {
  expect(buildProfileMemberInput({ nameTh: ' ลุงสม ', nameEn: '' })).toEqual({ displayName: { th: 'ลุงสม', en: '' } });
  expect(() => buildProfileMemberInput({ nameTh: ' ', nameEn: '' })).toThrow('ชื่อ');
});

test('rejects more than 10 expertise rows', () => {
  const expertise = Array.from({ length: 11 }, (_, index) => ({ th: 'ทักษะ ' + index, en: 'Skill ' + index }));
  expect(() => buildMemberUpdate({ ...toMemberForm(member), expertise }, member)).toThrow('10');
});

test('rejects an expertise row missing a language', () => {
  const expertise = [{ th: 'พิมพ์ลาย', en: ' ' }];
  expect(() => buildMemberUpdate({ ...toMemberForm(member), expertise }, member)).toThrow('ความเชี่ยวชาญ');
});

test('rejects a negative display order', () => {
  expect(() => buildMemberUpdate({ ...toMemberForm(member), displayOrder: '-1' }, member)).toThrow('ลำดับ');
  expect(buildMemberUpdate({ ...toMemberForm(member), displayOrder: '3' }, member)).toEqual({ displayOrder: 3 });
});

test("rejects slugs that are all digits, 'my' or not hyphenated lowercase", () => {
  for (const slug of ['123', 'my', 'Hmong', 'hmong--nan', '-hmong', 'hmong_nan', 'a'.repeat(81)]) {
    expect(isCommunitySlug(slug)).toBe(false);
  }
  expect(isCommunitySlug('hmong-nan-khun-sathan')).toBe(true);
  expect(isCommunitySlug('school-2')).toBe(true);
});

const communityForm = { slug: ' new-village ', nameTh: ' หมู่บ้านใหม่ ', nameEn: ' New Village ', type: 'group', region: '', province: '' };

test('sends the slug only when creating', () => {
  expect(buildCommunityInput(communityForm, { isCreate: true })).toEqual({
    slug: 'new-village', nameTh: 'หมู่บ้านใหม่', nameEn: 'New Village', type: 'group', region: null, province: null
  });
  expect(buildCommunityInput(communityForm, { isCreate: false })).not.toHaveProperty('slug');
  expect(() => buildCommunityInput({ ...communityForm, slug: 'My Village' }, { isCreate: true })).toThrow('slug');
});

test('turns empty region and province into null', () => {
  const input = buildCommunityInput({ ...communityForm, region: 'north', province: ' น่าน ' }, { isCreate: false });
  expect(input).toMatchObject({ region: 'north', province: 'น่าน' });
  expect(buildCommunityInput(communityForm, { isCreate: false })).toMatchObject({ region: null, province: null });
});

test('requires both community names', () => {
  expect(() => buildCommunityInput({ ...communityForm, nameEn: '  ' }, { isCreate: false })).toThrow('ชื่อชุมชน');
});

test('fills a community form from a community', () => {
  const community = { id: 4, slug: 'hmong-nan-khun-sathan', name: { th: 'ขุนสถาน', en: 'Khun Sathan' }, type: 'community', region: 'north', province: null, status: 'active' };
  expect(toCommunityForm(community)).toEqual({ slug: 'hmong-nan-khun-sathan', nameTh: 'ขุนสถาน', nameEn: 'Khun Sathan', type: 'community', region: 'north', province: '' });
  expect(toCommunityForm(null)).toEqual({ slug: '', nameTh: '', nameEn: '', type: 'community', region: '', province: '' });
});
