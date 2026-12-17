const { createHash } = require('node:crypto');
const { readdirSync, readFileSync } = require('node:fs');
const path = require('node:path');
const { parse } = require('acorn');
const prettier = require('prettier');
const format = require('./prettier.json');

const APPS = ['netzero-server', 'netzero-chat-server'];
const REPO_ROOT = path.join(__dirname, '../..');
const ROUTE_METHODS = new Set(['all', 'delete', 'get', 'head', 'options', 'patch', 'post', 'put']);
const DEPENDENCIES = {
  routes: ['routes', 'config', 'middleware', 'validators', 'controllers'],
  controllers: ['config', 'controllers', 'errors', 'middleware', 'services', 'utils', 'views'],
  validators: ['config', 'errors', 'utils'],
  middleware: ['config', 'errors', 'middleware', 'security', 'utils'],
  services: ['adapters', 'config', 'errors', 'models', 'security', 'services', 'utils'],
  models: ['config', 'errors', 'models', 'utils'],
  adapters: ['adapters', 'config', 'errors', 'security', 'utils'],
  utils: ['utils']
};
const RESOURCE_NAMES = {
  routes: /^([a-z][A-Za-z0-9]*)Routes$/,
  validators: /^([a-z][A-Za-z0-9]*)Validator$/,
  controllers: /^([A-Z][A-Za-z0-9]*)Controller$/,
  services: /^([A-Z][A-Za-z0-9]*)Service$/,
  models: /^([A-Z][A-Za-z0-9]*)$/
};
const PASCAL_CASE = /^[A-Z][A-Za-z0-9]*$/;
const CAMEL_CASE = /^[a-z][A-Za-z0-9]*$/;
const APPROVED_BOUNDARY_EDGES = new Map([
  ['src/middleware/productUploadAdmission.js', 'src/services/ProductService.js']
]);

function collectFiles(root) {
  return readdirSync(path.join(root, 'src'), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(js|json)$/.test(entry.name))
    .map((entry) =>
      path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join('/')
    )
    .sort();
}

function walk(node, visit) {
  if (!node || typeof node.type !== 'string') return;
  visit(node);
  for (const child of Object.values(node)) {
    if (Array.isArray(child)) child.forEach((value) => walk(value, visit));
    else walk(child, visit);
  }
}

function layerOf(filename) {
  return filename.split('/')[0] === 'src' ? filename.split('/')[1] : null;
}

function resourceStem(filename, layer) {
  return RESOURCE_NAMES[layer]?.exec(path.basename(filename, '.js'))?.[1]?.toLowerCase();
}

function requireSpecifier(node) {
  if (node?.callee?.name === 'require') return node.arguments[0]?.value;
}

function isRelative(specifier) {
  return typeof specifier === 'string' && /^\.\.?\//.test(specifier);
}

function resolveModule(file, specifier, modulePaths) {
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier));
  const candidates = [base, base + '.js', base + '.json', base + '/index.js'];
  return candidates.map((candidate) => modulePaths.get(candidate.toLowerCase())).find(Boolean);
}

function moduleImports(ast, file, modulePaths) {
  const imports = new Map();
  walk(ast, (node) => {
    if (node.type !== 'VariableDeclarator') return;
    const specifier = requireSpecifier(node.init);
    if (!isRelative(specifier)) return;
    const target = resolveModule(file, specifier, modulePaths);
    if (node.id.type === 'Identifier') imports.set(node.id.name, target);
    if (node.id.type === 'ObjectPattern') {
      for (const property of node.id.properties) imports.set(property.value?.name, target);
    }
  });
  return imports;
}

function routePath(node) {
  if (typeof node?.value === 'string') return node.value;
  if (
    node?.type === 'TemplateLiteral' &&
    node.expressions.map((expression) => expression.name).join('/') === 'apiPrefix/apiVersion'
  ) {
    return '/api/v1' + node.quasis.at(-1).value.cooked;
  }
  return undefined;
}

function mountedRouter(node, imports, file, modulePaths) {
  if (node?.type === 'Identifier') return imports.get(node.name);
  if (node?.type === 'CallExpression' && node.callee.type === 'Identifier') {
    return imports.get(node.callee.name);
  }
  if (node?.type === 'CallExpression' && node.callee.type === 'MemberExpression') {
    const specifier = requireSpecifier(node.callee.object);
    if (isRelative(specifier)) return resolveModule(file, specifier, modulePaths);
  }
  return undefined;
}

