const { authenticationError: fail } = require('../errors/applicationError');
const { showForm } = require('../views/federationForm');

const INTERACTION_COOKIE = '__Secure-netzero-interaction';
function readCookie(req) {
  const values = (req.headers.cookie || '')
    .split(';')
    .map((value) => value.trim())
    .filter((value) => value.startsWith(INTERACTION_COOKIE + '='));
  return values.length === 1 ? values[0].slice(INTERACTION_COOKIE.length + 1) : undefined;
}

const output = (res, data, status = 200) => res.status(status).json({ success: true, data });
const isJson = (req) => req.method === 'POST' && Boolean(req.is('application/json'));

function render(req, res, result, locationKey = 'callbackUrl') {
  if (result.cookie)
    res.cookie(INTERACTION_COOKIE, result.cookie, {
      path: req.federation.cookiePath,
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      maxAge: result.cookieMaxAge
    });
  if (isJson(req)) {
    if (result.location) return output(res, { [locationKey]: result.location });
    if (result.pending)
      return output(
        res.set('Retry-After', '1'),
        { state: 'processing', operationId: result.operationId },
        202
      );
    if (!result.interactionId) throw fail('ATTEMPT_SUPERSEDED');
    const { interactionId, inputRevision, csrf, mode, identity } = result;
    const data = { interactionId, inputRevision, csrf };
    if (identity) {
      const { email, firstName, lastName } = identity;
      Object.assign(data, { mode, identity: { email, firstName, lastName } });
    }
    if (result.invalidCredentials) {
      return res.status(401).json({ success: false, error: { code: 'INVALID_CREDENTIALS' }, data });
    }
    return output(res, data);
  }
  const enhanced = req.method === 'POST' && req.headers.accept === 'application/json';
  if (result.location)
    return enhanced ? res.json({ location: result.location }) : res.redirect(303, result.location);
  if (result.pending)
    return output(
      res.set('Retry-After', '1'),
      { state: 'processing', operationId: result.operationId },
      202
    );
  if (!result.interactionId) throw fail('ATTEMPT_SUPERSEDED');
  if (enhanced)
    return res.json({
      location: req.federation.cookiePath + 'sso/interaction/' + result.interactionId
    });
  return showForm(res, req.federation.cookiePath, result);
}

async function prepareLocalHandoff(req, res) {
  const input = req.validated.federation;
  if (input.mode === 'asem' && !req.federation.sso) throw fail('AUTH_NOT_READY');
  const result = await req.federation.handoff.prepareLocalHandoff({
    ...input,
    clientProof: req.authClient
  });
  return output(res, result);
}

async function startLocalHandoff(req, res) {
  const result = await req.federation.handoff.start({
    preparationId: req.validated.federation.preparation,
    mode: 'local',
    ...(req.method === 'POST' && { glocalOnly: true })
  });
  return render(req, res, result);
}

async function authenticateLocalInteraction(req, res, mode) {
  const { interactionId, csrf, inputRevision, ...credentials } = req.validated.federation;
  const result = await req.federation.handoff.authenticateLocalInteraction({
    interactionId,
    csrf,
    inputRevision,
    credentials,
    mode,
    browserProof: readCookie(req),
    glocalOnly: isJson(req)
  });
  return render(req, res, result);
}

async function loginLocalHandoff(req, res) {
  return authenticateLocalInteraction(req, res, 'login');
}

async function registerLocalHandoff(req, res) {
  return authenticateLocalInteraction(req, res, 'register');
}

async function startAsemLogin(req, res) {
  const { preparation, ...binding } = req.validated.federation;
  if (preparation && !req.federation.flags.localHandoff) throw fail('NOT_FOUND');
  const result = await req.federation.sso.startAsemLogin({
    preparationId: preparation,
    binding,
    browserProof: readCookie(req)
  });
  return render(req, res, result);
}

async function startGlocalAsemLogin(req, res) {
  const { preparation } = req.validated.federation;
  const result = await req.federation.sso.startAsemLogin({
    preparationId: preparation,
    browserProof: readCookie(req),
    glocalOnly: true
  });
  return render(req, res, result, 'authorizeUrl');
}

async function completeAsemCallback(req, res) {
  const result = await req.federation.sso.completeAsemCallback({
    ...req.validated.federation,
    browserProof: readCookie(req),
    ...(req.method === 'POST' && { glocalOnly: true })
  });
  return render(req, res, result);
}

function onboardingInput(req) {
  const { interactionId, csrf, inputRevision, confirm, ...credentials } = req.validated.federation;
  return {
    interactionId,
    csrf,
    inputRevision,
    credentials,
    confirmed: confirm === 'yes',
    browserProof: readCookie(req),
    glocalOnly: isJson(req)
  };
}

async function submitEnrollment(req, res) {
  return render(req, res, await req.federation.sso.submitEnrollment(onboardingInput(req)));
}

async function linkExistingAccount(req, res) {
  return render(req, res, await req.federation.sso.linkExistingAccount(onboardingInput(req)));
}

async function reviseOnboarding(req, res) {
  const result = await req.federation.sso.reviseOnboarding({
    ...req.validated.federation,
    browserProof: readCookie(req),
    glocalOnly: isJson(req)
  });
  return render(req, res, result);
}

async function unlinkIdentity(req, res) {
  await req.federation.sso.unlinkIdentity({ actor: req.user, ...req.validated.federation });
  return output(res, { unlinked: true });
}

async function readInteraction(req, res) {
  const input = { interactionId: req.params.interactionId, browserProof: readCookie(req) };
  const local = await req.federation.handoff.readLocalInteraction(input);
  if (local && req.federation.flags.localHandoff) return render(req, res, local);
  if (req.federation.sso) return render(req, res, await req.federation.sso.readOnboarding(input));
  throw fail('INVALID_GRANT');
}

async function readStatus(req, res) {
  const { state } = await (req.federation.sso || req.federation.handoff).readStatus({
    browserProof: readCookie(req),
    operationId: req.params.operationId
  });
  if (state === 'processing') res.set('Retry-After', '1');
  return output(res, { state }, state === 'processing' ? 202 : 200);
}

async function completeHandoff(req, res) {
  const input = req.validated.federation;
  if (input.purpose === 'netzero_asem_session' && !req.federation.sso) throw fail('NOT_FOUND');
  const result = await req.federation.handoff.completeHandoff({
    ...input,
    publicOrigin: req.headers.origin,
    clientProof: req.authClient
  });
  return output(res, result);
}

module.exports = {
  prepareLocalHandoff,
  startLocalHandoff,
  loginLocalHandoff,
  registerLocalHandoff,
  startAsemLogin,
  startGlocalAsemLogin,
  completeAsemCallback,
  submitEnrollment,
  linkExistingAccount,
  reviseOnboarding,
  unlinkIdentity,
  readInteraction,
  readStatus,
  completeHandoff
};
