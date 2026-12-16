const express = require('express');
const FederationController = require('../controllers/FederationController');
const { noStore, requireAuthJson, readClientProof } = require('../middleware/authTransport');
const {
  createFederationFeature,
  validateFederationInput,
  requireLocalHandoff,
  federationJson,
  federationCredentials
} = require('../middleware/federationRequest');
const { asyncHandler } = require('../middleware/errorHandler');
const { authenticateToken } = require('../middleware/auth');
const schemas = require('../validators/handoffValidator');

function createFederationRouter(
  getRuntime = () => require('../config/federation').getFederationRuntime()
) {
  const router = express.Router();
  const feature = createFederationFeature(getRuntime);
  router.use(noStore);

  router.post(
    '/local-handoff/prepare',
    feature('localHandoff'),
    requireAuthJson,
    readClientProof,
    validateFederationInput(schemas.prepare, 'body'),
    asyncHandler(FederationController.prepareLocalHandoff)
  );
  router.get(
    '/local-handoff/start',
    feature('localHandoff'),
    validateFederationInput(schemas.localStart, 'query'),
    asyncHandler(FederationController.startLocalHandoff)
  );
  router.post(
    '/local-handoff/start',
    feature('localHandoff'),
    federationJson,
    validateFederationInput(schemas.localStart, 'body'),
    asyncHandler(FederationController.startLocalHandoff)
  );
  router.post(
    '/local-handoff/login',
    feature('localHandoff'),
    federationCredentials,
    validateFederationInput(schemas.login, 'body'),
    asyncHandler(FederationController.loginLocalHandoff)
  );
  router.post(
    '/local-handoff/register',
    feature('localHandoff'),
    federationCredentials,
    validateFederationInput(schemas.register, 'body'),
    asyncHandler(FederationController.registerLocalHandoff)
  );
  router.get(
    '/sso/asem/start',
    feature('asemSso'),
    validateFederationInput(schemas.asemStart, 'query'),
    asyncHandler(FederationController.startAsemLogin)
  );
  router.post(
    '/sso/asem/start',
    feature('asemSso'),
    federationJson,
    requireLocalHandoff,
    validateFederationInput(schemas.localStart, 'body'),
    asyncHandler(FederationController.startGlocalAsemLogin)
  );
  router.get(
    '/sso/asem/callback',
    feature('asemSso'),
    validateFederationInput(schemas.callback, 'query'),
    asyncHandler(FederationController.completeAsemCallback)
  );
  router.post(
    '/sso/asem/callback',
    feature('asemSso'),
    federationJson,
    validateFederationInput(schemas.callback, 'body'),
    asyncHandler(FederationController.completeAsemCallback)
  );
  router.post(
    '/sso/asem/enroll',
    feature('asemSso'),
    federationCredentials,
    validateFederationInput(schemas.enroll, 'body'),
    asyncHandler(FederationController.submitEnrollment)
  );
  router.post(
    '/sso/asem/link',
    feature('asemSso'),
    federationCredentials,
    validateFederationInput(schemas.link, 'body'),
    asyncHandler(FederationController.linkExistingAccount)
  );
  router.post(
    '/sso/asem/revise',
    feature('asemSso'),
    federationCredentials,
    validateFederationInput(schemas.revise, 'body'),
    asyncHandler(FederationController.reviseOnboarding)
  );
  router.post(
    '/sso/asem/unlink',
    feature('asemSso'),
    requireAuthJson,
    authenticateToken,
    validateFederationInput(schemas.unlink, 'body'),
    asyncHandler(FederationController.unlinkIdentity)
  );
  router.get(
    '/sso/interaction/:interactionId',
    feature(),
    asyncHandler(FederationController.readInteraction)
  );
  router.get(
    '/sso/attempts/:operationId',
    feature(),
    asyncHandler(FederationController.readStatus)
  );
  router.post(
    '/sso/complete',
    feature(),
    requireAuthJson,
    readClientProof,
    validateFederationInput(schemas.complete, 'body'),
    asyncHandler(FederationController.completeHandoff)
  );
  return router;
}

module.exports = { createFederationRouter };
