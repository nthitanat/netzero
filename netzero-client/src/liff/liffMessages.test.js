import { ACCOUNT_BLOCKED, signInMessage, SOMETHING_WRONG } from './liffMessages';

const failure = (status, code) => ({ response: { status, data: { code } } });

test('a blocked or refused LINE account gets its own sign-in message', () => {
  expect(signInMessage(failure(403, 'FORBIDDEN'))).toBe(ACCOUNT_BLOCKED);
  expect(ACCOUNT_BLOCKED).toBe("This LINE account can't place orders. Please contact NetZero.");
});

test('other sign-in failures keep the general message', () => {
  expect(signInMessage(failure(500, 'INTERNAL_ERROR'))).toBe(SOMETHING_WRONG);
});
