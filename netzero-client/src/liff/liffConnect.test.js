import { createLiffConnect } from './liffConnect';
import { fakeServer, ok } from './testServer';
import { AUTH_LOGIN, AUTH_LOGOUT, LINE } from '../api/endpoints';

const pair = { accessToken: 'temp-access', refreshToken: 'temp-refresh', user: { id: 31 } };

test('password sign-in posts straight to the login route with no session header', async () => {
  const server = fakeServer({ ['POST ' + AUTH_LOGIN]: () => ok(pair) });
  const connect = createLiffConnect({ adapter: server.adapter });
  await expect(connect.passwordSignIn({ email: 'a@example.com', password: 'secret-pass' })).resolves.toEqual(pair);
  expect(server.calls).toEqual([{ key: 'POST ' + AUTH_LOGIN, body: { email: 'a@example.com', password: 'secret-pass' }, auth: undefined }]);
});

test('link sends confirm with the temporary pair, sign-out sends its refresh token, undo needs no session', async () => {
  const server = fakeServer({
    ['POST ' + LINE.LINK]: () => ok({ movedReservationCount: 1 }),
    ['POST ' + AUTH_LOGOUT]: () => ok({ revocation: 'confirmed' }),
    ['POST ' + LINE.LINK_UNDO]: () => ok({ restored: true })
  });
  const connect = createLiffConnect({ adapter: server.adapter });
  await connect.link(pair, 'fresh-id-token');
  await connect.signOut(pair);
  await connect.undo('fresh-id-token', 'u'.repeat(43));
  await connect.undo('fresh-id-token');
  expect(server.calls).toEqual([
    { key: 'POST ' + LINE.LINK, body: { idToken: 'fresh-id-token', confirm: true }, auth: 'Bearer temp-access' },
    { key: 'POST ' + AUTH_LOGOUT, body: { refreshToken: 'temp-refresh' }, auth: undefined },
    { key: 'POST ' + LINE.LINK_UNDO, body: { idToken: 'fresh-id-token', undoId: 'u'.repeat(43) }, auth: undefined },
    { key: 'POST ' + LINE.LINK_UNDO, body: { idToken: 'fresh-id-token' }, auth: undefined }
  ]);
});

test('failures keep only status, code and message: never the password or tokens', async () => {
  const server = fakeServer({ ['POST ' + AUTH_LOGIN]: () => [401, { code: 'UNAUTHORIZED', message: 'Invalid email or password' }] });
  const connect = createLiffConnect({ adapter: server.adapter });
  const error = await connect.passwordSignIn({ email: 'a@example.com', password: 'secret-pass' }).catch(e => e);
  expect(error.message).toBe('Invalid email or password');
  expect(error.response).toEqual({ status: 401, data: { code: 'UNAUTHORIZED', message: 'Invalid email or password' } });
  expect(JSON.stringify(error)).not.toContain('secret-pass');
  expect(error.config).toBeUndefined();
  expect(error.request).toBeUndefined();
});
