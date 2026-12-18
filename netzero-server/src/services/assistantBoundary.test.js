// The module wall of design 6.3, checked by name: the assistant can only read, and only through
// an allow-listed set of functions. Any new import or call fails here until it is reviewed.
const fs = require('node:fs');
const path = require('node:path');
const { parse } = require('@babel/parser');

const files = {
  service: path.join(__dirname, 'AssistantService.js'),
  read: path.join(__dirname, 'AssistantReadService.js')
};

const REQUIRES = {
  service: [
    'joi',
    './AssistantReadService',
    '../adapters/openAiAssistantClient',
    '../utils/lineText',
    '../utils/lineFlexMessages'
  ],
  read: [
    '../config/env',
    '../utils/lineText',
    './ProductService',
    './ReservationService',
    './UserService'
  ]
};
const FORBIDDEN_REQUIRES = [/SessionService/, /config\/database/, /withTransaction/, /models\//];

// Calls allowed on each injected dependency, by its local name.
const DEPENDENCY_CALLS = {
  service: {
    client: ['run'],
    read: ['searchProducts', 'getProduct', 'readOwnReservations'],
    // Only the default value of a turn's `read`; never called directly.
    sharedRead: []
  },
  read: {
    products: ['searchProducts', 'getProductById', 'listProducts'],
    reservations: ['getMyReservations'],
    accounts: ['resolveLinkedUser'],
    users: ['getCurrentUser']
  }
};
// Pure built-ins and helpers the files may call on anything else.
const PURE_CALLS = new Set([
  // Joi schema building and checking
  'object',
  'string',
  'number',
  'integer',
  'min',
  'max',
  'positive',
  'trim',
  'required',
  'unknown',
  'strict',
  'validate',
  'options',
  // Arrays, strings, objects, numbers, dates, signals
  'map',
  'filter',
  'slice',
  'find',
  'some',
  'every',
  'includes',
  'push',
  'join',
  'from',
  'freeze',
  'keys',
  'entries',
  'fromEntries',
  'assign',
  'isArray',
  'isSafeInteger',
  'isFinite',
  'toISOString',
  'getTime',
  'stringify',
  'test',
  'replace',
  'trimEnd',
  'toLowerCase',
  'throwIfAborted',
  'has',
  'get',
  'set',
  'add'
]);

// Restricted modules: requiring one gives the same allow-list as the dependency it stands for.
const MODULE_DEPENDENCY = {
  service: {},
  read: {
    './ProductService': 'products',
    './ReservationService': 'reservations',
    './UserService': 'users'
  }
};
const SKIPPED_KEYS = new Set([
  'loc',
  'start',
  'end',
  'extra',
  'leadingComments',
  'trailingComments'
]);
const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
const isMember = (node) =>
  node?.type === 'MemberExpression' || node?.type === 'OptionalMemberExpression';

// Visits every node with its ancestors (nearest last).
function walk(node, visit, ancestors = []) {
  if (!node || typeof node.type !== 'string') return;
  visit(node, ancestors);
  const next = [...ancestors, node];
  for (const [key, value] of Object.entries(node)) {
    if (SKIPPED_KEYS.has(key)) continue;
    if (Array.isArray(value)) value.forEach((child) => walk(child, visit, next));
    else if (value && typeof value === 'object') walk(value, visit, next);
  }
}

const isRequire = (node) =>
  node?.type === 'CallExpression' &&
  node.callee.type === 'Identifier' &&
  node.callee.name === 'require';

// True when `node` is a binding inside a function's parameter list (the factory's signature).
function inParameters(node, ancestors) {
  const chain = [...ancestors, node];
  for (let index = chain.length - 2; index >= 0; index -= 1) {
    if (FUNCTIONS.has(chain[index].type)) return chain[index].params.includes(chain[index + 1]);
  }
  return false;
}

const inspect = (file, kind) => inspectSource(fs.readFileSync(file, 'utf8'), kind);

// Lists requires, member calls and problems. A dependency (an injected service, or a restricted
// module's require result) may only be used as `dependency.allowedName`, called or not: any
// other member, a computed member, destructuring, re-binding, spreading or passing it on is a
// problem, so a write function can never be reached under another name.
function inspectSource(source, kind = 'read') {
  const ast = parse(source, { sourceType: 'script' });
  const modules = MODULE_DEPENDENCY[kind];
  const allowed = new Map(Object.entries(DEPENDENCY_CALLS[kind]));
  const requires = [];
  const calls = [];
  const problems = [];
  const allowedFor = (specifier) => DEPENDENCY_CALLS[kind][modules[specifier]];

  // `const S = require('./UserService')` makes S a dependency with that module's allow-list.
  walk(ast.program, (node) => {
    if (node.type !== 'VariableDeclarator' || node.id.type !== 'Identifier') return;
    const specifier = isRequire(node.init) ? node.init.arguments[0]?.value : undefined;
    if (Object.hasOwn(modules, specifier)) allowed.set(node.id.name, allowedFor(specifier));
  });

  function checkMember(member, names, label) {
    if (member.computed) problems.push(`computed member of ${label}`);
    else if (!names.includes(member.property.name)) {
      problems.push(`${label}.${member.property.name}`);
    }
  }

  function checkRestrictedRequire(node, parent, specifier) {
    const names = allowedFor(specifier);
    if (parent.type === 'AssignmentPattern' && parent.right === node) {
      if (parent.left.type !== 'Identifier' || parent.left.name !== modules[specifier]) {
        problems.push(`${specifier} bound to another name`);
      }
    } else if (parent.type === 'VariableDeclarator' && parent.init === node) {
      if (parent.id.type === 'ObjectPattern') {
        for (const property of parent.id.properties) {
          if (property.type !== 'ObjectProperty' || property.computed) {
            problems.push(`destructured ${specifier}`);
          } else if (!names.includes(property.key.name)) {
            problems.push(`destructured ${specifier}.${property.key.name}`);
          }
        }
      } else if (parent.id.type !== 'Identifier') {
        problems.push(`destructured ${specifier}`);
      }
    } else if (isMember(parent) && parent.object === node) {
      checkMember(parent, names, specifier);
    } else {
      problems.push(`${specifier} escapes`);
    }
  }

  function checkDependencyUse(node, ancestors) {
    const parent = ancestors.at(-1);
    if (isMember(parent) && parent.property === node && !parent.computed) return;
    if (parent.type === 'ObjectProperty' && parent.key === node && !parent.computed) return;
    if (isMember(parent) && parent.object === node) {
      return checkMember(parent, allowed.get(node.name), node.name);
    }
    if (parent.type === 'VariableDeclarator' && parent.id === node) return;
    if (inParameters(node, ancestors)) return;
    problems.push(`${node.name} escapes`);
  }

  walk(ast.program, (node, ancestors) => {
    const parent = ancestors.at(-1);
    if (node.type === 'ImportExpression' || node.type === 'ImportDeclaration') {
      problems.push('import syntax');
    }
    if (node.type === 'Identifier' && allowed.has(node.name)) checkDependencyUse(node, ancestors);
    if (node.type !== 'CallExpression') return;
    const { callee } = node;
    if (isRequire(node)) {
      const [first] = node.arguments;
      if (node.arguments.length !== 1 || first.type !== 'StringLiteral') {
        problems.push('dynamic require');
      } else {
        requires.push(first.value);
        if (Object.hasOwn(modules, first.value)) checkRestrictedRequire(node, parent, first.value);
      }
      return;
    }
    if (callee.type === 'Identifier' && ['eval', 'Function'].includes(callee.name)) {
      problems.push(callee.name);
    }
    if (isMember(callee)) {
      if (callee.computed) {
        problems.push('computed call');
        return;
      }
      const object =
        callee.object.type === 'Identifier'
          ? callee.object.name
          : isMember(callee.object) && !callee.object.computed
            ? callee.object.property.name
            : null;
      calls.push({ object, name: callee.property.name });
    }
  });
  return { requires, calls, problems };
}

describe('assistant module boundary (design 6.3)', () => {
  for (const [kind, file] of Object.entries(files)) {
    describe(path.basename(file), () => {
      const found = inspect(file, kind);

      test('uses only plain, literal requires', () => {
        expect(found.problems).toEqual([]);
      });

      test('requires only allow-listed modules', () => {
        expect(found.requires.filter((name) => !REQUIRES[kind].includes(name))).toEqual([]);
        for (const name of found.requires) {
          for (const pattern of FORBIDDEN_REQUIRES) expect(name).not.toMatch(pattern);
        }
      });

      test('calls only allow-listed functions', () => {
        const dependencies = DEPENDENCY_CALLS[kind];
        const refused = found.calls.filter(({ object, name }) =>
          Object.hasOwn(dependencies, object)
            ? !dependencies[object].includes(name)
            : !PURE_CALLS.has(name)
        );
        expect(refused).toEqual([]);
      });
    });
  }

  test('the read service calls its dependencies only through the allow-list', () => {
    const { calls } = inspect(files.read, 'read');
    const used = calls.filter(({ object }) => Object.hasOwn(DEPENDENCY_CALLS.read, object));
    expect(new Set(used.map(({ object, name }) => object + '.' + name))).toEqual(
      new Set([
        'products.searchProducts',
        'products.getProductById',
        'products.listProducts',
        'reservations.getMyReservations',
        'accounts.resolveLinkedUser',
        'users.getCurrentUser'
      ])
    );
  });

  test('the checker itself catches a forbidden call and import', () => {
    const probe = inspectSource(
      "const S = require('./SessionService');\nproducts.deleteProduct(1);\nx[y]();\nrequire(n);\n"
    );
    expect(probe.requires).toEqual(['./SessionService']);
    expect(probe.calls).toContainEqual({ object: 'products', name: 'deleteProduct' });
    expect(probe.problems).toEqual(['products.deleteProduct', 'computed call', 'dynamic require']);
  });

  // Each way to reach a write function under another name must be refused.
  test.each([
    [
      "const { updateUser } = require('./UserService');\nupdateUser(1);",
      'destructured ./UserService.updateUser'
    ],
    [
      "const { getCurrentUser: g, ...rest } = require('./UserService');",
      'destructured ./UserService'
    ],
    ["const U = require('./UserService');\nU.updateUser(1);", 'U.updateUser'],
    ["const U = require('./UserService');\nconst f = U['updateUser'];", 'computed member of U'],
    ["require('./UserService').updateUser(1);", './UserService.updateUser'],
    ["const all = [require('./ProductService')];", './ProductService escapes'],
    [
      "function make({ products = require('./UserService') }) {}",
      './UserService bound to another name'
    ],
    ['const f = products.deleteProduct;\nf(1);', 'products.deleteProduct'],
    ["const f = products['deleteProduct'];\nf(1);", 'computed member of products'],
    ['const { deleteProduct } = products;', 'products escapes'],
    ['const p = products;\np.deleteProduct(1);', 'products escapes'],
    ['const copy = { ...products };', 'products escapes'],
    ['const copy = Object.assign({}, users);', 'users escapes'],
    ['helper(reservations);', 'reservations escapes'],
    ['function f() { return accounts; }', 'accounts escapes']
  ])('the checker refuses %j', (source, problem) => {
    expect(inspectSource(source, 'read').problems).toContain(problem);
  });

  test('the checker accepts the allowed forms', () => {
    const probe = inspectSource(
      [
        "function make({ products = require('./ProductService'), accounts }) {",
        '  const search = () => products.searchProducts({});',
        '  return accounts.resolveLinkedUser;',
        '}',
        "const { getCurrentUser } = require('./UserService');"
      ].join('\n'),
      'read'
    );
    expect(probe.problems).toEqual([]);
  });
});
