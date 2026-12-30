// All Thai copy the LIFF pages show for results and refusals, and the one place that turns a
// failure into safe text. Views keep only their own labels.
// A full-page message may have a title: { title, text }.
export const TOO_MANY_ATTEMPTS = 'ลองหลายครั้งเกินไป กรุณารอสักครู่แล้วลองใหม่';
export const SOMETHING_WRONG = 'เกิดข้อผิดพลาด กรุณาปิดหน้านี้แล้วเปิดใหม่จาก LINE';
export const SIGN_IN_UNFINISHED = 'เข้าสู่ระบบด้วย LINE ไม่สำเร็จ กรุณาปิดหน้านี้แล้วเปิดใหม่จาก LINE';
export const OPEN_FROM_LINE = 'กรุณาเปิดหน้านี้จาก LINE';
export const TICKET_NOT_YOURS = { title: 'แบบจองนี้เป็นของคนอื่น', text: 'แท็กบอตในแชตเพื่อขอแบบจองของคุณเอง' };
export const TICKET_EXPIRED = { title: 'แบบจองนี้หมดอายุแล้ว', text: 'กลับไปที่แชต แล้วขอแบบจองใหม่' };
export const PRICE_CHANGED = 'ราคาสินค้าเปลี่ยนแล้ว กรุณาโหลดข้อมูลสินค้าใหม่ก่อนจอง';
export const PRICE_ON_REQUEST = 'สินค้านี้ต้องสอบถามราคา กรุณาติดต่อผู้ขาย';
export const ONLY_MARKET = 'สินค้านี้จองผ่าน LINE ไม่ได้';
export const OUT_OF_STOCK = 'สินค้าหมด';
export const UNKNOWN_RESERVATION = 'ยังยืนยันไม่ได้ว่าจองสำเร็จหรือไม่ กรุณาดูที่การจองของฉันก่อนลองใหม่';
export const UNKNOWN_CANCEL = 'ยังยืนยันไม่ได้ว่ายกเลิกสำเร็จหรือไม่ กรุณาโหลดใหม่เพื่อตรวจสอบ';
export const ACCOUNT_BLOCKED = 'บัญชี LINE นี้ใช้จองสินค้าไม่ได้ กรุณาติดต่อ NetZero';
export const PRESS_AGAIN = 'ระบบต่ออายุการเข้าสู่ระบบ LINE ให้แล้ว กรุณากดอีกครั้ง';
export const CONTACT_FAILED = 'บันทึกข้อมูลไม่สำเร็จ กรุณาลองใหม่';

export const SELLERS_SEE = 'ผู้ขายจะเห็นชื่อ LINE และข้อมูลติดต่อที่คุณให้ไว้';
// Sellers find the LINE name by account, so connecting also shows it on orders already placed.
export const SELLERS_SEE_AFTER_CONNECT =
  'ผู้ขายที่คุณสั่งซื้อ รวมถึงคำสั่งซื้อก่อนหน้าของบัญชีนี้ จะเห็นชื่อ LINE และข้อมูลติดต่อของคุณ';
export const INVALID_LINE_ID = 'LINE ID ใช้ได้เฉพาะตัวอักษรอังกฤษ ตัวเลข จุด ขีด และขีดล่าง ไม่เกิน 20 ตัว';
export const PHONE_TOO_LONG = 'เบอร์โทรศัพท์ต้องไม่เกิน 20 ตัวอักษร';
export const ADDRESS_NEEDED = 'กรุณาเพิ่มที่อยู่สำหรับจัดส่ง';
export const EVENT_NEEDED = 'กรุณาเลือกกิจกรรม';
export const PICKUP_DATE_NEEDED = 'กรุณาเลือกวันที่มารับ';
export const PICKUP_DATE_PAST = 'กรุณาเลือกวันที่ตั้งแต่วันนี้เป็นต้นไป';
export const QUANTITY_RANGE = max => (max < 1 ? OUT_OF_STOCK : `กรุณาเลือกจำนวน 1 ถึง ${max}`);

