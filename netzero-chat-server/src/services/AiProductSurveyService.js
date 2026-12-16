const { createHash } = require('node:crypto');
const ProductSurvey = require('../models/ProductSurvey');
const { withTransaction, withDatabaseRead } = require('../config/database');
const { applicationError } = require('../errors/applicationError');
const { buildEvaluationPrompt } = require('./productSurveyPrompt');
const productSurveyAiClient = require('../adapters/productSurveyAiClient');
const config = require('../config/env');
const { createProviderAdmission } = require('../config/providerAdmission');

const withEvaluationAdmission = createProviderAdmission(2);

function validateAnswers({ answers, questions }) {
  const questionIds = answers.map((answer) => answer.questionId);
  if (new Set(questionIds).size !== questionIds.length) {
    throw applicationError('VALIDATION', 'Duplicate question IDs found in answers');
  }
  const questionByCode = new Map(questions.map((question) => [question.questionId, question]));
  for (const questionId of questionIds) {
    const question = questionByCode.get(questionId);
    if (!question) throw applicationError('NOT_FOUND', `Question not found: ${questionId}`);
    if (!question.isActive)
      throw applicationError('VALIDATION', `Inactive question: ${questionId}`);
  }
  return questionByCode;
}

function enrichAnswers(answers, questionByCode) {
  return answers.map((answer) => {
    const question = questionByCode.get(answer.questionId);
    return {
      questionId: answer.questionId,
      questionText: question.questionText,
      scoringCriteria: question.scoringCriteria,
      weight: question.weight,
      score: answer.score,
      criterionCode: question.criterionCode,
      criterionNameTh: question.criterionNameTh,
      standardReference: question.standardReference
    };
  });
}

function mapAiResult(aiResult) {
  const { result, rawText } = aiResult;
  const statusByProviderValue = {
    pass: 'passed',
    fail: 'failed',
    passed: 'passed',
    failed: 'failed',
    needs_review: 'needs_review'
  };
  const alignmentLevels = new Set(['beginner', 'emerging', 'consistent']);
  return {
    status: Object.hasOwn(statusByProviderValue, result.status)
      ? statusByProviderValue[result.status]
      : 'needs_review',
    alignmentLevel: alignmentLevels.has(result.alignment_level)
      ? result.alignment_level
      : 'unknown',
    overallScore: Number(result.overall_score) || 0,
    aiComment: result.ai_comment || null,
    criteriaBreakdown: {
      criteria_scores: result.criteria_scores || {},
      sbti_compliance_summary: result.sbti_compliance_summary || {},
      risk_flags: result.risk_flags || [],
      recommendations: result.recommendations || []
    },
    aiRawResult: { ...result, rawText, timestamp: new Date().toISOString() }
  };
}

async function evaluateProductSurvey(input, context) {
  const operation = getOperation(input);
  if (operation) {
    const existing = await withDatabaseRead((tx) => readOperation(operation, { tx }), context);
    if (existing) return existing;
  }
  return withEvaluationAdmission(() => createSurveyAttempt(input, operation, context), context);
}

function fingerprint(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest();
}

function getOperation({ actor, productId, idempotencyKey, answers }) {
  if (!idempotencyKey) return null;
  const userId = actor?.userId ?? actor?.id;
  if (!Number.isSafeInteger(userId) || userId < 1) {
    throw applicationError('UNAUTHORIZED', 'Sign in to use an operation key');
  }
  if (!config.productSurvey.idempotencyEnabled) {
    throw applicationError('EXTERNAL', 'Survey operation keys are temporarily unavailable');
  }
  if (!/^[1-9]\d{0,9}$/.test(String(productId)))
    throw applicationError('VALIDATION', 'Invalid product ID');
  return {
    operationKey: fingerprint([userId, String(productId), idempotencyKey]),
    inputHash: fingerprint(
      answers.map(({ questionId, score, comment }) => [questionId, score, comment ?? null])
    )
  };
}

async function readOperation(operation, { tx, forUpdate = false }) {
  const existing = await ProductSurvey.findByOperationKey(operation.operationKey, {
    tx,
    forUpdate
  });
  if (!existing) return null;
  if (!existing.inputHash.equals(operation.inputHash)) {
    throw applicationError(
      'CONFLICT',
      'The operation key was already used for a different submission'
    );
  }
  return existing.response;
}

