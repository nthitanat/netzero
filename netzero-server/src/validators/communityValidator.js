const Joi = require('joi');
const config = require('../config/env');

const MAX_PAGE_SIZE = config.pagination.maxPageSize;
const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const ALL_DIGITS = /^[0-9]+$/;
// O4: member photos are Glocal asset paths only.
const PHOTO_PATH = /^images\/[a-z0-9][a-z0-9/_.-]*\.(jpe?g|png|webp)$/;
const COMMUNITY_TYPES = Object.freeze(['community', 'group']);
const REGIONS = Object.freeze([
  'north',
  'northeast',
  'central',
  'east',
  'west',
  'south',
  'national'
]);
const COMMUNITY_STATUSES = Object.freeze(['active', 'archived']);
const MEMBER_ROLES = Object.freeze(['head', 'member']);

const positiveId = Joi.number().integer().positive();
const slug = Joi.string()
  .max(80)
  .pattern(SLUG_PATTERN)
  .invalid('my')
  .custom((value, helpers) => (ALL_DIGITS.test(value) ? helpers.error('any.invalid') : value));
const communityName = Joi.string().trim().min(1).max(255);
const bilingualText = Joi.object({
  th: Joi.string().trim().max(255).allow('', null),
  en: Joi.string().trim().max(255).allow('', null)
});
const photoUrl = Joi.string()
  .pattern(PHOTO_PATH)
  .custom((value, helpers) => (value.includes('..') ? helpers.error('any.invalid') : value));

const communityIdParams = Joi.object({ communityId: positiveId.required() });
const memberParams = Joi.object({
  communityId: positiveId.required(),
  userId: positiveId.required()
});
const communitySlugParams = Joi.object({ slug: slug.required() });
const communityPageQuery = Joi.object({
  limit: Joi.number().integer().min(1).max(MAX_PAGE_SIZE),
  offset: Joi.number().integer().min(0)
});
const communityFields = {
  nameTh: communityName,
  nameEn: communityName,
  type: Joi.string().valid(...COMMUNITY_TYPES),
  region: Joi.string()
    .valid(...REGIONS)
    .allow(null),
  province: Joi.string().trim().max(100).allow('', null)
};
const createCommunityBody = Joi.object({
  ...communityFields,
  slug: slug.required(),
  nameTh: communityName.required(),
  nameEn: communityName.required(),
  type: communityFields.type.default('community')
});
const updateCommunityBody = Joi.object({
  ...communityFields,
  status: Joi.string().valid(...COMMUNITY_STATUSES)
}).min(1);
const addMemberBody = Joi.object({
  email: Joi.string().email().lowercase().required(),
  role: Joi.string()
    .valid(...MEMBER_ROLES)
    .default('member')
});
const updateMemberBody = Joi.object({
  role: Joi.string().valid(...MEMBER_ROLES),
  displayName: bilingualText,
  title: bilingualText,
  expertise: Joi.array()
    .max(10)
    .items(
      Joi.object({
        th: Joi.string().trim().min(1).max(255).required(),
        en: Joi.string().trim().min(1).max(255).required()
      })
    ),
  photoUrl: photoUrl.allow(null),
  showOnGlocal: Joi.boolean(),
  memberAgreed: Joi.boolean(),
  displayOrder: Joi.number().integer().min(0)
}).min(1);

module.exports = {
  communityIdParams,
  memberParams,
  communitySlugParams,
  communityPageQuery,
  createCommunityBody,
  updateCommunityBody,
  addMemberBody,
  updateMemberBody
};