function inspectRoutes(modules, modulePaths, violations) {
  const routes = [];
  const bootstrap = [];
  function visitRouter(file, mount, parentMiddleware, ancestry = []) {
    if (ancestry.includes(file)) throw new Error('Router mount cycle: ' + file);
    const { ast, source } = modules.get(file);
    const imports = moduleImports(ast, file, modulePaths);
    const definitions = new Map();
    const middleware = [...parentMiddleware];
    const parts = (node) => {
      if (
        node.type === 'SpreadElement' &&
        definitions.get(node.argument.name)?.type === 'ArrayExpression'
      ) {
        return definitions.get(node.argument.name).elements.flatMap(parts);
      }
      if (['ArrowFunctionExpression', 'FunctionExpression'].includes(node.type)) {
        return [node.id?.name || '<inline handler>'];
      }
      return [
        source
          .slice(node.start, node.end)
          .trim()
          .replace(/\s+/g, ' ')
          .replace(/\{\s+/g, '{ ')
          .replace(/\s+\}/g, ' }')
      ];
    };
    walk(ast, (node) => {
      if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier')
        definitions.set(node.id.name, node.init);
      const callee = node.callee;
      if (
        node.type !== 'CallExpression' ||
        callee.type !== 'MemberExpression' ||
        callee.object.name !== (file === 'server.js' ? 'app' : 'router')
      )
        return;
      const method = callee.property.name;
      const localPath = routePath(node.arguments[0]);
      if (file === 'server.js' && method === 'set' && localPath === 'trust proxy') {
        bootstrap.push('set ' + node.arguments.flatMap(parts).join(' '));
      }
      if (method === 'use') {
        const handler = node.arguments[localPath === undefined ? 0 : 1];
        const target = mountedRouter(handler, imports, file, modulePaths);
        if (layerOf(target || '') === 'routes') {
          if (localPath === undefined && node.arguments.length !== 1) {
            violations.push({
              file,
              rule: 'route-inventory',
              detail: 'Router mount must use a static path'
            });
          } else {
            visitRouter(target, mount + (localPath || '').replace(/\/$/, ''), middleware, [
              ...ancestry,
              file
            ]);
          }
        } else if (file === 'server.js') {
          bootstrap.push('use ' + node.arguments.flatMap(parts).join(' -> '));
        } else if (localPath === undefined) {
          middleware.push(...node.arguments.flatMap(parts));
        }
        return;
      }
      if (method === 'route' || callee.computed) {
        violations.push({
          file,
          rule: 'route-inventory',
          detail: 'Use an explicit router method and static path'
        });
        return;
      }
      if (
        !ROUTE_METHODS.has(method) ||
        (file === 'server.js' && method === 'get' && node.arguments.length === 1)
      )
        return;
      if (localPath === undefined) {
        violations.push({
          file,
          rule: 'route-inventory',
          detail: 'Route registration requires an explicit static path'
        });
        return;
      }
      for (const handler of node.arguments.slice(1)) {
        const inline =
          ['FunctionExpression', 'ArrowFunctionExpression'].includes(handler.type) ||
          (handler.callee?.name === 'asyncHandler' &&
            ['FunctionExpression', 'ArrowFunctionExpression'].includes(handler.arguments[0]?.type));
        if (inline)
          violations.push({ file, rule: 'inline-route-handler', detail: method + ' ' + localPath });
      }
      const fullPath = mount + (localPath === '/' ? '' : localPath);
      routes.push([
        method.toUpperCase() + ' ' + (fullPath || '/'),
        file,
        [...middleware, ...node.arguments.slice(1).flatMap(parts)].join(' -> ')
      ]);
    });
  }
  visitRouter('server.js', '', []);
  return { routes, bootstrap };
}

