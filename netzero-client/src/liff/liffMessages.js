// User-facing copy for the LIFF pages, and the one place that turns a failure into safe text.
export const TOO_MANY_ATTEMPTS = 'Too many attempts. Please try again in a few minutes.';
export const SOMETHING_WRONG = 'Something went wrong. Please close this page and open it again from LINE.';
export const SIGN_IN_UNFINISHED = "LINE sign-in didn't finish. Close this page and open it again from LINE.";
export const TICKET_NOT_YOURS = 'This order form was made for someone else. Tag the bot to get your own.';
export const TICKET_EXPIRED = 'This order form has expired. Ask the bot again.';
export const PRICE_CHANGED = 'The product price changed. Reload the product before reserving.';
export const UNKNOWN_RESERVATION =
  "We couldn't confirm your reservation. Check My reservations before you try again.";
export const UNKNOWN_CANCEL = "We couldn't confirm the cancellation. Reload to check.";
export const PRESS_AGAIN = 'Your LINE sign-in was renewed. Please press the button again.';

export const statusOf = error => error?.response?.status ?? error?.status;
export const codeOf = error => error?.response?.data?.code ?? error?.code;
export const isRateLimited = error => statusOf(error) === 429 || codeOf(error) === 'AUTH_OVERLOADED';
// No answer, or a server failure: the request may or may not have taken effect.
export const isUnknownResult = error => !error?.response || statusOf(error) >= 500;

// Messages the server sends for statuses below 500 are safe to show (as text).
export function serverMessage(error) {
  const message = error?.response?.data?.message;
  return typeof message === 'string' && message ? message : null;
}

// Sign-in and page-load failures.
export function signInMessage(error) {
  if (codeOf(error) === 'LINE_SIGN_IN_UNFINISHED') return SIGN_IN_UNFINISHED;
  if (isRateLimited(error)) return TOO_MANY_ATTEMPTS;
  return SOMETHING_WRONG;
}
