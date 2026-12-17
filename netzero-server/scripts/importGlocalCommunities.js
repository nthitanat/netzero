// One-time import of Glocal's bundled community content and product covers into NetZero
// (design section 10; decisions C9, C12, C13, C15, U11).
//
//   node scripts/importGlocalCommunities.js --glocal <checkout> --actor <adminId>
//        [--dry-run] [--replace] [--product-map prod-001=12,prod-002=13]
//
// The script calls the services, never SQL, so every file is validated, re-encoded and indexed
// like an upload. Run it with the upload switches on in the one-off process environment:
//   COMMUNITY_IMAGE_UPLOADS_ENABLED=true  (and PRODUCT_IMAGE_METADATA_UPLOADS_ENABLED=true
//   when --product-map is used). There is no bypass in code.
//
// Without --replace it only inserts rows and creates files: an existing row or file is never
// deleted, and never updated except by publishing (the Glocal status of a complete, unpublished
// page's profile row). A community that already has a profile keeps its profile text, and the run
// still adds what is missing: a cover if there is none, the gallery if it is empty, people not
// matched by display name, timeline items, videos and links not there yet, and publishing when the
// page is complete. So a second run without --replace completes a community that a failed run left
// half imported. With --replace it also fills in what an earlier import or an editor left: the
// profile text, the fields of a person who matches by display name, and the photo of a matched
// person who has none. It still never deletes, and it never replaces an image: a cover, a gallery,
// a timeline image or a photo that exists is kept.
//
// Before anything is written, and in a dry run too, it checks that this process can create a file
// in the upload root's staging folder and hard-link it into communities/ (what the image store does
// for every file), and stops with the reason if it cannot.
//
// --product-map imports only the cover (the first Glocal image) of each mapped product that has
// no product_images row. That path inserts one image row and a file. A gallery upload is not
// used, because it updates the product row (next_gallery_image_number), and production rows are
// never updated.
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');
const config = require('../src/config/env');
const { getStagingRoot, getUploadRoot } = require('../src/config/uploadRoot');
const Community = require('../src/models/Community');
const CommunityProfile = require('../src/models/CommunityProfile');
const CommunityMember = require('../src/models/CommunityMember');
const CommunityImage = require('../src/models/CommunityImage');
const CommunityTimelineItem = require('../src/models/CommunityTimelineItem');
const CommunityVideo = require('../src/models/CommunityVideo');
const CommunityLink = require('../src/models/CommunityLink');
const Product = require('../src/models/Product');
const ProductImage = require('../src/models/ProductImage');
const User = require('../src/models/User');
const CommunityProfileService = require('../src/services/CommunityProfileService');
const CommunityService = require('../src/services/CommunityService');
const ProductService = require('../src/services/ProductService');
const { validateLinkValue } = require('../src/utils/communityLinks');
const { parseYoutubeKey } = require('../src/utils/youtube');

const USAGE =
  'Usage: node scripts/importGlocalCommunities.js --glocal <checkout path> --actor <adminId> ' +
  '[--dry-run] [--replace] [--product-map prod-001=12,...]';
const COMMUNITY_SWITCH_MESSAGE = 'Set COMMUNITY_IMAGE_UPLOADS_ENABLED=true for the import process';
const PRODUCT_SWITCH_MESSAGE =
  'Set PRODUCT_IMAGE_METADATA_UPLOADS_ENABLED=true for the import process';
const IMAGE_FORMATS = new Set(['jpeg', 'png', 'gif', 'webp']);
const MIME_BY_EXTENSION = Object.freeze({
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp'
});
const MAX_EXPERTISE = 10;
const COLUMN_LIMITS = Object.freeze({ short: 255, period: 40, text: 65535 });

// Glocal's contact keys, and the NetZero link kind each becomes (C9).
const CONTACT_KINDS = Object.freeze({
  phone: 'phone',
  phone2: 'phone',
  email: 'email',
  facebook: 'facebook',
  website: 'website',
  instagram: 'instagram',
  line: 'line',
  lineOA: 'line_oa',
  lineOa: 'line_oa',
  line_oa: 'line_oa',
  youtube: 'youtube',
  tiktok: 'tiktok'
});
const PLACEHOLDER_EMAIL = /@example\.(?:com|org)$/i;

// ---- Command line ----

