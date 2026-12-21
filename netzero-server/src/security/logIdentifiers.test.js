const { createHmac } = require('node:crypto');
const { hashLineId } = require('./logIdentifiers');

test('hashLineId is stable and keyed', () => {
  const key = Buffer.from('k'.repeat(32));
  const hash = hashLineId(key, 'U1234567890abcdef');
  expect(hash).toMatch(/^[0-9a-f]{16}$/);
  expect(hash).toBe(createHmac('sha256', key).update('U1234567890abcdef').digest('hex').slice(0, 16));
  expect(hashLineId(key, 'U1234567890abcdef')).toBe(hash);
  expect(hashLineId(key, 'Uother')).not.toBe(hash);
  expect(hashLineId(Buffer.from('z'.repeat(32)), 'U1234567890abcdef')).not.toBe(hash);
  expect(hashLineId('k'.repeat(32), 'U1234567890abcdef')).toBe(hash);
  expect(hash).not.toContain('U1234');
});
