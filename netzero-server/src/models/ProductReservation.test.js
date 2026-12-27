const ProductReservation = require('./ProductReservation');

const read = (row) =>
  ProductReservation.findById(4, {
    tx: { execute: jest.fn().mockResolvedValue([[{ reservation_id: 4, ...row }]]) }
  });

test('the placeholder email of an automatic LINE account is not shown as a contact', async () => {
  const { customer } = await read({ customer_email: 'line-ab12@line-users.invalid' });
  expect(customer.email).toBeNull();
});

test.each(['someone@example.com', 'someone@line-users.invalid.example.com'])(
  'a real email (%s) is kept',
  async (email) => {
    const { customer } = await read({ customer_email: email });
    expect(customer.email).toBe(email);
  }
);

test('LINE details are empty for a customer without LINE', async () => {
  const { customer } = await read({ customer_email: 'someone@example.com' });
  expect(customer).toMatchObject({ lineName: null, lineContactId: null });
});