function parseProductMap(value) {
  return value.split(',').map((pair) => {
    const [glocalId, productId, ...rest] = pair.split('=');
    const id = Number(productId);
    if (!glocalId || rest.length > 0 || !Number.isSafeInteger(id) || id <= 0) {
      throw new Error(`Invalid --product-map entry "${pair}". ${USAGE}`);
    }
    return { glocalId: glocalId.trim(), productId: id };
  });
}

function parseArguments(argv) {
  const options = { glocal: null, actor: null, dryRun: false, replace: false, productMap: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const name = argv[index];
    if (name === '--dry-run') options.dryRun = true;
    else if (name === '--replace') options.replace = true;
    else if (['--glocal', '--actor', '--product-map'].includes(name)) {
      const value = argv[(index += 1)];
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`${name} needs a value. ${USAGE}`);
      }
      if (name === '--glocal') options.glocal = value;
      else if (name === '--actor') options.actor = Number(value);
      else options.productMap = parseProductMap(value);
    } else {
      throw new Error(`Unknown argument "${name}". ${USAGE}`);
    }
  }
  if (!options.glocal) throw new Error(`--glocal is required. ${USAGE}`);
  if (!Number.isSafeInteger(options.actor) || options.actor <= 0) {
    throw new Error(`--actor must be an account id. ${USAGE}`);
  }
  return options;
}

// ---- Reading Glocal's JSON ----

function clean(value) {
  return typeof value === 'string' ? value.trim() || null : null;
}

// A bilingual text, or a plain string (Thai only). English stays null when it is missing.
function bilingual(value) {
  if (typeof value === 'string') return { th: clean(value), en: null };
  if (value && typeof value === 'object') return { th: clean(value.th), en: clean(value.en) };
  return { th: null, en: null };
}

// Thai falls back to English for a required Thai column.
function thaiFirst(value) {
  const { th, en } = bilingual(value);
  return { th: th ?? en, en };
}

function textPair(value) {
  const { th, en } = thaiFirst(value);
  return th ? { th, en: en ?? '' } : null;
}

function textList(values) {
  return (Array.isArray(values) ? values : [])
    .map((value) => thaiFirst(value))
    .filter((value) => value.th)
    .map(({ th, en }) => ({ th, en }));
}

function fits(label, value, max) {
  if (typeof value === 'string' && value.length > max) {
    throw new Error(`${label} is longer than ${max} characters`);
  }
  return value;
}

function personFields(person, { isLeader, label }) {
  const name = thaiFirst(person.name);
  if (!name.th) return null;
  const title = thaiFirst(person.role);
  const occupation = thaiFirst(person.occupation);
  for (const [field, value] of [
    ['name', name],
    ['role', title],
    ['occupation', occupation]
  ]) {
    fits(`${label} ${field}`, value.th, COLUMN_LIMITS.short);
    fits(`${label} ${field}`, value.en, COLUMN_LIMITS.short);
  }
  const fields = {
    displayNameTh: name.th,
    displayNameEn: name.en,
    titleTh: title.th,
    titleEn: title.en,
    occupationTh: occupation.th,
    occupationEn: occupation.en,
    // The validator wants both languages; Thai fills a missing English.
    expertise: textList(person.expertise)
      .map(({ th, en }) => ({ th, en: en || th }))
      .slice(0, MAX_EXPERTISE)
  };
  if (isLeader) {
    Object.assign(fields, {
      isLeader: true,
      cuAlumni: typeof person.cuAlumni === 'boolean' ? person.cuAlumni : null,
      cuDetails: cuDetails(person)
    });
  }
  return fields;
}

// Design 5.3: the alumni details Glocal shows for a leader; null when there are none.
function cuDetails(leader) {
  const relation = leader.cuRelationship ?? {};
  const details = {
    researchProjects: textList(relation.researchProjects),
    collaborations: textList(relation.collaborations),
    advisor: textPair(relation.advisor),
    faculty: textPair(leader.faculty),
    major: textPair(leader.major),
    graduationYear: Number.isInteger(leader.graduationYear) ? leader.graduationYear : null
  };
  const isEmpty =
    details.researchProjects.length === 0 &&
    details.collaborations.length === 0 &&
    !details.advisor &&
    !details.faculty &&
    !details.major &&
    details.graduationYear === null;
  return isEmpty ? null : details;
}

