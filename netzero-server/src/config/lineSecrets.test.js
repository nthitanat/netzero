const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readSecretFile, SECRET_FORMATS, liffAppUrl } = require('./lineSecrets');

let dir;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'line-secrets-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
const write = (name, value) => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, value, { mode: 0o600 });
  return file;
};
const SECRET = 'a'.repeat(32);

test('secret reader refuses relative paths, oversized files and bad formats', () => {
  const format = SECRET_FORMATS.channelSecret;
  const file = write('channel-secret', SECRET + '\n');
  expect(readSecretFile(file, format)).toBe(SECRET);
  const relative = path.relative(process.cwd(), file);
  for (const bad of [relative, '', undefined, 42]) {
    expect(() => readSecretFile(bad, format)).toThrow(
      expect.objectContaining({ code: 'AUTH_NOT_READY' })
    );
  }
  const large = write('large', SECRET + ' '.repeat(format.maxBytes));
  expect(() => readSecretFile(large, format)).toThrow(
    expect.objectContaining({ code: 'AUTH_NOT_READY' })
  );
  const wrong = write('wrong', 'A'.repeat(32));
  expect(() => readSecretFile(wrong, format)).toThrow(
    expect.objectContaining({ code: 'AUTH_NOT_READY' })
  );
  expect(() => readSecretFile(dir, format)).toThrow(
    expect.objectContaining({ code: 'AUTH_NOT_READY' })
  );
});

test('a missing file throws AUTH_NOT_READY without the path or the value in the message', () => {
  const missing = path.join(dir, 'missing-secret');
  let caught;
  try {
    readSecretFile(missing, SECRET_FORMATS.channelSecret);
  } catch (error) {
    caught = error;
  }
  expect(caught).toMatchObject({ code: 'AUTH_NOT_READY' });
  expect(caught.message).not.toContain(dir);
  expect(caught.cause).toBeUndefined();
  const wrong = write('wrong', 'not-a-secret-value');
  try {
    readSecretFile(wrong, SECRET_FORMATS.channelSecret);
  } catch (error) {
    expect(error.message).not.toContain('not-a-secret-value');
  }
});

test('secret formats accept the documented shapes only', () => {
  const ok = {
    channelSecret: '0123456789abcdef0123456789abcdef',
    channelAccessToken: 'abcDEF0123+/=._-'.repeat(4),
    loginChannelId: '1650000000',
    openAiKey: 'sk-' + 'A1_-'.repeat(10),
    logHashKey: 'k'.repeat(43)
  };
  const bad = {
    channelSecret: '0123456789ABCDEF0123456789abcdef',
    channelAccessToken: 'short',
    loginChannelId: '12345',
    openAiKey: 'pk-' + 'a'.repeat(30),
    logHashKey: 'k'.repeat(42)
  };
  for (const [name, value] of Object.entries(ok)) {
    expect(readSecretFile(write(name, value + '\n'), SECRET_FORMATS[name])).toBe(value);
    expect(() => readSecretFile(write(name + '-bad', bad[name]), SECRET_FORMATS[name])).toThrow(
      expect.objectContaining({ code: 'AUTH_NOT_READY' })
    );
  }
  for (const format of Object.values(SECRET_FORMATS)) expect(format.pattern.flags).toBe('');
});

test('secret reader never writes to process.env', () => {
  const before = { ...process.env };
  readSecretFile(write('channel-secret', SECRET), SECRET_FORMATS.channelSecret);
  expect(process.env).toEqual(before);
});

test('LIFF app URL must be https without credentials, query or hash, ending in /liff/', () => {
  expect(liffAppUrl('https://engagement.chula.ac.th/netzero/liff/')).toBe(
    'https://engagement.chula.ac.th/netzero/liff/'
  );
  for (const bad of [
    undefined,
    '',
    'http://engagement.chula.ac.th/netzero/liff/',
    'https://user:pass@engagement.chula.ac.th/netzero/liff/',
    'https://engagement.chula.ac.th/netzero/liff/?a=1',
    'https://engagement.chula.ac.th/netzero/liff/#x',
    'https://engagement.chula.ac.th/netzero/liff',
    'https://engagement.chula.ac.th/netzero/',
    'https://ENGAGEMENT.chula.ac.th/netzero/liff/'
  ]) {
    expect(() => liffAppUrl(bad)).toThrow(expect.objectContaining({ code: 'AUTH_NOT_READY' }));
  }
});
