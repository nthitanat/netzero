import { INVALID_LINE_ID, PHONE_TOO_LONG } from './liffMessages';

// Contact details a LINE buyer may leave for sellers. The limits match the server's.
export const PHONE_MAX = 20;
export const ADDRESS_MAX = 500;
const LINE_ID = /^@?[a-z0-9._-]{1,20}$/;
const trimmed = value => String(value ?? '').trim();

export const normalizeContact = ({ phoneNumber, address, contactLineId }) => ({
  phoneNumber: trimmed(phoneNumber), address: trimmed(address), contactLineId: trimmed(contactLineId).toLowerCase()
});

// What is wrong with normalised contact details, as text to show, or null. Blank fields are fine.
export function contactProblem({ phoneNumber, contactLineId }) {
  if (phoneNumber.length > PHONE_MAX) return PHONE_TOO_LONG;
  if (contactLineId && !LINE_ID.test(contactLineId)) return INVALID_LINE_ID;
  return null;
}