// C9: each `contact` value that passes the link validator becomes a non-public link. Phone
// numbers with a comma become one link each. Placeholders and values the validator refuses
// are skipped and reported.
function contactLinks(contact, skip) {
  const links = [];
  for (const [key, raw] of Object.entries(contact ?? {})) {
    if (raw === null || raw === undefined) continue;
    const kind = CONTACT_KINDS[key];
    if (!kind) {
      skip(key, String(raw), 'unknown contact field');
      continue;
    }
    if (typeof raw !== 'string') {
      skip(key, String(raw), 'not text');
      continue;
    }
    const parts = kind === 'phone' ? raw.split(',') : [raw];
    for (const part of parts) {
      const value = part.trim();
      if (value === '') {
        skip(key, raw, 'empty');
      } else if (
        (kind === 'phone' && /x/i.test(value)) ||
        (kind === 'email' && PLACEHOLDER_EMAIL.test(value))
      ) {
        skip(key, value, 'placeholder');
      } else {
        const problem = validateLinkValue(kind, value);
        if (problem) skip(key, value, problem);
        else links.push({ kind, value, isPublic: false });
      }
    }
  }
  return links;
}

// Everything one community brings, in the shape the services take. Nothing here touches the
// database or the disk; a text that cannot fit its column fails the community before any write.
function describeCommunity(entry, index, { skip, skipOther }) {
  const slug = entry.slug;
  const tagline = bilingual(entry.tagline);
  const story = bilingual(entry.story);
  const details = bilingual(entry.storyDetails);
  const schedule = bilingual(entry.eventDateTime);
  for (const [label, value, max] of [
    ['tagline', tagline, COLUMN_LIMITS.short],
    ['schedule', schedule, COLUMN_LIMITS.short],
    ['story', story, COLUMN_LIMITS.text],
    ['story details', details, COLUMN_LIMITS.text]
  ]) {
    fits(label, value.th, max);
    fits(label, value.en, max);
  }
  const establishedYear = entry.stats?.establishedYear;
  const profile = {
    taglineTh: tagline.th,
    taglineEn: tagline.en,
    storyTh: story.th,
    storyEn: story.en,
    storyDetailsTh: details.th,
    storyDetailsEn: details.en,
    scheduleTh: schedule.th,
    scheduleEn: schedule.en,
    establishedYear: Number.isInteger(establishedYear) ? establishedYear : null,
    registrationOpen: entry.needRegister === true
  };

  const leaderFields = entry.leader
    ? personFields(entry.leader, { isLeader: true, label: 'leader' })
    : null;
  const people = [];
  if (leaderFields) {
    people.push({
      fields: { ...leaderFields, showOnGlocal: true, displayOrder: 0 },
      photo: clean(entry.leader.image) ?? clean(entry.leader.photo),
      isLeader: true
    });
  } else if (entry.leader) {
    skipOther('leader', 'the leader has no name');
  }
  (entry.members ?? []).forEach((member, position) => {
    const fields = personFields(member, { isLeader: false, label: 'member' });
    if (!fields) skipOther(`member ${position + 1}`, 'the member has no name');
    else {
      people.push({
        fields: { ...fields, showOnGlocal: false, displayOrder: position + 1 },
        photo: clean(member.photo),
        isLeader: false
      });
    }
  });

  const timeline = (entry.timeline ?? []).map((item) => {
    const title = thaiFirst(item.title);
    const description = bilingual(item.description);
    const periodLabel = String(item.year ?? '').trim();
    if (!periodLabel || !title.th) throw new Error('a timeline item needs a period and a title');
    fits('timeline period', periodLabel, COLUMN_LIMITS.period);
    fits('timeline title', title.th, COLUMN_LIMITS.short);
    fits('timeline title', title.en, COLUMN_LIMITS.short);
    return {
      periodLabel,
      titleTh: title.th,
      titleEn: title.en,
      descriptionTh: description.th,
      descriptionEn: description.en,
      image: clean(item.image)
    };
  });

  const videos = [];
  for (const video of entry.videos ?? []) {
    const videoKey = parseYoutubeKey(video.url);
    if (!videoKey) {
      skipOther(`video ${video.url}`, 'not a YouTube link');
      continue;
    }
    const title = thaiFirst(video.title);
    fits('video title', title.th, COLUMN_LIMITS.short);
    videos.push({
      videoKey,
      titleTh: title.th ?? 'Video',
      titleEn: title.en,
      thumbnail: clean(video.thumbnail)
    });
  }

  const links = [];
  const learnMore = clean(entry.link);
  if (learnMore) {
    const problem = validateLinkValue('learn_more', learnMore);
    if (problem) skip('link', learnMore, problem);
    else links.push({ kind: 'learn_more', value: learnMore, isPublic: true });
  }
  links.push(...contactLinks(entry.contact, skip));

  return {
    slug,
    profile,
    cover: clean(entry.image),
    gallery: (entry.images ?? []).map(clean).filter(Boolean),
    people,
    timeline,
    videos,
    links,
    isFeatured: entry.featured === true,
    order: index + 1
  };
}

