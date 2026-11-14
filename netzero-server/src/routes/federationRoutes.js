const express = require('express');
const { randomBytes } = require('node:crypto');
const { noStore, requireAuthJson, readClientProof } = require('../middleware/authTransport');
const { asyncHandler } = require('../middleware/errorHandler');
const { authenticateToken } = require('../middleware/auth');
const { fail } = require('../security/handoffProof');
const { hostedSubmitScript } = require('../views/hostedSubmit');
const schemas = require('../validators/handoffValidator');

const name = '__Secure-netzero-interaction';
function readCookie(req) {
  const values = (req.headers.cookie || '').split(';').map(value => value.trim()).filter(value => value.startsWith(name + '='));
  return values.length === 1 ? values[0].slice(name.length + 1) : undefined;
}
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const output = (res, data, status = 200) => res.status(status).json({ success: true, data });
function parse(req, schema, location) {
  const result = schema.validate(req[location]);
  if (result.error) throw fail('INVALID_REQUEST', 'Check the sign-in request');
  return result.value;
}
const isJson = req => req.method === 'POST' && Boolean(req.is('application/json'));

function showForm(res, path, result) {
  const { mode, identity } = result;
  const title = {
    login: 'Sign in to NetZero',
    register: 'Create a NetZero account',
    enroll: 'Set up your NetZero account',
    link: 'Link your existing NetZero account'
  }[mode];
  const action = escape(path + (identity ? 'sso/asem/' : 'local-handoff/') + mode);
  const nonce = randomBytes(16).toString('base64');
  const names = mode === 'register' || mode === 'enroll';
  const email = identity ? `<p>${escape(identity.email)}</p>` :
    '<label>Email <input type="email" name="email" autocomplete="username" required></label>';
  res.set('Content-Security-Policy', `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`);
  return res.type('html').send(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${title}</title><style nonce="${nonce}">main{max-width:28rem;margin:4rem auto;padding:1rem;font:1rem system-ui}label,input,button{display:block;margin:.5rem 0}input:not([type=hidden]):not([type=checkbox]){width:100%;box-sizing:border-box;font:inherit;padding:.45rem}button{font:inherit}h1{margin-top:0}</style>
    <main><h1>${title}</h1><p id="form-notice" role="alert" hidden></p>
    ${result.invalidCredentials ? '<p role="alert">Check your account details and try again.</p>' : ''}
    <form action="${action}" method="post">
    <input type="hidden" name="interactionId" value="${escape(result.interactionId)}">
    <input type="hidden" name="csrf" value="${escape(result.csrf)}">
    <input type="hidden" name="inputRevision" value="${escape(result.inputRevision)}">${email}
    ${names ? `<label>First name <input name="firstName" value="${escape(identity?.firstName)}" autocomplete="given-name" required></label>
      <label>Last name <input name="lastName" value="${escape(identity?.lastName)}" autocomplete="family-name" required></label>` : ''}
    <label>NetZero password
      <input name="password" type="password" autocomplete="${names ? 'new-password' : 'current-password'}" required></label>
    ${mode === 'link' ? '<label><input type="checkbox" name="confirm" value="yes" required>Link this ASEM sign-in to my NetZero account</label>' : ''}
    <button type="submit">Continue</button></form>
    ${identity ? `<form action="${escape(path + 'sso/asem/revise')}" method="post">
      <input type="hidden" name="interactionId" value="${escape(result.interactionId)}">
      <input type="hidden" name="csrf" value="${escape(result.csrf)}">
      <input type="hidden" name="inputRevision" value="${escape(result.inputRevision)}">
      <button type="submit">Start this step again</button></form>` : ''}
    </main><script nonce="${nonce}">${hostedSubmitScript}</script></html>`);
}

function createFederationRouter(getRuntime = () => require('../config/federation').getFederationRuntime()) {
  const router = express.Router();
  router.use(noStore);
  const feature = flag => (req, res, next) => {
    req.federation = getRuntime();
    if (!req.federation || flag && !req.federation.flags[flag]) return next(fail('NOT_FOUND', 'Sign-in route unavailable'));
    return next();
  };
  const browserInput = (...types) => (req, res, next) => {
    if (req.headers.origin !== req.federation.origin) return next(fail('CSRF_REJECTED'));
    if (!req.is(types)) return next(fail('INVALID_REQUEST'));
    return next();
  };
  const json = browserInput('application/json');
  const credentials = browserInput('application/json', 'application/x-www-form-urlencoded');
  function render(req, res, result, locationKey = 'callbackUrl') {
    if (result.cookie) res.cookie(name, result.cookie, { path: req.federation.cookiePath,
      httpOnly: true, secure: true, sameSite: 'lax', maxAge: result.cookieMaxAge });
    if (isJson(req)) {
      if (result.location) return output(res, { [locationKey]: result.location });
      if (result.pending) return output(res.set('Retry-After', '1'), { state: 'processing', operationId: result.operationId }, 202);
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
    if (result.location) return enhanced ? res.json({ location: result.location }) : res.redirect(303, result.location);
    if (result.pending) return output(res.set('Retry-After','1'), { state: 'processing', operationId: result.operationId }, 202);
    if (!result.interactionId) throw fail('ATTEMPT_SUPERSEDED');
    if (enhanced) return res.json({ location: req.federation.cookiePath + 'sso/interaction/' + result.interactionId });
    return showForm(res, req.federation.cookiePath, result);
  }
  router.post('/local-handoff/prepare', feature('localHandoff'), requireAuthJson, readClientProof, asyncHandler(async (req, res) => {
    const input = parse(req, schemas.prepare, 'body');
    if (input.mode === 'asem' && !req.federation.sso) throw fail('AUTH_NOT_READY');
    return output(res, await req.federation.handoff.prepareLocalHandoff({ ...input, clientProof: req.authClient }));
  }));
  router.get('/local-handoff/start', feature('localHandoff'), asyncHandler(async (req, res) =>
    render(req, res, await req.federation.handoff.start({ preparationId: parse(req, schemas.localStart, 'query').preparation, mode: 'local' }))));
  router.post('/local-handoff/start', feature('localHandoff'), json, asyncHandler(async (req, res) =>
    render(req, res, await req.federation.handoff.start({
      preparationId: parse(req, schemas.localStart, 'body').preparation, mode: 'local', glocalOnly: true
    }))));
  for (const mode of ['login','register']) {
    router.post('/local-handoff/' + mode, feature('localHandoff'), credentials, asyncHandler(async (req, res) => {
      const { interactionId, csrf, inputRevision, ...fields } = parse(req, schemas[mode], 'body');
      return render(req, res, await req.federation.handoff.authenticateLocalInteraction({
        interactionId, csrf, inputRevision, credentials: fields, mode, browserProof: readCookie(req),
        glocalOnly: isJson(req)
      }));
    }));
  }
  router.get('/sso/asem/start', feature('asemSso'), asyncHandler(async (req, res) => {
    const { preparation, ...binding } = parse(req, schemas.asemStart, 'query');
    if (preparation && !req.federation.flags.localHandoff) throw fail('NOT_FOUND');
    return render(req, res, await req.federation.sso.startAsemLogin({ preparationId: preparation, binding,
      browserProof: readCookie(req) }));
  }));
  router.post('/sso/asem/start', feature('asemSso'), json, asyncHandler(async (req, res) => {
    if (!req.federation.flags.localHandoff) throw fail('NOT_FOUND');
    const { preparation } = parse(req, schemas.localStart, 'body');
    return render(req, res, await req.federation.sso.startAsemLogin({
      preparationId: preparation, browserProof: readCookie(req), glocalOnly: true
    }), 'authorizeUrl');
  }));
  router.get('/sso/asem/callback', feature('asemSso'), asyncHandler(async (req, res) =>
    render(req, res, await req.federation.sso.completeAsemCallback({ ...parse(req, schemas.callback, 'query'), browserProof: readCookie(req) }))));
  router.post('/sso/asem/callback', feature('asemSso'), json, asyncHandler(async (req, res) =>
    render(req, res, await req.federation.sso.completeAsemCallback({
      ...parse(req, schemas.callback, 'body'), browserProof: readCookie(req), glocalOnly: true
    }))));
  for (const mode of ['enroll','link']) {
    router.post('/sso/asem/' + mode, feature('asemSso'), credentials, asyncHandler(async (req, res) => {
      const { interactionId, csrf, inputRevision, confirm, ...fields } = parse(req, schemas[mode], 'body');
      const input = { interactionId, csrf, inputRevision, credentials: fields, confirmed: confirm === 'yes',
        browserProof: readCookie(req), glocalOnly: isJson(req) };
      const result = await (mode === 'link' ? req.federation.sso.linkExistingAccount(input) : req.federation.sso.submitEnrollment(input));
      return render(req, res, result);
    }));
  }
  router.post('/sso/asem/revise', feature('asemSso'), credentials, asyncHandler(async (req, res) =>
    render(req, res, await req.federation.sso.reviseOnboarding({
      ...parse(req, schemas.revise, 'body'), browserProof: readCookie(req), glocalOnly: isJson(req)
    }))));
  router.post('/sso/asem/unlink', feature('asemSso'), requireAuthJson, authenticateToken, asyncHandler(async (req, res) => {
    await req.federation.sso.unlinkIdentity({ actor: req.user, ...parse(req, schemas.unlink, 'body') });
    return output(res, { unlinked: true });
  }));
  router.get('/sso/interaction/:interactionId', feature(), asyncHandler(async (req, res) => {
    const input = { interactionId: req.params.interactionId, browserProof: readCookie(req) };
    const local = await req.federation.handoff.readLocalInteraction(input);
    if (local && req.federation.flags.localHandoff) return render(req, res, local);
    if (req.federation.sso) return render(req, res, await req.federation.sso.readOnboarding(input));
    throw fail('INVALID_GRANT');
  }));
  router.get('/sso/attempts/:operationId', feature(), asyncHandler(async (req, res) => {
    const { state } = await (req.federation.sso || req.federation.handoff).readStatus({
      browserProof: readCookie(req), operationId: req.params.operationId
    });
    if (state === 'processing') res.set('Retry-After','1');
    return output(res, { state }, state === 'processing' ? 202 : 200);
  }));
  router.post('/sso/complete', feature(), requireAuthJson, readClientProof, asyncHandler(async (req, res) => {
    const input = parse(req, schemas.complete, 'body');
    if (input.purpose === 'netzero_asem_session' && !req.federation.sso) throw fail('NOT_FOUND');
    return output(res, await req.federation.handoff.completeHandoff({ ...input, publicOrigin: req.headers.origin, clientProof: req.authClient }));
  }));
  return router;
}
module.exports = { createFederationRouter };
