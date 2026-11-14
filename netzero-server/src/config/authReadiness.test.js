test('disabled optional auth features issue no metadata or provider queries', async () => {
  const database = { execute: jest.fn(() => { throw new Error('unexpected storage query'); }) };
  const result = await require('./authReadiness').verifyAuthReadiness({ database, features: {} });
  expect(result.ready).toBe(true); expect(database.execute).not.toHaveBeenCalled();
});
test('enabled local renewal rejects missing required storage', async () => {
  const verifier = require('./authReadiness');
  await expect(verifier.verifyAuthReadiness({ database: { execute: async () => [[]] }, features: { localRefresh: true } }))
    .rejects.toMatchObject({ code: 'AUTH_SCHEMA_NOT_READY' });
});
test('a local Glocal handoff cannot activate before independent local renewal', async () => {
  const verifier = require('./authReadiness');
  await expect(verifier.verifyAuthReadiness({ database: {}, features: { localHandoff: true } }))
    .rejects.toMatchObject({ code: 'AUTH_CONFIG_INVALID' });
});
