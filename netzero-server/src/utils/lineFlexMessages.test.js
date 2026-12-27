const {
  buildProductCarousel,
  buildReservationList,
  buildLinkButton,
  buildUndoNotice,
  mentionLine
} = require('./lineFlexMessages');

const LIFF = 'https://liff.line.me/2013263721-kw5WAFIN';

function product(n, overrides = {}) {
  return {
    id: n,
    name: `Product ${n}`,
    price: 120 + n,
    unit: 'kg',
    stockQuantity: n,
    community: { nameEn: 'Green Village' },
    imageUrl: `https://img.example/p${n}.jpg`,
    ...overrides
  };
}

const many = (count) => Array.from({ length: count }, (_, i) => product(i + 1));
const ticketFor = (p) => `ticket-${p.id}`;

describe('buildProductCarousel', () => {
  test('carousel never exceeds its cap', () => {
    const search = buildProductCarousel(many(12), { liffBase: LIFF, ticketFor });
    expect(search.type).toBe('flex');
    expect(search.contents.type).toBe('carousel');
    expect(search.contents.contents).toHaveLength(5);
    const catalog = buildProductCarousel(many(30), { liffBase: LIFF, ticketFor, max: 10 });
    expect(catalog.contents.contents).toHaveLength(10);
    const huge = buildProductCarousel(many(30), { liffBase: LIFF, ticketFor, max: 99 });
    expect(huge.contents.contents).toHaveLength(12);
  });

  test('button URIs carry only the ticket id, never a LINE id', () => {
    const msg = buildProductCarousel(many(2), { liffBase: LIFF, ticketFor });
    for (const [i, bubble] of msg.contents.contents.entries()) {
      const action = bubble.footer.contents[0].action;
      expect(action.type).toBe('uri');
      expect(action.label).toBe('จอง');
      expect(action.uri).toBe(`${LIFF}#/liff/reserve?ticket=ticket-${i + 1}`);
    }
    const json = JSON.stringify(msg);
    expect(json).not.toMatch(/U[0-9a-f]{32}/);
  });

  test('bubble shows image, name, price and unit, stock and community', () => {
    const [bubble] = buildProductCarousel([product(1)], { liffBase: LIFF, ticketFor }).contents
      .contents;
    expect(bubble.type).toBe('bubble');
    expect(bubble.hero).toEqual({
      type: 'image',
      url: 'https://img.example/p1.jpg',
      size: 'full',
      aspectRatio: '20:13',
      aspectMode: 'cover'
    });
    expect(bubble.body.layout).toBe('vertical');
    const text = JSON.stringify(bubble.body);
    expect(text).toContain('Product 1');
    expect(text).toContain('121');
    expect(text).toContain('kg');
    expect(text).toContain('Green Village');
    expect(bubble.footer.contents[0].style).toBe('primary');
  });

  test('a price-on-request product shows no price, no unit price and no Reserve button', () => {
    const ticketForSpy = jest.fn(ticketFor);
    const msg = buildProductCarousel(
      [product(1, { price: null, priceOnRequest: true }), product(2)],
      { liffBase: LIFF, ticketFor: ticketForSpy }
    );
    const [requested, priced] = msg.contents.contents;
    const text = JSON.stringify(requested.body);
    expect(text).toContain('สอบถามราคา');
    expect(text).not.toContain('฿');
    expect(requested).not.toHaveProperty('footer');
    expect(ticketForSpy).not.toHaveBeenCalledWith(expect.objectContaining({ id: 1 }));
    expect(priced.footer.contents[0].action.label).toBe('จอง');
  });

  test('hero is omitted without a public https image', () => {
    const msg = buildProductCarousel(
      [
        product(1, { imageUrl: 'http://img.example/a.jpg' }),
        product(2, { imageUrl: null }),
        product(3, { imageUrl: '/uploads/a.jpg' }),
        product(4, { imageUrl: 'https://localhost/a.jpg' })
      ],
      { liffBase: LIFF, ticketFor }
    );
    for (const bubble of msg.contents.contents) expect(bubble).not.toHaveProperty('hero');
  });

  test('names never exceed 40 characters, ellipsis included', () => {
    const msg = buildProductCarousel([product(1, { name: 'n'.repeat(500) })], {
      liffBase: LIFF,
      ticketFor
    });
    const nameText = msg.contents.contents[0].body.contents[0].text;
    expect([...nameText]).toHaveLength(40);
    expect(nameText.endsWith('…')).toBe(true);
  });

  test('altText never exceeds 400 UTF-16 units, even for a full catalog of long names', () => {
    for (const name of ['n'.repeat(500), '😀'.repeat(200), 'ก'.repeat(100) + '😀'.repeat(30)]) {
      const msg = buildProductCarousel(
        many(10).map((p) => ({ ...p, name })),
        {
          liffBase: LIFF,
          ticketFor,
          max: 10
        }
      );
      expect(msg.contents.contents).toHaveLength(10);
      expect(msg.altText.length).toBeLessThanOrEqual(400);
      expect(msg.altText.length).toBeGreaterThan(390);
      expect(msg.altText.endsWith('…')).toBe(true);
      // never ends in half of a surrogate pair
      expect(msg.altText).not.toMatch(/[\ud800-\udbff]…$/);
    }
    const short = buildProductCarousel([product(1)], { liffBase: LIFF, ticketFor });
    expect(short.altText).toBe('สินค้า: Product 1');
  });

  test('a product without a ticket gets no Reserve button; no products gives null', () => {
    const msg = buildProductCarousel([product(1)], { liffBase: LIFF, ticketFor: () => null });
    expect(msg.contents.contents[0]).not.toHaveProperty('footer');
    expect(buildProductCarousel([], { liffBase: LIFF, ticketFor })).toBeNull();
  });
});

