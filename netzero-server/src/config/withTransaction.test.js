const create = () => require('./withTransaction').createTransactionRunner;
test('failed work rolls back and releases its connection', async () => {
  const original = new Error('work failed');
  const connection = { beginTransaction: jest.fn(), commit: jest.fn(), rollback: jest.fn(), release: jest.fn() };
  const run = create()({ getConnection: async () => connection });
  await expect(run(async () => { throw original; })).rejects.toBe(original);
  expect(connection.rollback).toHaveBeenCalledTimes(1);
  expect(connection.release).toHaveBeenCalledTimes(1);
  expect(connection.commit).not.toHaveBeenCalled();
});
test('failed rollback evicts the connection and preserves the primary transaction failure', async () => {
  const original = new Error('commit failed');
  const connection = { beginTransaction: async () => {}, commit: async () => { throw original; },
    rollback: async () => { throw new Error('rollback failed'); }, release: jest.fn(), destroy: jest.fn() };
  await expect(create()({ getConnection: async () => connection })(async () => 1)).rejects.toBe(original);
  expect(connection.destroy).toHaveBeenCalledTimes(1);
  expect(connection.release).not.toHaveBeenCalled();
});
