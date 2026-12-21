const { spawnSync } = require('node:child_process');
const { readdirSync } = require('node:fs');
const path = require('node:path');

// The OpenAI SDKs load only when the LINE feature builds its assistant client: with the feature
// off, requiring the API's routers and the LINE runtime adds no process listeners and loads
// neither package. Checked in a fresh Node process, because Jest keeps its own module registry.
const SOURCE = path.resolve(__dirname, '..');
const EVENTS = ['SIGINT', 'SIGTERM', 'unhandledRejection', 'beforeExit'];

const PROBE = `
const events = ${JSON.stringify(EVENTS)};
const count = () => Object.fromEntries(events.map((name) => [name, process.listenerCount(name)]));
const before = count();
for (const file of JSON.parse(process.argv[1])) require(file);
const after = count();
const loaded = Object.keys(require.cache).filter((key) =>
  /[\\\\/]node_modules[\\\\/](@openai[\\\\/]agents[^\\\\/]*|openai)[\\\\/]/.test(key));
process.stdout.write('\\nPROBE ' + JSON.stringify({ before, after, loaded }) + '\\n');
process.exit(0);
`;

test('the API routers and LINE runtime load without the OpenAI SDKs while the feature is off', () => {
  const routes = readdirSync(path.join(SOURCE, 'routes'))
    .filter((name) => name.endsWith('.js') && !name.endsWith('.test.js'))
    .map((name) => path.join(SOURCE, 'routes', name));
  const files = [...routes, path.join(SOURCE, 'config', 'lineRuntime.js')];
  const result = spawnSync(process.execPath, ['-e', PROBE, JSON.stringify(files)], {
    cwd: path.resolve(SOURCE, '..'),
    env: { ...process.env, NODE_ENV: 'test', LINE_ASSISTANT_ENABLED: 'false' },
    encoding: 'utf8',
    timeout: 60000
  });
  expect(result.status).toBe(0);
  const line = result.stdout.split('\n').find((text) => text.startsWith('PROBE '));
  const { before, after, loaded } = JSON.parse(line.slice('PROBE '.length));
  expect(after).toEqual(before);
  expect(loaded).toEqual([]);
});

test('building the client loads the SDKs inside the factory', () => {
  jest.isolateModules(() => {
    const { createOpenAiAssistantClient } = require('./openAiAssistantClient');
    const client = createOpenAiAssistantClient({ apiKey: 'sk-test-only', model: 'gpt-test' });
    expect(typeof client.run).toBe('function');
  });
});