// ---- The import ----

function newReport({ dryRun, replace }) {
  return {
    dryRun,
    replace,
    communities: {
      imported: [],
      existing: [],
      replaced: [],
      unknown: [],
      failed: [],
      published: [],
      draft: []
    },
    rows: {
      community_profiles: 0,
      community_images: 0,
      community_members: 0,
      community_timeline_items: 0,
      community_videos: 0,
      community_links: 0,
      product_images: 0
    },
    updated: { community_profiles: 0, community_members: 0 },
    files: 0,
    missingFiles: [],
    skippedContacts: [],
    skippedOther: [],
    matchedPeople: [],
    products: { imported: [], skipped: [], failed: [] }
  };
}

function assertUploadSwitches({ withProducts }) {
  if (!config.communityImages.uploadsEnabled) throw new Error(COMMUNITY_SWITCH_MESSAGE);
  if (withProducts && !config.productImages.uploadsEnabled) throw new Error(PRODUCT_SWITCH_MESSAGE);
}

async function loadActor(actorId) {
  const account = await User.findById(actorId);
  if (!account || account.role !== 'admin') {
    throw new Error(`Actor ${actorId} must be an active admin account`);
  }
  return { userId: account.userId, role: account.role };
}

const PROBE_HINTS = Object.freeze({
  EACCES: 'run the import as the API user, or give that user write access to these folders',
  EPERM: 'run the import as the API user, or give that user write access to these folders',
  EXDEV: 'the staging folder and communities/ must be on the same file system (hard links)',
  ENOSPC: 'the upload file system is full',
  EROFS: 'the upload root is mounted read-only'
});

// The image store stages each file under getStagingRoot() and commits it with a hard link into
// the upload root. This does the same with an empty file, then removes both names, so a run that
// cannot write, link or has no space stops before it writes anything.
async function probeUploadRoot() {
  const staging = getStagingRoot();
  const target = path.join(getUploadRoot(), 'communities');
  const name = `import_probe_${process.pid}_${crypto.randomUUID()}`;
  const staged = path.join(staging, name);
  const linked = path.join(target, name);
  let step = `create ${staging}`;
  try {
    await fs.mkdir(staging, { recursive: true });
    step = `create ${target}`;
    await fs.mkdir(target, { recursive: true });
    step = `write a file in ${staging}`;
    await fs.writeFile(staged, 'probe', { flag: 'wx' });
    step = `hard-link it into ${target}`;
    await fs.link(staged, linked);
    step = 'remove the probe files';
    await fs.unlink(linked);
    await fs.unlink(staged);
  } catch (error) {
    await fs.unlink(linked).catch(() => {});
    await fs.unlink(staged).catch(() => {});
    const code = error.code ?? 'ERROR';
    const hint = PROBE_HINTS[code] ? `: ${PROBE_HINTS[code]}` : '';
    throw new Error(
      `The upload root check failed (${code}) when trying to ${step}${hint}. Nothing was written. ` +
        `(${error.message})`
    );
  }
}

async function readJson(file) {
  return JSON.parse(await fs.readFile(file, 'utf8'));
}

async function loadSource(glocal, { withProducts }) {
  const root = path.resolve(glocal);
  const data = path.join(root, 'src/lib/catalog/data');
  const communities = await readJson(path.join(data, 'communities.json'));
  if (!Array.isArray(communities)) throw new Error('communities.json must hold a list');
  const products = withProducts ? await readJson(path.join(data, 'products.json')) : [];
  return { publicRoot: path.join(root, 'public'), communities, products };
}

function hasText(...values) {
  return values.some((value) => typeof value === 'string' && value.trim() !== '');
}

// A profile row that no edit has touched is the same as no row (the service's own rule).
function hasProfile(row) {
  if (!row) return false;
  const text = [
    'taglineTh',
    'taglineEn',
    'storyTh',
    'storyEn',
    'storyDetailsTh',
    'storyDetailsEn',
    'scheduleTh',
    'scheduleEn'
  ];
  return (
    row.version !== 1 ||
    text.some((name) => row[name] !== null && row[name] !== undefined) ||
    row.establishedYear !== null ||
    row.registrationOpen ||
    row.glocalStatus === 'published'
  );
}

