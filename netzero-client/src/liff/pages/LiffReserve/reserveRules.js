import {
  ADDRESS_NEEDED, codeOf, EVENT_NEEDED, isRateLimited, isServerRefusal, isUnknownResult, PICKUP_DATE_NEEDED, PICKUP_DATE_PAST,
  PRESS_AGAIN, QUANTITY_RANGE, SERVER, serverText, signInMessage, SOMETHING_WRONG, statusOf, TICKET_EXPIRED, TICKET_NOT_YOURS,
  TOO_MANY_ATTEMPTS, UNKNOWN_RESERVATION
} from '../../liffMessages';

// Rules of the Reserve page without React: limits, checks and what a refusal means.
export const DELIVERY = { delivery: 'จัดส่ง', pickup: 'รับที่ร้าน', event: 'รับที่กิจกรรม' };
export const toInt = value => (/^\d+$/.test(String(value).trim()) ? Number(value) : NaN);
export const productStock = product => Math.max(0, Math.min(Number(product.stock_quantity) || 0,
  Number(product.unassigned_stock_quantity ?? product.stock_quantity) || 0));
export const eventStock = event => Math.max(0, Number(event?.stock_quantity) || 0);
export const clampQuantity = (value, max) => Math.max(1, Math.min(toInt(value) || 1, max));
export const formatPrice = price => '฿' + Number(price).toLocaleString();

export function today() {
  const now = new Date();
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
}

// What stops the form from being sent, as text to show, or null.
export function formProblem({ form, event, max, address }) {
  const quantity = toInt(form.quantity);
  if (form.option === 'event' && !event) return EVENT_NEEDED;
  if (!(quantity >= 1 && quantity <= max)) return QUANTITY_RANGE(max);
  if (form.option === 'pickup' && !form.pickupDate) return PICKUP_DATE_NEEDED;
  if (form.option === 'pickup' && form.pickupDate < today()) return PICKUP_DATE_PAST;
  if (form.option === 'delivery' && !address) return ADDRESS_NEEDED;
  return null;
}

export function ticketMessage(error) {
  const code = codeOf(error);
  if (code === 'ORDER_TICKET_NOT_YOURS') return TICKET_NOT_YOURS;
  if (code === 'ORDER_TICKET_EXPIRED' || statusOf(error) === 410) return TICKET_EXPIRED;
  return signInMessage(error);
}

export function reserveFailure(error) {
  if (isRateLimited(error)) return { message: TOO_MANY_ATTEMPTS, locked: true };
  if (isUnknownResult(error)) return { message: UNKNOWN_RESERVATION, locked: true, checkList: true };
  const code = codeOf(error);
  if (code === 'ORDER_TICKET_EXPIRED' || statusOf(error) === 410) return { final: TICKET_EXPIRED };
  if (code === 'ORDER_TICKET_NOT_YOURS') return { final: TICKET_NOT_YOURS };
  if (statusOf(error) === 401 || code === 'REAUTHENTICATION_REQUIRED') return { message: PRESS_AGAIN };
  // Either refusal means the product changed under the form: a reload shows its new state.
  const reloadable = isServerRefusal(error, SERVER.PRICE_CHANGED) || isServerRefusal(error, SERVER.PRICE_ON_REQUEST);
  return { message: serverText(error) || SOMETHING_WRONG, ...(reloadable && { reloadable }) };
}

// The chat the page was opened from: 'group' or 'room' only; anything else (a 1:1 chat, an
// external browser, an SDK error) is not shared.
export function inSharedChat(sdk) {
  try {
    const type = sdk.context?.()?.type;
    return type === 'group' || type === 'room';
  } catch {
    return false;
  }
}
