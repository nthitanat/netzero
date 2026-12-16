const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { inspectApp } = require('./checkApiConventions.cjs');

function fixture(t, replacements = {}) {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'netzero-style-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const files = {
    'server.js':
      "const itemRoutes = require('./src/routes/itemRoutes');\napp.use('/api/v1/items', itemRoutes);\n",
    'src/routes/itemRoutes.js':
      "const ItemController = require('../controllers/ItemController');\nrouter.get('/:id', ItemController.getItem);\n",
    'src/controllers/ItemController.js':
      "const { getItem } = require('../services/ItemService');\nmodule.exports = { getItem };\n",
    'src/services/ItemService.js':
      "const { findById } = require('../models/Item');\nmodule.exports = { getItem: findById };\n",
    'src/models/Item.js': 'module.exports = { findById: () => null };\n',
    'src/middleware/auth.js': 'module.exports = {};\n',
    ...replacements
  };
  for (const [relativePath, source] of Object.entries(files)) {
    const file = path.join(directory, relativePath);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, source);
  }
  return directory;
}

test('accepts a conforming resource and inventories its mounted route', async (t) => {
  const { violations, routes } = await inspectApp(fixture(t));
  assert.deepEqual(violations, []);
  assert.deepEqual(
    routes.map((route) => route.slice(0, 1)),
    [['GET /api/v1/items/:id']]
  );
});

const BAD_MODULES = [
  [
    'controller importing a model',
    'src/controllers/ItemController.js',
    "require('../models/Item');\n",
    'layer-dependency'
  ],
  [
    'service importing HTTP middleware',
    'src/services/ItemService.js',
    "require('../middleware/auth');\n",
    'layer-dependency'
  ],
  [
    'application class',
    'src/services/ItemService.js',
    'module.exports = class ItemService {};\n',
    'application-class'
  ],
  [
    'inconsistent resource stem',
    'src/routes/otherRoutes.js',
    "require('../controllers/ItemController');\n",
    'resource-stem'
  ],
  [
    'incorrect import capitalization',
    'src/controllers/ItemController.js',
    "require('../services/itemService');\n",
    'import-case'
  ],
  [
    'inconsistent formatter settings',
    'src/controllers/ItemController.js',
    'require("../services/ItemService")\n',
    'format'
  ]
];

for (const [name, file, contents, rule] of BAD_MODULES) {
  test(`flags ${name}`, async (t) => {
    const { violations } = await inspectApp(fixture(t, { [file]: contents }));
    assert.ok(violations.some((violation) => violation.file === file && violation.rule === rule));
  });
}
