// Operator script: creates the LINE rich menu (2x2: Catalog, My reservations, Link account, Help),
// uploads its image and makes it the default for every user. It never prints the access token,
// only ids. Run it yourself once per menu (design 7.3, rollout step R4):
//
//   node scripts/setupLineRichMenu.js /absolute/path/to/access-token-file /path/to/menu.png
//
// The token file holds the Messaging API channel access token (one line). The image is a PNG or
// JPEG of 2500x1686 pixels and at most 1 MB.
const fs = require('node:fs');
const path = require('node:path');
const { SECRET_FORMATS, readSecretFile } = require('../src/config/lineSecrets');
const { postProvider } = require('../src/adapters/providerHttp');

const API = 'https://api.line.me/v2/bot';
const DATA_API = 'https://api-data.line.me/v2/bot';
const MAX_IMAGE_BYTES = 1024 * 1024;
const CONTENT_TYPES = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg'
});
const RICH_MENU_ID = /^richmenu-[0-9a-f]{32}$/;
const USAGE = 'Usage: node scripts/setupLineRichMenu.js <absolute-token-file> <menu-image.png|jpg>';
const WIDTH = 2500;
const HEIGHT = 1686;
const CELL_WIDTH = WIDTH / 2;
const CELL_HEIGHT = HEIGHT / 2;
// No displayText: it would post a chat message for the user, which the bot would treat as text.
const CELLS = Object.freeze([
  { label: 'สินค้า', action: 'catalog' },
  { label: 'การจองของฉัน', action: 'my_reservations' },
  { label: 'เชื่อมต่อบัญชี', action: 'link' },
  { label: 'วิธีใช้', action: 'help' }
]);

function usageError(message = USAGE) {
  return Object.assign(new Error(message), { code: 'USAGE' });
}

// The menu definition LINE expects: four equal areas, each a postback `action=<name>`.
function richMenuDefinition() {
  return {
    size: { width: WIDTH, height: HEIGHT },
    selected: true,
    name: 'NetZero menu',
    chatBarText: 'เมนู',
    areas: CELLS.map(({ label, action }, index) => ({
      bounds: {
        x: (index % 2) * CELL_WIDTH,
        y: Math.floor(index / 2) * CELL_HEIGHT,
        width: CELL_WIDTH,
        height: CELL_HEIGHT
      },
      action: { type: 'postback', label, data: 'action=' + action }
    }))
  };
}

// The image must be a regular PNG or JPEG file of at most 1 MB; its contents are LINE's to check.
function readImage(imagePath) {
  const type = CONTENT_TYPES[path.extname(String(imagePath)).toLowerCase()];
  if (!type) throw usageError('The menu image must be a .png, .jpg or .jpeg file');
  let bytes;
  try {
    const stat = fs.statSync(imagePath);
    if (!stat.isFile() || stat.size === 0 || stat.size > MAX_IMAGE_BYTES) throw new Error('size');
    bytes = fs.readFileSync(imagePath);
  } catch {
    throw usageError('The menu image must be a readable file of at most 1 MB');
  }
  return { bytes, type };
}

async function main(argv, { fetchImpl = fetch, log = console.log } = {}) {
  if (!Array.isArray(argv) || argv.length !== 2) throw usageError();
  const [tokenFile, imagePath] = argv;
  // Same format as the server's own secret (R-9); an unreadable or malformed file is one error.
  const accessToken = readSecretFile(tokenFile, SECRET_FORMATS.channelAccessToken);
  const image = readImage(imagePath);
  const headers = { Authorization: 'Bearer ' + accessToken };
  const json = { ...headers, 'Content-Type': 'application/json', Accept: 'application/json' };

  const created = await postProvider({
    fetchImpl,
    url: API + '/richmenu',
    headers: json,
    body: JSON.stringify(richMenuDefinition()),
    timeoutMs: 5000
  });
  const richMenuId = created.richMenuId;
  if (typeof richMenuId !== 'string' || !RICH_MENU_ID.test(richMenuId)) {
    throw Object.assign(new Error('LINE returned no rich menu id'), {
      code: 'PROVIDER_UNAVAILABLE'
    });
  }
  log(JSON.stringify({ richMenuId, step: 'created' }));
  try {
    await postProvider({
      fetchImpl,
      url: DATA_API + '/richmenu/' + richMenuId + '/content',
      headers: { ...headers, 'Content-Type': image.type, Accept: 'application/json' },
      body: image.bytes,
      timeoutMs: 20000,
      optionalBody: true
    });
    log(JSON.stringify({ richMenuId, step: 'image uploaded' }));
    await postProvider({
      fetchImpl,
      url: API + '/user/all/richMenuId/' + richMenuId,
      headers: { ...headers, Accept: 'application/json' },
      timeoutMs: 5000,
      optionalBody: true
    });
  } catch (error) {
    // The menu exists but is unfinished: say which one, so the operator can delete it.
    log(JSON.stringify({ richMenuId, step: 'incomplete' }));
    throw error;
  }
  log(JSON.stringify({ richMenuId, step: 'default' }));
  return { richMenuId };
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    // A code only: never the message, which could carry a path.
    const code = typeof error?.code === 'string' ? error.code : 'FAILED';
    console.error('Rich menu setup failed:', code);
    if (code === 'USAGE') console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { main, richMenuDefinition };
