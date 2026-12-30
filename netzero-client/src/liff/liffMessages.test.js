import * as messages from './liffMessages';

const { ACCOUNT_BLOCKED, serverText, signInMessage, SOMETHING_WRONG } = messages;
const failure = (status, code, message) => ({ response: { status, data: { code, message } } });

test('a blocked or refused LINE account gets its own sign-in message', () => {
  expect(signInMessage(failure(403, 'FORBIDDEN'))).toBe(ACCOUNT_BLOCKED);
});

test('other sign-in failures keep the general message', () => {
  expect(signInMessage(failure(500, 'INTERNAL_ERROR'))).toBe(SOMETHING_WRONG);
});

test('every fixed text is Thai', () => {
  const texts = Object.entries(messages).filter(([name]) => name !== 'SERVER')
    .flatMap(([, value]) => (typeof value === 'function' ? [] : typeof value === 'string' ? [value] : Object.values(value)));
  expect(texts.length).toBeGreaterThan(20);
  for (const text of texts) expect(text).toMatch(/[\u0E00-\u0E7F]/);
});

test('known server refusals are translated and unknown ones never show English', () => {
  expect(serverText(failure(400, 'VALIDATION', 'Insufficient stock. Available: 3'))).toBe('สินค้าเหลือไม่พอ คงเหลือ 3');
  expect(serverText(failure(400, 'VALIDATION', 'Insufficient event stock. Available: 0'))).toBe('สินค้าเหลือไม่พอ คงเหลือ 0');
  expect(serverText(failure(401, 'UNAUTHORIZED', 'Invalid email or password'))).toBe('อีเมลหรือรหัสผ่านไม่ถูกต้อง');
  expect(serverText(failure(409, 'CONFLICT', 'Something the page has never heard of'))).toBeNull();
  expect(messages.passwordSignInMessage(failure(400, 'VALIDATION', 'New refusal'))).toMatch(/^เข้าสู่ระบบไม่สำเร็จ/);
});