export const LINKED_ALREADY = masked => `LINE นี้เชื่อมต่อกับ ${masked} อยู่แล้ว`;
export const NOTHING_MOVES = 'ไม่มีการจองที่ต้องย้าย';
export const MAY_MOVE = 'หากมีการจองที่ทำด้วย LINE นี้ จะย้ายไปบัญชีนี้';
export const UNKNOWN_CONNECT = 'ยังยืนยันการเชื่อมต่อไม่ได้ กรุณาปิดหน้านี้แล้วเปิดใหม่จาก LINE เพื่อตรวจสอบ';
export const UNKNOWN_UNDO = 'ยังยืนยันการยกเลิกการเชื่อมต่อไม่ได้ กรุณาปิดหน้านี้แล้วเปิดใหม่จาก LINE เพื่อตรวจสอบ';
export const UNDO_INVALID_LINK = 'ลิงก์ยกเลิกการเชื่อมต่อนี้ไม่ถูกต้อง';
export const NOTHING_TO_UNDO = 'ไม่มีการเชื่อมต่อล่าสุดให้ยกเลิก';
export const ASEM_OPEN_IN_BROWSER = 'เปิดในเบราว์เซอร์เพื่อเชื่อมต่อด้วย ASEMLLLHUB';
export const ASEM_START_AGAIN = 'เข้าสู่ระบบ ASEMLLLHUB ไม่สำเร็จ กรุณาเริ่มใหม่';
export const ASEM_UNAVAILABLE = 'เปิดหน้าเข้าสู่ระบบ ASEMLLLHUB ไม่ได้ กรุณาลองใหม่ หรือเลือกวิธีอื่น';
const LINE_NOT_CONFIRMED = 'LINE ยืนยันตัวตนไม่สำเร็จ กรุณาปิดหน้านี้แล้วเปิดใหม่จาก LINE';

export const statusOf = error => error?.response?.status ?? error?.status;
export const codeOf = error => error?.response?.data?.code ?? error?.code;
export const isRateLimited = error => statusOf(error) === 429 || codeOf(error) === 'AUTH_OVERLOADED';
// No answer, or a server failure: the request may or may not have taken effect.
export const isUnknownResult = error => !error?.response || statusOf(error) >= 500;

// The server answers in English and gives several refusals the same code, so known refusals are
// recognised by their text. Anything else returns null and the caller shows its general text:
// English never reaches the page.
export const SERVER = {
  PRICE_CHANGED: 'The product price changed. Reload the product before reserving.',
  PRICE_ON_REQUEST: "This product's price is on request; contact the seller"
};
const SERVER_TEXT = new Map([
  [SERVER.PRICE_CHANGED, PRICE_CHANGED],
  [SERVER.PRICE_ON_REQUEST, PRICE_ON_REQUEST],
  ['You have 5 pending reservations. Cancel one or wait for the seller.',
    'คุณมีการจองที่รอยืนยันครบ 5 รายการแล้ว กรุณายกเลิกบางรายการหรือรอผู้ขายยืนยัน'],
  ['Only market products can be reserved from LINE', ONLY_MARKET],
  ['Cannot reserve your own product', 'จองสินค้าของคุณเองไม่ได้'],
  ['Product not found', 'ไม่พบสินค้านี้แล้ว'],
  ['Product is not available for this event', 'สินค้านี้ไม่มีในกิจกรรมที่เลือกแล้ว'],
  ['Only pending reservations can be cancelled', 'การจองนี้ยกเลิกไม่ได้แล้ว เพราะไม่ได้อยู่ในสถานะรอยืนยัน'],
  ['Invalid email or password', 'อีเมลหรือรหัสผ่านไม่ถูกต้อง'],
  ['Password sign-in is not available for this account', 'บัญชีนี้เข้าสู่ระบบด้วยรหัสผ่านไม่ได้'],
  ['This account is already connected to a LINE account', 'บัญชีนี้เชื่อมต่อกับ LINE อื่นอยู่แล้ว'],
  ['This LINE account is already connected to another account', 'LINE นี้เชื่อมต่อกับบัญชีอื่นอยู่แล้ว'],
  ['These orders cannot move to an account that sells the products', 'ย้ายการจองไปบัญชีที่เป็นผู้ขายสินค้านั้นไม่ได้'],
  ['Enter a LINE ID using letters, numbers, dots, dashes or underscores', INVALID_LINE_ID]
]);
const STOCK_LEFT = /^Insufficient (?:event |unassigned )?stock\. Available: (\d+)$/;

