import { buildMemberUpdate, toMemberForm } from './communityForms';

const member = {
  userId: 9101,
  firstName: 'Pok',
  lastName: 'Eco',
  displayName: { th: 'ECO Print by Pok', en: 'ECO Print by Pok' },
  title: { th: 'วิทยากร', en: null },
  expertise: [{ th: 'พิมพ์ลาย', en: 'Eco-Print' }],
  photoUrl: null,
  role: 'member',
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

test('turns an empty photo path into null', () => {
  const withPhoto = { ...member, photoUrl: 'images/communities/dot/pok.jpg' };
  expect(buildMemberUpdate({ ...toMemberForm(withPhoto), photoUrl: '  ' }, withPhoto)).toEqual({ photoUrl: null });
});

test('rejects a photo path outside images/', () => {
  for (const photoUrl of ['https://x/y.jpg', 'images/../a.jpg', 'images/a.gif']) {
    expect(() => buildMemberUpdate({ ...toMemberForm(member), photoUrl }, member)).toThrow('รูปภาพ');
  }
  expect(buildMemberUpdate({ ...toMemberForm(member), photoUrl: 'images/communities/dot/pok.jpg' }, member))
    .toEqual({ photoUrl: 'images/communities/dot/pok.jpg' });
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
