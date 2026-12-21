const bcrypt = require('bcryptjs');
const { createHash } = require('node:crypto');

jest.mock('../models/User', () => ({
  findByEmail: jest.fn(), emailExists: jest.fn(), lockAuthState: jest.fn(), insert: jest.fn(), updateLastLogin: jest.fn()
}));
jest.mock('../models/IdentityLink', () => ({
  bySubject: jest.fn(), forUser: jest.fn(), insert: jest.fn(), remove: jest.fn()
}));
jest.mock('../models/HandoffGrant', () => ({ readAttempt: jest.fn() }));
jest.mock('./LocalHandoffService', () => ({ attemptBinding: jest.fn(() => ({})) }));

const User = require('../models/User');
const IdentityLink = require('../models/IdentityLink');
const { readAttempt } = require('../models/HandoffGrant');
const { createAsemLoginService } = require('./AsemLoginService');

const ref = char => char.repeat(43);
const cookie = ref('c');
const csrf = createHash('sha256').update('csrf').digest('hex');
const identity = { issuer: 'https://asem.example.test', subject: 'sub-1', email: 'person@example.test' };
const later = Date.now() + 600000;

async function fixture({ lineOnly }) {
  const passwordHash = await bcrypt.hash('correct-password', 4);
  const account = { userId: 11, isActive: true, credentialGeneration: 0, passwordHash };
  const attempt = { id: ref('a'), status: 'started', cookie_hash: createHash('sha256').update(cookie).digest('hex'),
    expires_at: later };
  const entry = { id: ref('a'), status: 'onboarding', expires_at: later, input_revision: 1, operation_id: ref('o'),
    state_hash: 'state', profile: JSON.stringify(identity) };
  const tx = { execute: jest.fn().mockResolvedValue([[entry]]) };
  const database = { execute: jest.fn().mockResolvedValue([[entry]]) };
  const handoff = { glocal: () => true, createGrant: jest.fn(), recoverGrant: jest.fn(), operations: {
    digest: jest.fn(() => csrf), claimStage: jest.fn().mockResolvedValue({ acquired: true, state: 'processing' }),
    completeStage: jest.fn() } };
  const links = { isLineOnlyUser: jest.fn().mockResolvedValue(lineOnly) };
  const compare = jest.fn(bcrypt.compare);
  readAttempt.mockResolvedValue(attempt);
  User.findByEmail.mockResolvedValue(account);
  User.emailExists.mockResolvedValue(true);
  User.lockAuthState.mockImplementation(async ({ userId }) => account.userId === userId ? account : null);
  IdentityLink.bySubject.mockResolvedValue(null);
  IdentityLink.forUser.mockResolvedValue(null);
  const service = createAsemLoginService({ database, withTransaction: operation => operation(tx), handoff, links,
    passwordHasher: { compare, hash: jest.fn() }, clock: Date.now });
  return { service, handoff, links, compare };
}
const link = service => service.linkExistingAccount({ interactionId: ref('a'), browserProof: cookie, csrf,
  inputRevision: 1, credentials: { password: 'correct-password' }, confirmed: true });

beforeEach(() => jest.clearAllMocks());

test('ASEM linking ignores a line-only account with the same email', async () => {
  const { service, handoff, links } = await fixture({ lineOnly: true });
  const result = await link(service);
  expect(links.isLineOnlyUser).toHaveBeenCalledWith(11, { tx: expect.anything() });
  expect(result).toMatchObject({ mode: 'link', invalidCredentials: true });
  expect(IdentityLink.insert).not.toHaveBeenCalled();
  expect(handoff.createGrant).not.toHaveBeenCalled();
});

test('ASEM linking still links an ordinary account with the same email', async () => {
  const { service, handoff } = await fixture({ lineOnly: false });
  handoff.createGrant.mockResolvedValue({ location: 'https://x.test/', grantId: ref('g') });
  await link(service);
  expect(IdentityLink.insert).toHaveBeenCalledTimes(1);
  expect(handoff.createGrant).toHaveBeenCalledTimes(1);
});
