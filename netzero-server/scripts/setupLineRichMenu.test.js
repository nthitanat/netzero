const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { main, richMenuDefinition } = require('./setupLineRichMenu');

const TOKEN = 'TokenValue0123456789+/=._-TokenValue';
const MENU_ID = 'richmenu-' + 'a'.repeat(32);
let dir;
let tokenFile;
let imageFile;

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rich-menu-test-'));
  tokenFile = path.join(dir, 'token');
  imageFile = path.join(dir, 'menu.png');
  fs.writeFileSync(tokenFile, TOKEN + '\n');
  fs.writeFileSync(imageFile, Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const ok = (body = {}) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });

function fakeFetch(handlers = {}) {
  return jest.fn(async (url) => {
    if (handlers[url]) return handlers[url]();
    if (url.endsWith('/richmenu')) return ok({ richMenuId: MENU_ID });
    return ok();
  });
}

test('requiring the script does not run it', () => {
  expect(typeof main).toBe('function');
  expect(process.exitCode).toBeUndefined();
});

test('the menu is 2x2 with the four postbacks and no displayText', () => {
  const menu = richMenuDefinition();
  expect(menu.size).toEqual({ width: 2500, height: 1686 });
  expect(menu.areas.map((area) => area.action.data)).toEqual([
    'action=catalog',
    'action=my_reservations',
    'action=link',
    'action=help'
  ]);
  expect(menu.chatBarText).toBe('เมนู');
  expect(menu.areas.map((area) => area.action.label)).toEqual([
    'สินค้า',
    'การจองของฉัน',
    'เชื่อมต่อบัญชี',
    'วิธีใช้'
  ]);
  expect(menu.areas.map((area) => [area.bounds.x, area.bounds.y])).toEqual([
    [0, 0],
    [1250, 0],
    [0, 843],
    [1250, 843]
  ]);
  for (const area of menu.areas) {
    expect(area.bounds).toMatchObject({ width: 1250, height: 843 });
    expect(area.action.type).toBe('postback');
    expect(area.action.displayText).toBeUndefined();
  }
});

test('creates the menu, uploads the image and sets it as default, printing ids only', async () => {
  const fetchImpl = fakeFetch();
  const lines = [];
  const result = await main([tokenFile, imageFile], { fetchImpl, log: (line) => lines.push(line) });
  expect(result).toEqual({ richMenuId: MENU_ID });
  expect(fetchImpl.mock.calls.map(([url, init]) => [init.method, url])).toEqual([
    ['POST', 'https://api.line.me/v2/bot/richmenu'],
    ['POST', `https://api-data.line.me/v2/bot/richmenu/${MENU_ID}/content`],
    ['POST', `https://api.line.me/v2/bot/user/all/richMenuId/${MENU_ID}`]
  ]);
  for (const [, init] of fetchImpl.mock.calls) {
    expect(init.headers.Authorization).toBe('Bearer ' + TOKEN);
    expect(init.redirect).toBe('error');
  }
  expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual(richMenuDefinition());
  const upload = fetchImpl.mock.calls[1][1];
  expect(upload.headers['Content-Type']).toBe('image/png');
  expect(Buffer.from(upload.body)).toEqual(fs.readFileSync(imageFile));
  expect(lines.map((line) => JSON.parse(line).richMenuId)).toEqual([MENU_ID, MENU_ID, MENU_ID]);
  expect(lines.join('\n')).not.toContain(TOKEN);
  expect(lines.join('\n')).not.toContain(dir);
});

test('a bad token file is refused before any request, without printing it', async () => {
  const fetchImpl = fakeFetch();
  const bad = path.join(dir, 'bad-token');
  fs.writeFileSync(bad, 'short');
  const spaced = path.join(dir, 'spaced-token');
  fs.writeFileSync(spaced, 'Token Value 0123456789 with spaces');
  const attempts = [bad, spaced, path.join(dir, 'missing'), 'relative/token', dir, ''];
  for (const file of attempts) {
    const error = await main([file, imageFile], { fetchImpl, log: jest.fn() }).catch((e) => e);
    expect(error.code).toBe('AUTH_NOT_READY');
    expect(error.message).not.toContain(dir);
    expect(error.message).not.toContain('Token Value');
  }
  expect(fetchImpl).not.toHaveBeenCalled();
});

test('wrong arguments or a bad image are refused before any request', async () => {
  const fetchImpl = fakeFetch();
  const text = path.join(dir, 'menu.txt');
  fs.writeFileSync(text, 'x');
  const big = path.join(dir, 'big.png');
  fs.writeFileSync(big, Buffer.alloc(1024 * 1024 + 1));
  const empty = path.join(dir, 'empty.png');
  fs.writeFileSync(empty, '');
  for (const args of [[], [tokenFile], [tokenFile, imageFile, 'extra']]) {
    await expect(main(args, { fetchImpl })).rejects.toMatchObject({ code: 'USAGE' });
  }
  for (const image of [text, big, empty, path.join(dir, 'missing.png'), dir + '.png']) {
    await expect(main([tokenFile, image], { fetchImpl })).rejects.toMatchObject({
      code: 'USAGE'
    });
  }
  expect(fetchImpl).not.toHaveBeenCalled();
});

test('a failure after creation names the unfinished menu and is rethrown by code', async () => {
  const fetchImpl = fakeFetch({
    [`https://api-data.line.me/v2/bot/richmenu/${MENU_ID}/content`]: () =>
      new Response('{}', { status: 400, headers: { 'content-type': 'application/json' } })
  });
  const lines = [];
  await expect(
    main([tokenFile, imageFile], { fetchImpl, log: (line) => lines.push(line) })
  ).rejects.toMatchObject({ code: 'INVALID_GRANT' });
  expect(lines.map((line) => JSON.parse(line).step)).toEqual(['created', 'incomplete']);
  expect(fetchImpl).toHaveBeenCalledTimes(2);
  expect(lines.join('\n')).not.toContain(TOKEN);
});

test('an unexpected rich menu id from LINE is refused', async () => {
  const fetchImpl = fakeFetch({
    'https://api.line.me/v2/bot/richmenu': () => ok({ richMenuId: '../../x' })
  });
  await expect(main([tokenFile, imageFile], { fetchImpl, log: jest.fn() })).rejects.toMatchObject({
    code: 'PROVIDER_UNAVAILABLE'
  });
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});
