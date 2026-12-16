const assert = require('node:assert/strict');
const { once } = require('node:events');
const test = require('node:test');
const express = require('express');
const survey = require('../src/services/AiProductSurveyService');
const routes = require('../src/routes/productSurveyRoutes');
const { errorHandler } = require('../src/middleware/errorHandler');

test('chat survey validation forwards a failure through the shared API error boundary', async (t) => {
  const app = express();
  let rejected;
  app.use(express.json());
  app.use('/products', routes);
  app.use((error, req, res, next) => {
    rejected = error;
    errorHandler(error, req, res, next);
  });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const response = await fetch(origin + '/products/42/surveys', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}'
  });
  const body = await response.json();
  assert.equal(response.status, 400);
  assert.equal(body.message, 'Validation error');
  assert.deepEqual(body.errors, [{ msg: 'Answers must be a non-empty array' }]);
  assert.ok(rejected);
});

test('anonymous survey detail uses the public projection', async (t) => {
  const oldRead = survey.getSurveyResponse;
  survey.getSurveyResponse = async () => ({
    surveyResponseId: 'response-1',
    productId: 42,
    status: 'passed',
    aiRawResult: { rawText: 'restricted' },
    criteriaBreakdown: { internal: true },
    aiComment: 'restricted',
    answers: [{ comment: 'private' }]
  });
  t.after(() => {
    survey.getSurveyResponse = oldRead;
  });
  const app = express();
  app.use('/products', routes);
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const response = await fetch(
    'http://127.0.0.1:' + server.address().port + '/products/surveys/response-1'
  );
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(body.data.status, 'passed');
  assert.equal(body.data.ai_raw_result, undefined);
  assert.equal(body.data.criteria_breakdown, undefined);
  assert.equal(body.data.answers, undefined);
});
