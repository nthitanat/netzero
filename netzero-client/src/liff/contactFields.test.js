import { contactProblem, normalizeContact } from './contactFields';

const problem = values => contactProblem(normalizeContact(values));
const LINE_ID = 'Enter a LINE ID using letters, numbers, dots, dashes or underscores.';

test('contact details are trimmed and the LINE ID is lower-cased', () => {
  expect(normalizeContact({ phoneNumber: ' 081 ', address: ' 1 Main Road ', contactLineId: ' Somchai.J ' }))
    .toEqual({ phoneNumber: '081', address: '1 Main Road', contactLineId: 'somchai.j' });
  expect(normalizeContact({})).toEqual({ phoneNumber: '', address: '', contactLineId: '' });
});

test.each(['', '  ', 'somchai.j', '@Shop', 'a_b-c', 'a'.repeat(20)])('LINE ID %j is accepted', contactLineId => {
  expect(problem({ contactLineId })).toBeNull();
});

test.each(['สมชาย', 'https://line.me/x', 'a b', 'a'.repeat(21), '@'])('LINE ID %j is refused', contactLineId => {
  expect(problem({ contactLineId })).toBe(LINE_ID);
});

test('a phone number over 20 characters is refused', () => {
  expect(problem({ phoneNumber: '1'.repeat(20) })).toBeNull();
  expect(problem({ phoneNumber: '1'.repeat(21) })).toBe('Enter a phone number of at most 20 characters.');
});