export function serverText(error) {
  const message = error?.response?.data?.message;
  if (typeof message !== 'string') return null;
  const left = message.match(STOCK_LEFT);
  if (left) return `สินค้าเหลือไม่พอ คงเหลือ ${left[1]}`;
  return SERVER_TEXT.get(message) || null;
}
export const isServerRefusal = (error, text) => error?.response?.data?.message === text;

// Sign-in and page-load failures.
export function signInMessage(error) {
  if (codeOf(error) === 'LINE_SIGN_IN_UNFINISHED') return SIGN_IN_UNFINISHED;
  if (isRateLimited(error)) return TOO_MANY_ATTEMPTS;
  // The linked account was deactivated (or is an admin): no session and no new account.
  if (codeOf(error) === 'FORBIDDEN') return ACCOUNT_BLOCKED;
  return SOMETHING_WRONG;
}

// PUT /line/me/contact. Saving the same details twice is harmless, so any failure may be tried again.
export function contactMessage(error) {
  if (isRateLimited(error)) return TOO_MANY_ATTEMPTS;
  if (statusOf(error) === 401) return PRESS_AGAIN;
  return serverText(error) || CONTACT_FAILED;
}

// The ID token for connect and undo: an unfinished LINE login has its own message (m4).
const sdkFailure = error => codeOf(error) === 'LINE_SIGN_IN_UNFINISHED' && !error?.response;

// Password sign-in on #/liff/link. A sign-in has no side effect, so an unclear result can be tried again.
export function passwordSignInMessage(error) {
  if (isRateLimited(error)) return TOO_MANY_ATTEMPTS;
  if (!error?.response) return 'เชื่อมต่อ NetZero ไม่ได้ กรุณาลองใหม่';
  if (statusOf(error) >= 500) return SOMETHING_WRONG;
  return serverText(error) || 'เข้าสู่ระบบไม่สำเร็จ กรุณาตรวจสอบอีเมลและรหัสผ่าน';
}

// POST /auth/line/link refusals (Task 9 table).
export function connectMessage(error) {
  if (sdkFailure(error)) return SIGN_IN_UNFINISHED;
  if (isRateLimited(error)) return TOO_MANY_ATTEMPTS;
  if (isUnknownResult(error)) return UNKNOWN_CONNECT;
  switch (codeOf(error)) {
    case 'REAUTHENTICATION_REQUIRED': return 'เข้าสู่ระบบไว้นานเกินไป กรุณาเข้าสู่ระบบใหม่อีกครั้ง';
    case 'INVALID_GRANT': return LINE_NOT_CONFIRMED;
    case 'FORBIDDEN': return 'บัญชีนี้เชื่อมต่อกับ LINE ไม่ได้';
    case 'CONFLICT': return serverText(error) || 'บัญชีนี้หรือ LINE นี้เชื่อมต่ออยู่แล้ว';
    default: return serverText(error) || SOMETHING_WRONG;
  }
}

// POST /auth/line/link/undo refusals.
export function undoMessage(error) {
  if (sdkFailure(error)) return SIGN_IN_UNFINISHED;
  if (isRateLimited(error)) return TOO_MANY_ATTEMPTS;
  if (isUnknownResult(error)) return UNKNOWN_UNDO;
  switch (codeOf(error)) {
    case 'INVALID_GRANT': return 'ลิงก์นี้ใช้กับ LINE นี้ไม่ได้';
    case 'ATTEMPT_EXPIRED': return 'เลยกำหนด 7 วันสำหรับยกเลิกการเชื่อมต่อนี้แล้ว';
    case 'CONFLICT': return 'การเชื่อมต่อนี้ถูกยกเลิกหรือเปลี่ยนไปแล้ว';
    default: return SOMETHING_WRONG;
  }
}
