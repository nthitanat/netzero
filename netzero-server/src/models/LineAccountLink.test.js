const { isLineOnlyUser } = require('./LineAccountLink');

const failing = (error) => ({ execute: jest.fn().mockRejectedValue(error) });

test('a missing link table means no line-only account', async () => {
  const tx = failing({ code: 'ER_NO_SUCH_TABLE', errno: 1146 });
  await expect(isLineOnlyUser(7, { tx })).resolves.toBe(false);
  expect(tx.execute).toHaveBeenCalledTimes(1);
});

test('every other database error still propagates', async () => {
  const lost = Object.assign(new Error('lost'), { code: 'PROTOCOL_CONNECTION_LOST' });
  await expect(isLineOnlyUser(7, { tx: failing(lost) })).rejects.toBe(lost);
  const otherTable = Object.assign(new Error('bad'), { code: 'ER_BAD_FIELD_ERROR', errno: 1054 });
  await expect(isLineOnlyUser(7, { tx: failing(otherTable) })).rejects.toBe(otherTable);
});

test('a present link row still decides the answer', async () => {
  const answer = (value) => ({ execute: jest.fn().mockResolvedValue([value]) });
  await expect(isLineOnlyUser(7, { tx: answer([{ is_line_only: 1 }]) })).resolves.toBe(true);
  await expect(isLineOnlyUser(7, { tx: answer([{ is_line_only: 0 }]) })).resolves.toBe(false);
  await expect(isLineOnlyUser(7, { tx: answer([]) })).resolves.toBe(false);
});
