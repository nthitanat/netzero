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
    read: ['searchProducts', 'getProduct', 'readOwnReservations']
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

function walk(node, visit) {
  if (!node || typeof node.type !== 'string') return;
  visit(node);
  for (const [key, value] of Object.entries(node)) {
    if (['loc', 'start', 'end', 'extra', 'leadingComments', 'trailingComments'].includes(key)) {
      continue;
    }
    if (Array.isArray(value)) value.forEach((child) => walk(child, visit));
    else if (value && typeof value === 'object') walk(value, visit);
  }
}

const inspect = (file) => inspectSource(fs.readFileSync(file, 'utf8'));

function inspectSource(source) {
  const ast = parse(source, { sourceType: 'script' });
  const requires = [];
  const calls = [];
  const problems = [];
  walk(ast.program, (node) => {
    if (node.type === 'ImportExpression' || node.type === 'ImportDeclaration') {
      problems.push('import syntax');
    }
    if (node.type !== 'CallExpression') return;
    const { callee } = node;
    if (callee.type === 'Identifier' && callee.name === 'require') {
      const [first] = node.arguments;
      if (node.arguments.length !== 1 || first.type !== 'StringLiteral') {
        problems.push('dynamic require');
      } else {
        requires.push(first.value);
      }
      return;
    }
    if (callee.type === 'Identifier' && ['eval', 'Function'].includes(callee.name)) {
      problems.push(callee.name);
    }
    if (callee.type === 'MemberExpression' || callee.type === 'OptionalMemberExpression') {
      if (callee.computed) {
        problems.push('computed call');
        return;
      }
      const object =
        callee.object.type === 'Identifier'
          ? callee.object.name
          : callee.object.type === 'MemberExpression' && !callee.object.computed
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
      const found = inspect(file);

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
    const { calls } = inspect(files.read);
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
    expect(probe.problems).toEqual(['computed call', 'dynamic require']);
  });
});