async function createSurveyAttempt({ productId, answers }, operation, context) {
  const questionIds = answers.map((answer) => answer.questionId);
  const attempt = await withTransaction(async (tx) => {
    const product = await ProductSurvey.findProductForUpdate(productId, { tx });
    if (operation) {
      const existing = await readOperation(operation, { tx, forUpdate: true });
      if (existing) return { existing };
    }
    if (!product) throw applicationError('NOT_FOUND', 'Product not found: ' + productId);
    const questions = await ProductSurvey.findQuestionsByCodes(questionIds, { tx });
    const questionByCode = validateAnswers({ answers, questions });
    const trialCount = (await ProductSurvey.getLatestTrialCount(productId, { tx })) + 1;
    const responseId = await ProductSurvey.insertResponse(
      {
        productId,
        status: 'pending_ai',
        trialCount,
        ...operation
      },
      { tx }
    );
    await ProductSurvey.insertAnswers(
      answers.map((answer) => ({
        surveyResponseId: responseId,
        questionId: questionByCode.get(answer.questionId).id,
        score: answer.score,
        comment: answer.comment
      })),
      { tx }
    );
    return { surveyResponseId: responseId, questionByCode };
  }, context);
  if (attempt.existing) return attempt.existing;
  const { surveyResponseId, questionByCode } = attempt;

  const prompt = buildEvaluationPrompt({
    productId,
    answersWithQuestions: enrichAnswers(answers, questionByCode)
  });
  let aiResult;
  try {
    context?.signal?.throwIfAborted();
    aiResult = await productSurveyAiClient.evaluateSurvey(prompt, context);
    if (!aiResult.result || typeof aiResult.result !== 'object' || Array.isArray(aiResult.result)) {
      throw new Error('AI response did not contain an evaluation object');
    }
  } catch (error) {
    try {
      await withTransaction((tx) =>
        ProductSurvey.updateResponseById(
          surveyResponseId,
          {
            status: 'needs_review',
            aiComment: 'AI evaluation could not be completed'
          },
          { tx }
        )
      );
    } catch {
      console.error('Survey evaluation requires recovery', { requestId: context?.requestId });
    }
    context?.signal?.throwIfAborted();
    if (error.statusCode) throw error;
    throw applicationError('AI_UNAVAILABLE', 'AI service temporarily unavailable', {
      cause: error
    });
  }
  return withTransaction((tx) =>
    ProductSurvey.updateResponseById(surveyResponseId, mapAiResult(aiResult), { tx })
  );
}

async function canViewPrivateResponse({ actor, productId }, { tx }) {
  if (!actor) return false;
  if (actor.role === 'admin') return true;
  // Product surveys store the product identifier as text. Require the canonical product ID
  // before using the numeric products table to establish ownership.
  if (!/^[1-9]\d{0,9}$/.test(String(productId))) return false;
  const product = await ProductSurvey.findProductOwner(productId, { tx });
  return Boolean(
    product &&
      String(product.productId) === String(productId) &&
      product.ownerId === (actor.userId ?? actor.id)
  );
}

async function getProductSurveyHistory(
  { productId, actor, page = { limit: 50, offset: 0 } },
  context
) {
  return withDatabaseRead(async (tx) => {
    const canViewPrivate = await canViewPrivateResponse({ actor, productId }, { tx });
    const responses = await ProductSurvey.findResponsesByProductId({ productId, ...page }, { tx });
    return responses.map((response) => ({ ...response, canViewPrivate }));
  }, context);
}

async function getSurveyResponse({ surveyResponseId, actor }, context) {
  return withDatabaseRead(async (tx) => {
    const response = await ProductSurvey.findResponseById(surveyResponseId, { tx });
    if (!response)
      throw applicationError('NOT_FOUND', 'Survey response not found: ' + surveyResponseId);
    const canViewPrivate = await canViewPrivateResponse(
      { actor, productId: response.productId },
      { tx }
    );
    const answers = canViewPrivate
      ? await ProductSurvey.findAnswersByResponseId(surveyResponseId, { tx })
      : undefined;
    return { ...response, answers, canViewPrivate };
  }, context);
}

async function listQuestions() {
  return ProductSurvey.findActiveQuestions();
}

async function healthCheck() {
  try {
    const questions = await ProductSurvey.findActiveQuestions();
    return {
      service: 'product-survey',
      database: 'connected',
      questionsAvailable: questions.length,
      aiService: config.openai.apiKey ? 'configured' : 'unconfigured'
    };
  } catch (error) {
    throw applicationError('EXTERNAL', 'Product Survey service is unhealthy', { cause: error });
  }
}

module.exports = {
  evaluateProductSurvey,
  getProductSurveyHistory,
  getSurveyResponse,
  listQuestions,
  healthCheck
};