async function inspectApp(root) {
  const files = ['server.js', ...collectFiles(root)];
  const modulePaths = new Map([...files, 'package.json'].map((file) => [file.toLowerCase(), file]));
  const modules = new Map();
  const violations = [];

  for (const file of files.filter((name) => name.endsWith('.js') && !name.endsWith('.test.js'))) {
    const source = readFileSync(path.join(root, file), 'utf8');
    const add = (rule, detail) => violations.push({ file, rule, detail });
    let ast;
    try {
      ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
    } catch (error) {
      add('syntax', error.message);
      continue;
    }
    modules.set(file, { ast, source });
    if (!(await prettier.check(source, { ...format, parser: 'babel' }))) {
      add('format', createHash('sha256').update(source).digest('hex'));
    }

    const layer = layerOf(file);
    const stem = resourceStem(file, layer);
    const basename = path.basename(file, '.js');
    const usesPascalCase =
      ['controllers', 'models', 'services'].includes(layer) && !basename.endsWith('Serializer');
    if (layer && !(usesPascalCase ? PASCAL_CASE : CAMEL_CASE).test(basename)) {
      add('file-case', basename);
    }
    if (
      ['controllers', 'validators', 'routes'].includes(layer) &&
      !stem &&
      !basename.endsWith('Serializer')
    ) {
      add('resource-filename', basename);
    }

    walk(ast, (node) => {
      if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') {
        add('application-class', node.id?.name || '<anonymous>');
      }
      if (/^(Import|Export)/.test(node.type) && node.type !== 'ImportExpression')
        add('commonjs', node.type);
      const specifier = requireSpecifier(node) ?? node.source?.value;
      if (!isRelative(specifier)) return;
      const target = resolveModule(file, specifier, modulePaths);
      if (!target) {
        add('unresolved-import', specifier);
        return;
      }
      const requested = path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier));
      if (
        ![target, target.replace(/\.(js|json)$/, ''), target.replace(/\/index\.js$/, '')].includes(
          requested
        )
      ) {
        add('import-case', specifier + ' resolves to ' + target);
      }
      const targetLayer = layerOf(target);
      const allowed = DEPENDENCIES[layer];
      if (
        targetLayer &&
        allowed &&
        !allowed.includes(targetLayer) &&
        APPROVED_BOUNDARY_EDGES.get(file) !== target
      ) {
        add('layer-dependency', target);
      }
      const targetStem = resourceStem(target, targetLayer);
      if (
        stem &&
        targetStem &&
        ((layer === 'routes' && ['controllers', 'validators'].includes(targetLayer)) ||
          (layer === 'controllers' && targetLayer === 'services')) &&
        stem !== targetStem
      ) {
        add('resource-stem', target);
      }
    });
  }
  const inventory = modules.has('server.js')
    ? inspectRoutes(modules, modulePaths, violations)
    : { routes: [], bootstrap: [] };
  return { violations, ...inventory };
}

async function main() {
  const apps = await Promise.all(APPS.map((app) => inspectApp(path.join(REPO_ROOT, app))));
  const violations = apps.flatMap(({ violations }, index) =>
    violations.map((violation) => ({
      ...violation,
      file: APPS[index] + '/' + violation.file
    }))
  );
  const inventory =
    APPS.flatMap((app, index) => [
      app,
      ...apps[index].bootstrap.map((step) => '  BOOTSTRAP | ' + step),
      ...apps[index].routes.map((route) => '  ' + route.join(' | '))
    ]).join('\n') + '\n';
  if (process.argv[2] === '--report') return console.log(JSON.stringify(violations, null, 2));
  if (process.argv[2] === '--routes') return process.stdout.write(inventory);

  if (process.argv[2]) throw new Error('Unknown convention check argument');
  const baseline = require('./legacyDeviations.json');
  const baselineKeys = new Set(
    baseline.map(({ file, rule, detail }) => JSON.stringify({ file, rule, detail }))
  );
  const currentKeys = new Set(violations.map((violation) => JSON.stringify(violation)));
  for (const key of currentKeys) {
    if (!baselineKeys.has(key)) {
      console.error('New convention violation: ' + key);
      process.exitCode = 1;
    }
  }
  for (const key of baselineKeys) {
    if (!currentKeys.has(key)) {
      console.error('Prune resolved convention exception: ' + key);
      process.exitCode = 1;
    }
  }
  const expected = readFileSync(path.join(__dirname, 'routeInventory.txt'), 'utf8');
  if (expected !== inventory) {
    console.error(
      'Route inventory drifted. Review node tests/architecture/checkApiConventions.cjs --routes'
    );
    process.exitCode = 1;
  }
  if (!process.exitCode)
    console.log(
      'API conventions and inventory passed (' +
        apps.flatMap((app) => app.routes).length +
        ' declarations)'
    );
}

if (require.main === module)
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });

module.exports = { inspectApp };