// MySQL stores a JSON column with its keys reordered, so values are compared by content.
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical(value[key])])
    );
  }
  return value ?? null;
}

function sameValue(left, right) {
  return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
}

function normalName(value) {
  return typeof value === 'string' ? value.trim() : '';
}

// People are matched by display name, Thai or English, within the community.
function findMatch(existing, fields) {
  return existing.find(
    (row) =>
      (normalName(fields.displayNameTh) !== '' &&
        normalName(row.displayNameTh) === normalName(fields.displayNameTh)) ||
      (normalName(fields.displayNameEn) !== '' &&
        normalName(row.displayNameEn) === normalName(fields.displayNameEn))
  );
}

function createImporter({ actor, source, options, report }) {
  const { dryRun, replace } = options;
  const missing = new Set();
  let counter = 0;

  async function locate(relative) {
    const absolute = path.resolve(source.publicRoot, relative);
    if (!absolute.startsWith(`${path.resolve(source.publicRoot)}${path.sep}`)) {
      missing.add(relative);
      return null;
    }
    try {
      if ((await fs.stat(absolute)).isFile()) return absolute;
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error;
    }
    missing.add(relative);
    return null;
  }

  // The store hard-links, so the file is copied into the upload root's staging folder first.
  // The services remove the staged file themselves; the finally covers a refusal before that.
  async function stage(absolute) {
    counter += 1;
    const extension = path.extname(absolute).toLowerCase();
    const target = path.join(
      getStagingRoot(),
      `import_${process.pid}_${counter}_${crypto.randomUUID()}${extension}`
    );
    await fs.mkdir(getStagingRoot(), { recursive: true });
    await fs.copyFile(absolute, target, fs.constants.COPYFILE_EXCL);
    return {
      path: target,
      originalname: path.basename(absolute),
      mimetype: MIME_BY_EXTENSION[extension] ?? 'application/octet-stream',
      size: (await fs.stat(target)).size
    };
  }

  async function isReadableImage(absolute) {
    try {
      const metadata = await sharp(absolute, { limitInputPixels: 40_000_000 }).metadata();
      return IMAGE_FORMATS.has(metadata.format);
    } catch {
      return false;
    }
  }

  // Stores one source image through `upload` (a service call taking the staged file). Returns
  // the service result, or null when the file is missing or not an image. A dry run checks the
  // file and counts it without copying anything.
  async function placeImage({ slug, relative, table, upload }) {
    if (!relative) return null;
    const absolute = await locate(relative);
    if (!absolute) return null;
    if (dryRun) {
      if (!(await isReadableImage(absolute))) {
        report.skippedOther.push({ slug, what: relative, reason: 'not a valid image' });
        return null;
      }
      report.rows[table] += 1;
      report.files += 1;
      return { dryRun: true };
    }
    const file = await stage(absolute);
    try {
      const result = await upload(file);
      report.rows[table] += 1;
      report.files += 1;
      return result;
    } catch (error) {
      if (error.code === 'VALIDATION') {
        report.skippedOther.push({ slug, what: relative, reason: error.message });
        return null;
      }
      throw error;
    } finally {
      await fs.unlink(file.path).catch(() => {});
    }
  }

  // A value Glocal has is written; one it lacks never blanks what NetZero already holds.
  function profileUpdates(plan, existing) {
    return Object.fromEntries(
      Object.entries(plan.profile).filter(
        ([name, value]) => value !== null && !sameValue(existing?.[name], value)
      )
    );
  }

  async function importProfile({ community, plan, existing }) {
    const { communityId } = community;
    const keep = hasProfile(existing);
    const updates = profileUpdates(plan, existing);
    if (keep && Object.keys(updates).length === 0) return;
    if (!dryRun) {
      const editor = await CommunityProfileService.getProfileForEditor({ actor, communityId });
      await CommunityProfileService.updateProfile({
        actor,
        communityId,
        version: editor.profile.version,
        updates
      });
    }
    if (keep) report.updated.community_profiles += 1;
    else report.rows.community_profiles += 1;
  }

  async function importImages({ community, plan }) {
    const { communityId } = community;
    const slug = plan.slug;
    const covers = await CommunityImage.findCover([communityId]);
    let hasCover = covers.length > 0;
    if (!hasCover && plan.cover) {
      const placed = await placeImage({
        slug,
        relative: plan.cover,
        table: 'community_images',
        upload: (file) => CommunityProfileService.uploadCover({ actor, communityId, files: [file] })
      });
      hasCover = placed !== null;
    }
    // A gallery that already holds images is left as it is: its files cannot be matched to the
    // JSON, so adding again would repeat them.
    if ((await CommunityImage.countGallery(communityId)) === 0) {
      for (const relative of plan.gallery) {
        await placeImage({
          slug,
          relative,
          table: 'community_images',
          upload: (file) =>
            CommunityProfileService.uploadGalleryImages({ actor, communityId, files: [file] })
        });
      }
    }
    return hasCover;
  }

  function memberUpdates(match, person) {
    const wanted = {};
    for (const [name, value] of Object.entries(person.fields)) {
      if (['displayNameTh', 'displayNameEn', 'showOnGlocal', 'displayOrder'].includes(name))
        continue;
      if (value === null || (Array.isArray(value) && value.length === 0)) continue;
      wanted[name] = value;
    }
    return Object.fromEntries(
      Object.entries(wanted).filter(([name, value]) => !sameValue(match[name], value))
    );
  }

  async function attachPhoto({ communityId, slug, memberId, person }) {
    return placeImage({
      slug,
      relative: person.photo,
      table: 'community_images',
      upload: (file) => CommunityService.uploadMemberPhoto({ actor, communityId, memberId, file })
    });
  }

  async function importPeople({ community, plan }) {
    const { communityId } = community;
    const slug = plan.slug;
    const existing = await CommunityMember.listMembers({ communityId });
    // Rows this run has already handled. A second person with the same name is reported and
    // skipped: it must not update the row just created or attach a second photo to it.
    const handled = new Set();
    for (const person of plan.people) {
      const name = person.fields.displayNameEn ?? person.fields.displayNameTh;
      const match = findMatch(existing, person.fields);
      if (match && handled.has(match)) {
        report.matchedPeople.push({ slug, name, action: 'repeated name in this run, skipped' });
        continue;
      }
      if (match) {
        handled.add(match);
        if (!replace) {
          report.matchedPeople.push({ slug, name, action: 'skipped' });
          continue;
        }
        const updates = memberUpdates(match, person);
        if (Object.keys(updates).length > 0) {
          if (!dryRun) {
            await CommunityService.updateMember({
              actor,
              communityId,
              memberId: match.memberId,
              updates
            });
          }
          report.updated.community_members += 1;
        }
        if (!match.photoImageId) {
          await attachPhoto({ communityId, slug, memberId: match.memberId, person });
        }
        report.matchedPeople.push({ slug, name, action: 'updated' });
        continue;
      }
      // The leader's display is carried over from Glocal with the consent fields left empty (C13).
      // addMember stores the profile fields as given and records no consent, so nobody, the actor
      // included, is shown as having agreed.
      const created = dryRun
        ? { memberId: null }
        : await CommunityService.addMember({
            actor,
            communityId,
            data: { profile: person.fields }
          });
      report.rows.community_members += 1;
      const placeholder = {
        memberId: created.memberId,
        displayNameTh: person.fields.displayNameTh,
        displayNameEn: person.fields.displayNameEn,
        photoImageId: null
      };
      existing.push(placeholder);
      handled.add(placeholder);
      await attachPhoto({ communityId, slug, memberId: created.memberId, person });
    }
  }

  async function importTimeline({ community, plan }) {
    const { communityId } = community;
    const existing = await CommunityTimelineItem.list(communityId);
    const known = new Set(existing.map((item) => `${item.periodLabel}\u0000${item.titleTh}`));
    for (const item of plan.timeline) {
      const key = `${item.periodLabel}\u0000${item.titleTh}`;
      if (known.has(key)) continue;
      known.add(key);
      const { image, ...data } = item;
      const created = dryRun
        ? { id: null }
        : await CommunityProfileService.createTimelineItem({ actor, communityId, data });
      report.rows.community_timeline_items += 1;
      await placeImage({
        slug: plan.slug,
        relative: image,
        table: 'community_images',
        upload: (file) =>
          CommunityProfileService.uploadTimelineImage({
            actor,
            communityId,
            itemId: created.id,
            files: [file]
          })
      });
    }
  }

  async function importVideos({ community, plan }) {
    const { communityId } = community;
    const known = new Set((await CommunityVideo.list(communityId)).map((video) => video.videoKey));
    for (const video of plan.videos) {
      if (known.has(video.videoKey)) continue;
      known.add(video.videoKey);
      const { thumbnail, ...data } = video;
      const created = dryRun
        ? { id: null }
        : await CommunityProfileService.createVideo({ actor, communityId, data });
      report.rows.community_videos += 1;
      await placeImage({
        slug: plan.slug,
        relative: thumbnail,
        table: 'community_images',
        upload: (file) =>
          CommunityProfileService.uploadVideoThumbnail({
            actor,
            communityId,
            videoId: created.id,
            files: [file]
          })
      });
    }
  }

  async function importLinks({ community, plan }) {
    const { communityId } = community;
    const known = new Set(
      (await CommunityLink.list(communityId)).map((link) => `${link.kind}\u0000${link.value}`)
    );
    for (const link of plan.links) {
      const key = `${link.kind}\u0000${link.value}`;
      if (known.has(key)) continue;
      known.add(key);
      if (!dryRun) await CommunityProfileService.createLink({ actor, communityId, data: link });
      report.rows.community_links += 1;
    }
  }

  // C15: a tagline, a story and a cover. A page that is already published is left as it is.
  async function publish({ community, plan, existing, hasCover, keepText }) {
    const { communityId } = community;
    // A dry run has written nothing, so it reads the page as the import would leave it.
    const planned = keepText
      ? {}
      : Object.fromEntries(Object.entries(plan.profile).filter(([, v]) => v !== null));
    const profile = dryRun
      ? { ...existing, ...planned }
      : await CommunityProfile.findByCommunityId(communityId);
    if (profile?.glocalStatus === 'published') return;
    const lacking = [
      hasText(profile?.taglineTh, profile?.taglineEn) ? null : 'a tagline',
      hasText(profile?.storyTh, profile?.storyEn) ? null : 'a story',
      hasCover ? null : 'a cover'
    ].filter(Boolean);
    if (lacking.length > 0) {
      report.communities.draft.push({ slug: plan.slug, reason: `needs ${lacking.join(', ')}` });
      return;
    }
    if (!dryRun) {
      await CommunityProfileService.updateGlocalSettings({
        actor,
        communityId,
        glocalStatus: 'published',
        isFeatured: plan.isFeatured,
        glocalOrder: plan.order
      });
    }
    report.communities.published.push(plan.slug);
  }

  async function importCommunity(entry, index) {
    const plan = describeCommunity(entry, index, {
      skip: (key, value, reason) =>
        report.skippedContacts.push({ slug: entry.slug, key, value, reason }),
      skipOther: (what, reason) => report.skippedOther.push({ slug: entry.slug, what, reason })
    });
    const community = await Community.findBySlug(plan.slug);
    if (!community) {
      report.communities.unknown.push(plan.slug);
      return;
    }
    const existing = await CommunityProfile.findByCommunityId(community.communityId);
    const hadProfile = hasProfile(existing);
    // Without --replace an existing profile keeps its text; every other step only inserts what is
    // missing, so it still runs and completes a community an earlier run left half imported.
    const keepText = hadProfile && !replace;
    const target = { community, plan, existing };
    if (!keepText) await importProfile(target);
    const hasCover = await importImages(target);
    await importPeople(target);
    await importTimeline(target);
    await importVideos(target);
    await importLinks(target);
    await publish({ community, plan, existing, hasCover, keepText });
    if (keepText) report.communities.existing.push(plan.slug);
    else if (hadProfile) report.communities.replaced.push(plan.slug);
    else report.communities.imported.push(plan.slug);
  }

  async function importProduct({ glocalId, productId }) {
    const skipProduct = (reason) => report.products.skipped.push({ glocalId, productId, reason });
    const entry = source.products.find((product) => product.id === glocalId);
    if (!entry) return skipProduct(`${glocalId} is not in products.json`);
    if (!(await Product.findById(productId))) return skipProduct(`product ${productId} not found`);
    if ((await ProductImage.findForProducts([productId])).length > 0) {
      return skipProduct('already has images');
    }
    const cover = clean((entry.images ?? [])[0]);
    if (!cover) return skipProduct('has no image in products.json');
    const placed = await placeImage({
      slug: glocalId,
      relative: cover,
      table: 'product_images',
      upload: (file) =>
        ProductService.uploadProductImages({
          actor,
          productId,
          files: [file],
          imageKind: 'cover'
        })
    });
    if (!placed) return skipProduct('the cover image is missing or not a valid image');
    report.products.imported.push({ glocalId, productId, images: 1 });
  }

  async function run() {
    for (const [index, entry] of source.communities.entries()) {
      try {
        await importCommunity(entry, index);
      } catch (error) {
        report.communities.failed.push({ slug: entry?.slug, error: error.message });
      }
    }
    for (const mapping of options.productMap) {
      try {
        await importProduct(mapping);
      } catch (error) {
        report.products.failed.push({ ...mapping, error: error.message });
      }
    }
    report.missingFiles = [...missing].sort();
  }

  return { run };
}

