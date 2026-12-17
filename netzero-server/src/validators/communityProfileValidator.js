const Joi = require('joi');
const { LINK_KINDS, validateLinkValue, hasControlCharacters } = require('../utils/communityLinks');
const { parseYoutubeKey } = require('../utils/youtube');
const { imageVersionQuery } = require('../utils/imageVersionQuery');

const positiveId = Joi.number().integer().positive();
// TEXT columns hold 65,535 bytes; four bytes a character leaves room for 15,000 characters.
const LONG_TEXT = 15000;
const GLOCAL_STATUSES = Object.freeze(['draft', 'published']);

const communityParams = Joi.object({ communityId: positiveId.required() });
const timelineItemParams = Joi.object({
  communityId: positiveId.required(),
  itemId: positiveId.required()
});
const videoParams = Joi.object({
  communityId: positiveId.required(),
  videoId: positiveId.required()
});
const linkParams = Joi.object({
  communityId: positiveId.required(),
  linkId: positiveId.required()
});
const communityImageParams = Joi.object({
  communityId: positiveId.required(),
  imageId: positiveId.required()
});

// A text may be cleared with '' or null. Each language is optional, so a save names only the
// languages it changes, and the object cannot be empty.
const clearableText = (max) => Joi.string().trim().max(max).allow('', null);
const bilingual = (max) => Joi.object({ th: clearableText(max), en: clearableText(max) }).min(1);
// A required text (a title) keeps its Thai side whenever it is sent.
const requiredThai = (max) => Joi.string().trim().min(1).max(max);
const titleCreate = Joi.object({
  th: requiredThai(255).required(),
  en: clearableText(255)
}).required();
const titleUpdate = Joi.object({ th: requiredThai(255), en: clearableText(255) }).min(1);

const profileBody = Joi.object({
  version: Joi.number().integer().min(0).required(),
  tagline: bilingual(255).allow(null),
  story: bilingual(LONG_TEXT).allow(null),
  storyDetails: bilingual(LONG_TEXT).allow(null),
  schedule: bilingual(255).allow(null),
  establishedYear: Joi.number().integer().min(1000).max(2200).allow(null),
  registrationOpen: Joi.boolean()
}).min(2);

const glocalBody = Joi.object({
  glocalStatus: Joi.string().valid(...GLOCAL_STATUSES),
  isFeatured: Joi.boolean(),
  glocalOrder: Joi.number().integer().min(0).max(1000000)
}).min(1);

const periodLabel = Joi.string().trim().min(1).max(40);
const timelineCreateBody = Joi.object({
  periodLabel: periodLabel.required(),
  title: titleCreate,
  description: bilingual(5000).allow(null)
});
const timelineUpdateBody = Joi.object({
  periodLabel,
  title: titleUpdate,
  description: bilingual(5000).allow(null)
}).min(1);

// The validated `url` is the 11-character key, not the address that was sent.
const videoUrl = Joi.string()
  .trim()
  .max(500)
  .custom((value, helpers) => parseYoutubeKey(value) ?? helpers.error('any.invalid'));
const videoCreateBody = Joi.object({ url: videoUrl.required(), title: titleCreate });
const videoUpdateBody = Joi.object({ url: videoUrl, title: titleUpdate }).min(1);

const linkKind = Joi.string().valid(...LINK_KINDS);
const linkValue = Joi.string().trim().min(1).max(500);
// A bilingual text shown as a line (a link label, an image's alt text) holds no control characters.
const singleLine = (max, label) =>
  bilingual(max)
    .allow(null)
    .custom((value, helpers) =>
      hasControlCharacters(value?.th) || hasControlCharacters(value?.en)
        ? helpers.message(`${label} must not contain control characters`)
        : value
    );
const linkLabel = singleLine(100, 'Link label');

function checkLinkValue(body, helpers) {
  const problem = validateLinkValue(body.kind, body.value);
  return problem ? helpers.message(`Link ${problem}`) : body;
}

const linkCreateBody = Joi.object({
  kind: linkKind.required(),
  value: linkValue.required(),
  label: linkLabel,
  isPublic: Joi.boolean()
}).custom(checkLinkValue);
// A change of one of kind and value is checked by the service against the stored other one.
const linkUpdateBody = Joi.object({
  kind: linkKind,
  value: linkValue,
  label: linkLabel,
  isPublic: Joi.boolean()
})
  .min(1)
  .custom((body, helpers) =>
    body.kind !== undefined && body.value !== undefined ? checkLinkValue(body, helpers) : body
  );

// The gallery order lists every gallery image once; the service answers 409 for any other list.
const galleryOrderBody = Joi.object({
  imageIds: Joi.array().items(positiveId).max(500).required()
});
// The image's alt text: `null` clears both languages, an empty or missing side is stored as null.
const imageAltBody = Joi.object({ alt: singleLine(255, 'Alt text').required() });

// The service compares the list with the stored items, so a duplicate or a missing id is its 409.
const orderBody = Joi.object({ ids: Joi.array().items(positiveId).max(500).required() });

module.exports = {
  communityParams,
  timelineItemParams,
  videoParams,
  linkParams,
  communityImageParams,
  imageVersionQuery,
  profileBody,
  glocalBody,
  timelineCreateBody,
  timelineUpdateBody,
  videoCreateBody,
  videoUpdateBody,
  linkCreateBody,
  linkUpdateBody,
  orderBody,
  galleryOrderBody,
  imageAltBody
};