describe('other builders', () => {
  test('stock and reservation status are shown in Thai', () => {
    const cards = buildProductCarousel([product(3), product(4, { stockQuantity: 0 })], {
      liffBase: LIFF,
      ticketFor
    });
    const [inStock, soldOut] = cards.contents.contents.map((b) => JSON.stringify(b.body));
    expect(inStock).toContain('คงเหลือ 3');
    expect(soldOut).toContain('สินค้าหมด');
    const rows = ['pending', 'confirmed', 'cancelled', 'other'].map((status) => ({
      productName: 'Rice',
      quantity: 1,
      status
    }));
    const list = JSON.stringify(buildReservationList(rows, { liffBase: LIFF }));
    for (const word of ['รอยืนยัน', 'ยืนยันแล้ว', 'ยกเลิกแล้ว', 'other']) {
      expect(list).toContain(`(${word})`);
    }
  });

  test('reservation list links to the reservations page', () => {
    const msg = buildReservationList(
      [{ id: 1, productName: 'Rice', quantity: 2, status: 'pending' }],
      { liffBase: LIFF }
    );
    expect(msg.type).toBe('flex');
    const json = JSON.stringify(msg);
    expect(json).toContain('Rice x 2 (รอยืนยัน)');
    expect(msg.altText).toBe('รายการจองของคุณ');
    expect(msg.contents.footer.contents[0].action.label).toBe('จัดการการจอง');
    expect(json).toContain(`${LIFF}#/liff/reservations`);
    expect(buildReservationList([], { liffBase: LIFF })).toEqual({
      type: 'text',
      text: 'คุณยังไม่มีรายการจองค่ะ'
    });
  });

  test('link button opens the link page', () => {
    const msg = buildLinkButton({ liffBase: LIFF });
    expect(msg.contents.footer.contents[0].action.label).toBe('เชื่อมต่อบัญชี');
    const json = JSON.stringify(msg);
    expect(json).not.toMatch(/NetZero|ASEM/);
    expect(json).toContain(`${LIFF}#/liff/link`);
  });

  test('undo notice carries the undo id and masked account only', () => {
    const msg = buildUndoNotice({
      liffBase: LIFF,
      undoId: 'abc_-123',
      maskedAccount: 's***@x.com'
    });
    const json = JSON.stringify(msg);
    expect(json).toContain(`${LIFF}#/liff/undo?change=abc_-123`);
    expect(json).toContain('LINE ของคุณเชื่อมต่อกับบัญชี s***@x.com แล้วค่ะ');
    expect(json).not.toContain('NetZero');
    expect(msg.contents.footer.contents[0].action.label).toBe('ยกเลิกการเชื่อมต่อ');
  });

  test('mention line is a textV2 message with the user substitution', () => {
    expect(mentionLine({ userId: 'U1', text: 'hello' })).toEqual({
      type: 'textV2',
      text: '{user} hello',
      substitution: { user: { type: 'mention', mentionee: { type: 'user', userId: 'U1' } } }
    });
  });
});