async function runImport(options) {
  const { log = console.log, productMap = [] } = options;
  const settings = {
    dryRun: options.dryRun === true,
    replace: options.replace === true,
    productMap
  };
  // Nothing is read or written before the upload switches and the actor are right, and nothing is
  // written before the upload root has passed its check (a dry run checks it too).
  assertUploadSwitches({ withProducts: productMap.length > 0 });
  const actor = await loadActor(options.actor);
  await probeUploadRoot();
  const source = await loadSource(options.glocal, { withProducts: productMap.length > 0 });
  const report = newReport(settings);
  await createImporter({ actor, source, options: settings, report }).run();
  log(formatReport(report));
  return report;
}

function formatReport(report) {
  const { communities, rows, updated } = report;
  const lines = [
    `${report.dryRun ? 'DRY RUN: nothing was written. ' : ''}Glocal community import${report.replace ? ' (--replace)' : ''}`,
    `Communities imported: ${communities.imported.length}` +
      (communities.imported.length ? ` (${communities.imported.join(', ')})` : ''),
    `Communities that already had a profile (text kept, only missing parts added): ${communities.existing.length}` +
      (communities.existing.length ? ` (${communities.existing.join(', ')})` : ''),
    `Communities replaced (--replace): ${communities.replaced.length}`,
    `Slugs unknown to NetZero: ${communities.unknown.length}` +
      (communities.unknown.length ? ` (${communities.unknown.join(', ')})` : ''),
    `Published: ${communities.published.length}; left as drafts: ${communities.draft.length}`,
    ...communities.draft.map((entry) => `  draft ${entry.slug}: ${entry.reason}`),
    ...communities.failed.map((entry) => `  FAILED ${entry.slug}: ${entry.error}`),
    `Rows ${report.dryRun ? 'planned' : 'inserted'}:`,
    ...Object.entries(rows).map(([table, total]) => `  ${table}: ${total}`),
    `Rows updated: community_profiles ${updated.community_profiles}, community_members ${updated.community_members}`,
    `Files ${report.dryRun ? 'planned' : 'written'}: ${report.files}`,
    `Missing source files: ${report.missingFiles.length}`,
    ...report.missingFiles.map((file) => `  ${file}`),
    `Skipped contact values: ${report.skippedContacts.length}`,
    ...report.skippedContacts.map(
      (entry) => `  ${entry.slug} ${entry.key} "${entry.value}": ${entry.reason}`
    ),
    `Other skipped items: ${report.skippedOther.length}`,
    ...report.skippedOther.map((entry) => `  ${entry.slug} ${entry.what}: ${entry.reason}`),
    `People matched by name: ${report.matchedPeople.length}`,
    ...report.matchedPeople.map((entry) => `  ${entry.slug} ${entry.name}: ${entry.action}`),
    `Products given a cover: ${report.products.imported.length}`,
    ...report.products.imported.map((entry) => `  ${entry.glocalId} -> ${entry.productId}: cover`),
    ...report.products.failed.map(
      (entry) => `  FAILED ${entry.glocalId} -> ${entry.productId}: ${entry.error}`
    ),
    `Products skipped: ${report.products.skipped.length}`,
    ...report.products.skipped.map(
      (entry) => `  ${entry.glocalId} -> ${entry.productId}: ${entry.reason}`
    )
  ];
  return lines.join('\n');
}

// A failed community or a failed product makes the run fail.
function exitCodeFor(report) {
  return report.communities.failed.length > 0 || report.products.failed.length > 0 ? 1 : 0;
}

async function main(argv) {
  const report = await runImport(parseArguments(argv));
  process.exitCode = exitCodeFor(report);
}

if (require.main === module) {
  main(process.argv.slice(2))
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    })
    .finally(() => require('../src/config/database').closePool());
}

module.exports = { runImport, parseArguments, formatReport, exitCodeFor };
