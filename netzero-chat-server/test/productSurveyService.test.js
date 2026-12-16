const assert = require('assert');
const database = require('../src/config/database');
const model = require('../src/models/ProductSurvey');
const aiClient = require('../src/adapters/productSurveyAiClient');

const tx = { execute: async () => [] };
database.withTransaction = async (operation) => operation(tx);
database.withDatabaseRead = async (operation) => operation(tx);

const calls = [];
model.findProductForUpdate = async (productId, options) => {
  calls.push(['product', productId, options]);
  return { productId };
};
model.findQuestionsByCodes = async (questionIds, options) => {
  calls.push(['questions', questionIds, options]);
  return [
    {
      id: 'uuid-q1',
      questionId: 'q1',
      isActive: true,
      questionText: 'Question',
      scoringCriteria: 'Criterion',
      weight: 1,
      criterionCode: 'C1',
      criterionNameTh: 'เกณฑ์',
      standardReference: 'ISO'
    }
  ];
};
model.getLatestTrialCount = async (productId, options) => {
  calls.push(['trial', productId, options]);
  return 2;
};
model.insertResponse = async (response, options) => {
  calls.push(['response', response, options]);
  return 'response-1';
};
model.insertAnswers = async (answers, options) => {
  calls.push(['answers', answers, options]);
};
model.updateResponseById = async (responseId, updates) => {
  calls.push(['update', responseId, updates]);
  return { surveyResponseId: responseId, productId: '42', ...updates };
};
aiClient.evaluateSurvey = async (prompt) => {
  assert.ok(prompt.prompt.includes('Question'));
  return {
    result: {
      status: 'pass',
      alignment_level: 'emerging',
      overall_score: 75,
      ai_comment: 'Result'
    },
    rawText: '{}'
  };
};

const service = require('../src/services/AiProductSurveyService');

async function run() {
  const answer = { questionId: 'q1', score: 8 };
  const evaluated = await service.evaluateProductSurvey({ productId: '42', answers: [answer] });
  assert.strictEqual(evaluated.status, 'passed');
  assert.strictEqual(evaluated.alignmentLevel, 'emerging');
  assert.strictEqual(calls.find((call) => call[0] === 'response')[1].trialCount, 3);
  assert.deepStrictEqual(calls.find((call) => call[0] === 'answers')[2], { tx });
  assert.strictEqual(calls.find((call) => call[0] === 'answers')[1][0].questionId, 'uuid-q1');
  calls.length = 0;
  await assert.rejects(
    service.evaluateProductSurvey({ productId: '42', answers: [answer, answer] }),
    (error) => error.code === 'VALIDATION'
  );
  assert.ok(!calls.some((call) => call[0] === 'response'));
  calls.length = 0;
  aiClient.evaluateSurvey = async () => {
    throw new Error('provider offline');
  };
  await assert.rejects(
    service.evaluateProductSurvey({ productId: '42', answers: [answer] }),
    (error) => error.code === 'AI_UNAVAILABLE' && error.statusCode === 502
  );
  assert.strictEqual(calls.find((call) => call[0] === 'update')[2].status, 'needs_review');
  calls.length = 0;
  const controller = new AbortController();
  aiClient.evaluateSurvey = async () => {
    controller.abort(new Error('client disconnected'));
    throw controller.signal.reason;
  };
  await assert.rejects(
    service.evaluateProductSurvey(
      { productId: '42', answers: [answer] },
      { signal: controller.signal }
    ),
    (error) => error === controller.signal.reason
  );
  assert.strictEqual(calls.find((call) => call[0] === 'update')[2].status, 'needs_review');
  const config = require('../src/config/env');
  config.productSurvey.idempotencyEnabled = true;
  let recorded;
  const insert = model.insertResponse;
  const update = model.updateResponseById;
  model.findByOperationKey = async (operationKey) =>
    recorded?.operationKey.equals(operationKey) ? recorded : null;
  model.insertResponse = async (input, options) => {
    const responseId = await insert(input, options);
    recorded = {
      operationKey: input.operationKey,
      inputHash: input.inputHash,
      response: { surveyResponseId: responseId, productId: '42', status: 'pending_ai' }
    };
    return responseId;
  };
  model.updateResponseById = async (...args) => {
    const result = await update(...args);
    if (recorded) recorded.response = result;
    return result;
  };
  let evaluations = 0;
  aiClient.evaluateSurvey = async () => {
    evaluations += 1;
    return {
      result: { status: 'pass', alignment_level: 'consistent', overall_score: 80 },
      rawText: '{}'
    };
  };
  const operation = {
    actor: { userId: 7 },
    idempotencyKey: 'a-valid-operation-key-01',
    productId: '42',
    answers: [answer]
  };
  const first = await service.evaluateProductSurvey(operation);
  const replay = await service.evaluateProductSurvey(operation);
  assert.equal(replay.surveyResponseId, first.surveyResponseId);
  assert.equal(evaluations, 1);
  await assert.rejects(
    service.evaluateProductSurvey({ ...operation, answers: [{ ...answer, score: 7 }] }),
    (error) => error.code === 'CONFLICT'
  );
  process.stdout.write('product survey service tests passed\n');
}

run().catch((error) => {
  process.stderr.write(`${error.stack}\n`);
  process.exitCode = 1;
});
