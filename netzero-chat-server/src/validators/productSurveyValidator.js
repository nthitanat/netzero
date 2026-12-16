const { applicationError } = require('../errors/applicationError');

const MAX_ID_LENGTH = 36;
const MAX_QUESTION_ID_LENGTH = 50;
const MAX_ANSWERS = 100;
const MAX_COMMENT_LENGTH = 4000;
const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;
const MAX_OFFSET = 2000;

function validationFailure(message) {
  return applicationError('VALIDATION', 'Validation error', {
    validationIssues: [{ msg: message }]
  });
}

function productIdParams(params) {
  const productId = params.productId?.trim();
  if (!productId || productId.length > MAX_ID_LENGTH)
    throw validationFailure('Product ID is required');
  return { productId };
}

function surveyResponseIdParams(params) {
  const surveyResponseId = params.surveyResponseId?.trim();
  if (!surveyResponseId || surveyResponseId.length > MAX_ID_LENGTH) {
    throw validationFailure('Survey response ID is required');
  }
  return { surveyResponseId };
}

function surveyHistoryQuery(query) {
  function pageValue(value, minimum, maximum, fallback) {
    if (value === undefined) return fallback;
    if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
    const number = Number(value);
    return Number.isSafeInteger(number) && number >= minimum && number <= maximum ? number : null;
  }
  const limit = pageValue(query.limit, 1, MAX_PAGE_SIZE, DEFAULT_PAGE_SIZE);
  const offset = pageValue(query.offset, 0, MAX_OFFSET, 0);
  if (limit === null || offset === null) throw validationFailure('Invalid survey history page');
  return { limit, offset };
}

function surveySubmissionBody(body) {
  if (!Array.isArray(body?.answers) || body.answers.length === 0) {
    throw validationFailure('Answers must be a non-empty array');
  }
  if (body.answers.length > MAX_ANSWERS) throw validationFailure('Too many answers');
  const answers = body.answers.map((answer) => {
    const questionId = typeof answer?.questionId === 'string' ? answer.questionId.trim() : '';
    if (!questionId || questionId.length > MAX_QUESTION_ID_LENGTH) {
      throw validationFailure('Question ID is required for each answer');
    }
    const score = Number(answer.score);
    if (
      !['number', 'string'].includes(typeof answer.score) ||
      !Number.isFinite(score) ||
      score < 1 ||
      score > 10
    ) {
      throw validationFailure('Score must be a number between 1 and 10');
    }
    if (answer.comment != null && typeof answer.comment !== 'string') {
      throw validationFailure('Comment must be text');
    }
    if (answer.comment?.length > MAX_COMMENT_LENGTH) throw validationFailure('Comment is too long');
    return { questionId, score, comment: answer.comment ?? null };
  });
  return { answers };
}

function surveySubmissionHeaders(headers) {
  const idempotencyKey = headers['idempotency-key'];
  if (
    idempotencyKey !== undefined &&
    (typeof idempotencyKey !== 'string' || !/^[A-Za-z0-9._~-]{16,128}$/.test(idempotencyKey))
  ) {
    throw validationFailure('Invalid Idempotency-Key');
  }
  return { idempotencyKey };
}

module.exports = {
  productIdParams,
  surveyResponseIdParams,
  surveySubmissionBody,
  surveyHistoryQuery,
  surveySubmissionHeaders
};
