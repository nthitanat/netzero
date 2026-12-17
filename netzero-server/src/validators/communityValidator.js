const Joi = require('joi');
const config = require('../config/env');
const { isCommunitySlug } = require('../utils/glocalCatalog');

const MAX_PAGE_SIZE = config.pagination.maxPageSize;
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
const slug = Joi.string().custom((value, helpers) =>
  isCommunitySlug(value) ? value : helpers.error('any.invalid')
);
const communityName = Joi.string().trim().min(1).max(255);
const bilingualText = Joi.object({
  th: Joi.string().trim().max(255).allow('', null),
  en: Joi.string().trim().max(255).allow('', null)
});

const communityIdParams = Joi.object({ communityId: positiveId.required() });
const memberParams = Joi.object({
  communityId: positiveId.required(),
  memberId: positiveId.required()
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
const emailField = Joi.string().email().lowercase().required();
const expertiseList = Joi.array()
  .max(10)
  .items(
    Joi.object({
      th: Joi.string().trim().min(1).max(255).required(),
      en: Joi.string().trim().min(1).max(255).required()
    })
  );
const displayOrder = Joi.number().integer().min(0);
// A bilingual text that may be left out or cleared.
const optionalText = bilingualText.allow(null);
const textList = Joi.array()
  .max(30)
  .items(
    Joi.object({
      th: Joi.string().trim().min(1).max(500).required(),
      en: Joi.string().trim().max(500).allow('', null)
    })
  );
// Design 5.3: the alumni details Glocal shows for a leader. The validator owns the shape, and
// an unknown key is an error, so nothing unreviewed is stored in the JSON column.
const cuDetails = Joi.object({
  researchProjects: textList,
  collaborations: textList,
  advisor: optionalText,
  faculty: optionalText,
  major: optionalText,
  graduationYear: Joi.number().integer().min(1900).max(2200).allow(null)
}).options({ stripUnknown: false, allowUnknown: false });

const memberProfileFields = {
  displayName: bilingualText,
  title: bilingualText,
  occupation: bilingualText,
  expertise: expertiseList,
  isLeader: Joi.boolean(),
  cuAlumni: Joi.boolean().allow(null),
  cuDetails: cuDetails.allow(null),
  displayOrder
};
// Either an existing account by email (O3), or a person with no account and a display name.
// The request parser drops unknown keys, so each form forbids the other's keys explicitly: a
// body that mixes them is a 400 and never falls through to the other form.
const forbidden = Joi.any().forbidden();
const addMemberBody = Joi.alternatives().try(
  Joi.object({
    email: emailField,
    role: Joi.string()
      .valid(...MEMBER_ROLES)
      .default('member'),
    ...Object.fromEntries(Object.keys(memberProfileFields).map((name) => [name, forbidden]))
  }),
  Joi.object({
    ...memberProfileFields,
    email: forbidden,
    displayName: bilingualText
      .required()
      .custom((value, helpers) =>
        value.th?.trim() || value.en?.trim() ? value : helpers.error('any.invalid')
      ),
    role: Joi.string().valid('member')
  })
);
const updateMemberBody = Joi.object({
  ...memberProfileFields,
  role: Joi.string().valid(...MEMBER_ROLES),
  showOnGlocal: Joi.boolean(),
  memberAgreed: Joi.boolean()
}).min(1);
const linkAccountBody = Joi.object({ email: emailField });

module.exports = {
  communityIdParams,
  memberParams,
  communitySlugParams,
  communityPageQuery,
  createCommunityBody,
  updateCommunityBody,
  addMemberBody,
  updateMemberBody,
  linkAccountBody
};
