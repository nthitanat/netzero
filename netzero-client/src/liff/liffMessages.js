// User-facing copy for the LIFF pages, and the one place that turns a failure into safe text.
export const TOO_MANY_ATTEMPTS = 'Too many attempts. Please try again in a few minutes.';
export const SOMETHING_WRONG = 'Something went wrong. Please close this page and open it again from LINE.';
export const SIGN_IN_UNFINISHED = "LINE sign-in didn't finish. Close this page and open it again from LINE.";
export const TICKET_NOT_YOURS = 'This order form was made for someone else. Tag the bot to get your own.';
export const TICKET_EXPIRED = 'This order form has expired. Ask the bot again.';
export const PRICE_CHANGED = 'The product price changed. Reload the product before reserving.';
// The server's 409 when a product turned price-on-request after the form opened.
export const PRICE_ON_REQUEST_REFUSED = "This product's price is on request; contact the seller";
export const PRICE_ON_REQUEST = "This product's price is on request. Please contact the seller.";
export const UNKNOWN_RESERVATION =
  "We couldn't confirm your reservation. Check My reservations before you try again.";
export const UNKNOWN_CANCEL = "We couldn't confirm the cancellation. Reload to check.";
export const ACCOUNT_BLOCKED = "This LINE account can't place orders. Please contact NetZero.";
export const PRESS_AGAIN = 'Your LINE sign-in was renewed. Please press the button again.';

export const SELLERS_SEE = 'Sellers you order from will see your LINE name and the contact details you provide.';
// Sellers find the LINE name by account, so connecting also shows it on orders already placed.
export const SELLERS_SEE_AFTER_CONNECT =
  "Sellers you order from, including on this account's earlier orders, will see your LINE name and contact details.";
export const INVALID_LINE_ID = 'Enter a LINE ID using letters, numbers, dots, dashes or underscores.';
export const PHONE_TOO_LONG = 'Enter a phone number of at most 20 characters.';

export const LINKED_ALREADY = masked => `This LINE is already connected to ${masked}.`;
export const NOTHING_MOVES = 'No orders will move.';
export const UNKNOWN_CONNECT = "We couldn't confirm the connection. Close this page and open it again from LINE to check.";
export const UNKNOWN_UNDO = "We couldn't confirm the undo. Close this page and open it again from LINE to check.";
export const UNDO_INVALID_LINK = 'This undo link is not valid.';
export const NOTHING_TO_UNDO = 'There is no recent connection to undo.';
export const ASEM_OPEN_IN_BROWSER = 'Open in your browser to connect with ASEM';
export const ASEM_START_AGAIN = "We couldn't complete ASEM sign-in. Please start again.";
export const ASEM_UNAVAILABLE = 'Could not open ASEM sign-in. You can still sign in with your NetZero account.';
const LINE_NOT_CONFIRMED = "LINE couldn't confirm it's you. Close this page and open it again from LINE.";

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
  // The linked account was deactivated (or is an admin): no session and no new account.
  if (codeOf(error) === 'FORBIDDEN') return ACCOUNT_BLOCKED;
  return SOMETHING_WRONG;
}

// The ID token for connect and undo: an unfinished LINE login has its own message (m4).
const sdkFailure = error => codeOf(error) === 'LINE_SIGN_IN_UNFINISHED' && !error?.response;

// Password sign-in on #/liff/link. A sign-in has no side effect, so an unclear result can be tried again.
export function passwordSignInMessage(error) {
  if (isRateLimited(error)) return TOO_MANY_ATTEMPTS;
  if (!error?.response) return "We couldn't reach NetZero. Please try again.";
  if (statusOf(error) >= 500) return SOMETHING_WRONG;
  return serverMessage(error) || 'Sign-in failed. Check your email and password.';
}

// POST /auth/line/link refusals (Task 9 table).
export function connectMessage(error) {
  if (sdkFailure(error)) return SIGN_IN_UNFINISHED;
  if (isRateLimited(error)) return TOO_MANY_ATTEMPTS;
  if (isUnknownResult(error)) return UNKNOWN_CONNECT;
  switch (codeOf(error)) {
    case 'REAUTHENTICATION_REQUIRED': return 'Your sign-in is too old to connect. Please sign in again.';
    case 'INVALID_GRANT': return LINE_NOT_CONFIRMED;
    case 'FORBIDDEN': return 'This account cannot be connected to LINE.';
    case 'CONFLICT': return serverMessage(error) || 'This account or this LINE is already connected.';
    default: return serverMessage(error) || SOMETHING_WRONG;
  }
}

// POST /auth/line/link/undo refusals.
export function undoMessage(error) {
  if (sdkFailure(error)) return SIGN_IN_UNFINISHED;
  if (isRateLimited(error)) return TOO_MANY_ATTEMPTS;
  if (isUnknownResult(error)) return UNKNOWN_UNDO;
  switch (codeOf(error)) {
    case 'INVALID_GRANT': return 'This undo link is not valid for this LINE account.';
    case 'ATTEMPT_EXPIRED': return 'The 7 days to undo this connection have passed.';
    case 'CONFLICT': return 'This connection was already undone or has changed since.';
    default: return serverMessage(error) || SOMETHING_WRONG;
  }
}
