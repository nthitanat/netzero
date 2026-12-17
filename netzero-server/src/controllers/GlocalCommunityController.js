const GlocalCommunityService = require('../services/GlocalCommunityService');
const { sendSuccess } = require('../middleware/response');
const { setPublicCatalogCache } = require('../middleware/cacheControl');
const { imageUrl } = require('./imageSerializer');
const { publicDisplayName } = require('./communitySerializer');

// `{ th, en }` with each language falling back to the other (public reads only). Never null.
function bilingual(th, en) {
  const first = th || en || '';
  return { th: first, en: en || th || '' };
}

// `{ th, en }` for a stored `{ th, en }` pair, or null when it holds neither language.
function bilingualOrNull(value) {
  if (!value || (!value.th && !value.en)) return null;
  return bilingual(value.th, value.en);
}

// Every image field of the catalog: the versioned NetZero URL, its size and its alt text.
function serializeImage(image) {
  if (!image) return null;
  return {
    url: imageUrl({
      path: `/communities/${image.communityId}/images/${image.imageId}`,
      version: image.version
    }),
    width: image.width ?? null,
    height: image.height ?? null,
    alt: image.altTh || image.altEn ? bilingual(image.altTh, image.altEn) : null
  };
}

function serializePerson(member) {
  return {
    displayName: publicDisplayName(member),
    title: bilingual(member.titleTh, member.titleEn),
    occupation: bilingual(member.occupationTh, member.occupationEn),
    expertise: (member.expertise ?? [])
      .map((entry) => bilingualOrNull(entry))
      .filter((entry) => entry !== null),
    photo: serializeImage(member.photo)
  };
}

function textList(value) {
  return (Array.isArray(value) ? value : [])
    .map((entry) => bilingualOrNull(entry))
    .filter((entry) => entry !== null);
}

// Only what Glocal renders for a leader. Advisor, faculty, major and graduation year stay in the
// editor and are not published.
function serializeCuDetails(details) {
  if (!details) return null;
  return {
    researchProjects: textList(details.researchProjects),
    collaborations: textList(details.collaborations)
  };
}

function serializeLeader(member) {
  return {
    ...serializePerson(member),
    cuAlumni: member.cuAlumni ?? null,
    cuDetails: serializeCuDetails(member.cuDetails)
  };
}

// The public Glocal catalog: no account, contact, publication or edit-tracking fields.
function serializeSummary({ community, profile, cover }) {
  return {
    id: community.communityId,
    slug: community.slug,
    name: bilingual(community.nameTh, community.nameEn),
    type: community.type,
    region: community.region,
    province: community.province,
    tagline: bilingual(profile.taglineTh, profile.taglineEn),
    cover: serializeImage(cover),
    isFeatured: profile.isFeatured
  };
}

function serializeDetail(row) {
  const { profile } = row;
  return {
    ...serializeSummary(row),
    story: bilingual(profile.storyTh, profile.storyEn),
    storyDetails: bilingual(profile.storyDetailsTh, profile.storyDetailsEn),
    schedule: bilingual(profile.scheduleTh, profile.scheduleEn),
    establishedYear: profile.establishedYear ?? null,
    registrationOpen: profile.registrationOpen,
    gallery: row.gallery.map(serializeImage),
    leaders: row.leaders.map(serializeLeader),
    members: row.members.map(serializePerson),
    timeline: row.timeline.map((item) => ({
      period: item.periodLabel,
      title: bilingual(item.titleTh, item.titleEn),
      description: bilingual(item.descriptionTh, item.descriptionEn),
      image: serializeImage(item.image)
    })),
    videos: row.videos.map((video) => ({
      provider: video.provider,
      key: video.videoKey,
      title: bilingual(video.titleTh, video.titleEn),
      thumbnail: serializeImage(video.thumbnail)
    })),
    links: row.links.map((link) => ({
      kind: link.kind,
      value: link.value,
      label: bilingualOrNull({ th: link.labelTh, en: link.labelEn })
    }))
  };
}

async function listCommunities(req, res) {
  const { limit, offset } = req.validated.query;
  const rows = await GlocalCommunityService.listCommunities(
    { filters: { limit, offset } },
    req.executionContext
  );
  setPublicCatalogCache(res);
  return sendSuccess(res, {
    message: 'Glocal communities retrieved successfully',
    data: rows.map(serializeSummary),
    count: rows.length
  });
}

async function getCommunity(req, res) {
  const row = await GlocalCommunityService.getCommunity(
    { slug: req.validated.params.slug },
    req.executionContext
  );
  setPublicCatalogCache(res);
  return sendSuccess(res, {
    message: 'Glocal community retrieved successfully',
    data: serializeDetail(row)
  });
}

module.exports = { listCommunities, getCommunity };
