import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { communitiesService } from "../../../api/communities";

export const VERSION_CONFLICT_MESSAGE = "Someone else changed this page. Reload to see the latest.";
const GALLERY_LIMIT_HINT = "ไม่มีรูปใดถูกเพิ่ม (No images were added). Up to 10 images per upload and 60 in the gallery.";

/*
 * The editor payload of GET /communities/:id/profile and the request bodies of the editing routes are mapped here,
 * and only here (server plan Task 7): a renamed server field is a change in this block. Components see the neutral
 * shapes below.
 */
const pair = (value) => ({ th: value?.th ?? "", en: value?.en ?? "" });

const toImage = (raw) =>
  raw
    ? {
        id: raw.id, role: raw.role ?? null, displayPosition: raw.displayPosition ?? null, url: raw.url,
        width: raw.width ?? null, height: raw.height ?? null, alt: pair(raw.alt), version: raw.version ?? null
      }
    : null;

/**
 * @returns {{ community: { id, slug, name: {th,en}, status },
 *   profile: { tagline, story, storyDetails, schedule: {th,en}, establishedYear: number|null, registrationOpen: boolean,
 *     glocalStatus: 'draft'|'published', isFeatured: boolean, glocalOrder: number, version: number },
 *   cover: Image|null, gallery: Image[] (in order),
 *   timeline: [{ id, periodLabel, title, description, image: Image|null }],
 *   videos: [{ id, provider, videoKey, title, thumbnail: Image|null }],
 *   links: [{ id, kind, value, label, isPublic, displayPosition }] }}
 * where Image is { id, role, displayPosition, url, width, height, alt: {th,en}, version }.
 */
export function toEditorData(payload) {
  const images = (payload.images || []).map(toImage);
  const profile = payload.profile || {};
  return {
    community: {
      id: payload.community.id, slug: payload.community.slug, name: pair(payload.community.name), status: payload.community.status
    },
    profile: {
      tagline: pair(profile.tagline), story: pair(profile.story), storyDetails: pair(profile.storyDetails), schedule: pair(profile.schedule),
      establishedYear: profile.establishedYear ?? null, registrationOpen: Boolean(profile.registrationOpen),
      glocalStatus: profile.glocalStatus || "draft", isFeatured: Boolean(profile.isFeatured), glocalOrder: profile.glocalOrder ?? 0,
      version: profile.version
    },
    cover: images.find((image) => image.role === "cover") || null,
    gallery: images.filter((image) => image.role === "gallery").sort((left, right) => left.displayPosition - right.displayPosition),
    timeline: (payload.timeline || []).map((item) => ({
      id: item.id, periodLabel: item.periodLabel ?? "", title: pair(item.title), description: pair(item.description), image: toImage(item.image)
    })),
    videos: (payload.videos || []).map((video) => ({
      id: video.id, provider: video.provider, videoKey: video.key ?? video.videoKey, title: pair(video.title), thumbnail: toImage(video.thumbnail)
    })),
    links: (payload.links || []).map((link) => ({
      id: link.id, kind: link.kind, value: link.value, label: pair(link.label), isPublic: Boolean(link.isPublic), displayPosition: link.displayPosition ?? null
    }))
  };
}

const defined = (body) => Object.fromEntries(Object.entries(body).filter(([, value]) => value !== undefined));
const requestBody = {
  timeline: (item) => defined({ periodLabel: item.periodLabel, title: item.title, description: item.description }),
  video: (video) => defined({ url: video.url, title: video.title }),
  link: (link) => defined({ kind: link.kind, value: link.value, label: link.label, isPublic: link.isPublic })
};

const isVersionConflict = (failure) =>
  failure.statusCode === 409 && /version|stale|someone else|modified|changed/i.test(failure.message || "") && !/archiv/i.test(failure.message || "");

const MESSAGES = { saved: "บันทึกแล้ว", added: "เพิ่มแล้ว", removed: "ลบแล้ว", ordered: "เรียงลำดับแล้ว", uploaded: "อัปโหลดรูปแล้ว" };

/**
 * The editable Glocal page of one community, for its heads and admins.
 *
 * @param {number | null} communityId the selected community; null loads nothing
 * @returns {{ data: object | null (see toEditorData), status: 'idle' | 'loading' | 'ready' | 'failed',
 *   error: string | null, notice: string | null, pending: boolean, conflict: boolean, reload: () => Promise<void>,
 *   saveProfile: (fields) => Promise<boolean>, saveGlocalSettings: ({ glocalStatus, isFeatured, glocalOrder }) => Promise<boolean>,
 *   timeline | videos | links: { create(item), update(id, updates), remove(id), reorder(ids) },
 *   images: { uploadCover(file), uploadGallery(files), reorder(imageIds), updateAlt(imageId, alt), remove(imageId),
 *     uploadTimelineImage(itemId, file), removeTimelineImage(itemId), uploadVideoThumbnail(videoId, file), removeVideoThumbnail(videoId) } }}
 * Every change resolves to true when it succeeded for the community still selected. It refuses to start while another is pending,
 * leaves `data` untouched and sets `error` (the server's message) on failure, and reloads the page on success. A stale profile
 * version (409) sets `conflict`, shows VERSION_CONFLICT_MESSAGE and reloads the latest page, so the next save carries the new
 * version; the form owns the unsaved text. A refused order (409) reloads the list and shows the server's message. A change that
 * finishes after another community was selected never touches the new community's data, errors or notices.
 */
const useCommunityProfile = (communityId) => {
  const [data, setData] = useState(null);
  const [status, setStatus] = useState("idle");
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [pending, setPending] = useState(false);
  const [conflict, setConflict] = useState(false);
  const selected = useRef(communityId);
  const pendingFor = useRef(null);
  const versionRef = useRef(null);
  selected.current = communityId;
  versionRef.current = data?.profile.version ?? null;

  const load = useCallback(async (id, { initial = false, keepMessages = false } = {}) => {
    if (!id || selected.current !== id) return;
    if (initial) setStatus("loading");
    if (!keepMessages) setError(null);
    try {
      const payload = await communitiesService.getProfile(id);
      if (selected.current !== id) return;
      setData(toEditorData(payload));
      setStatus("ready");
    } catch (failure) {
      if (selected.current !== id) return;
      setError(failure.message || "ไม่สามารถโหลดหน้าชุมชนได้");
      if (initial) setStatus("failed");
    }
  }, []);

  useEffect(() => {
    setData(null);
    setError(null);
    setNotice(null);
    setConflict(false);
    setPending(false);
    pendingFor.current = null;
    if (!communityId) {
      setStatus("idle");
      return;
    }
    load(communityId, { initial: true });
  }, [communityId, load]);

  const mutate = useCallback(async (change, { message = MESSAGES.saved, profileSave = false, reloadOnFailure = false, explain } = {}) => {
    if (!communityId || pendingFor.current === communityId) return false;
    const id = communityId;
    pendingFor.current = id;
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      await change(id);
      if (selected.current !== id) return false;
      if (profileSave) setConflict(false);
      await load(id, { keepMessages: true });
      if (selected.current === id) setNotice(message);
      return true;
    } catch (failure) {
      if (selected.current !== id) return false;
      const stale = profileSave && isVersionConflict(failure);
      setError(stale ? VERSION_CONFLICT_MESSAGE : (explain ? explain(failure) : failure.message) || "ไม่สามารถบันทึกการเปลี่ยนแปลงได้");
      if (stale) setConflict(true);
      if (stale || reloadOnFailure) await load(id, { keepMessages: true });
      return false;
    } finally {
      if (pendingFor.current === id) {
        pendingFor.current = null;
        setPending(false);
      }
    }
  }, [communityId, load]);

  const saveProfile = useCallback(
    (fields) => mutate((id) => communitiesService.updateProfile(id, { version: versionRef.current, ...fields }), { profileSave: true }),
    [mutate]
  );
  const saveGlocalSettings = useCallback(
    ({ glocalStatus, isFeatured, glocalOrder }) =>
      mutate((id) => communitiesService.updateGlocalSettings(id, { glocalStatus, isFeatured, glocalOrder })),
    [mutate]
  );

  const listActions = useCallback((service, body) => ({
    create: (item) => mutate((id) => service.create(id, body(item)), { message: MESSAGES.added }),
    update: (itemId, updates) => mutate((id) => service.update(id, itemId, body(updates))),
    remove: (itemId) => mutate((id) => service.remove(id, itemId), { message: MESSAGES.removed }),
    reorder: (ids) => mutate((id) => service.reorder(id, ids), { message: MESSAGES.ordered, reloadOnFailure: true })
  }), [mutate]);

  const timeline = useMemo(() => listActions({
    create: communitiesService.createTimelineItem, update: communitiesService.updateTimelineItem,
    remove: communitiesService.deleteTimelineItem, reorder: communitiesService.reorderTimeline
  }, requestBody.timeline), [listActions]);
  const videos = useMemo(() => listActions({
    create: communitiesService.createVideo, update: communitiesService.updateVideo,
    remove: communitiesService.deleteVideo, reorder: communitiesService.reorderVideos
  }, requestBody.video), [listActions]);
  const links = useMemo(() => listActions({
    create: communitiesService.createLink, update: communitiesService.updateLink,
    remove: communitiesService.deleteLink, reorder: communitiesService.reorderLinks
  }, requestBody.link), [listActions]);

  const images = useMemo(() => ({
    uploadCover: (file) => mutate((id) => communitiesService.uploadCover(id, file), { message: MESSAGES.uploaded }),
    uploadGallery: (files) => mutate((id) => communitiesService.uploadGalleryImages(id, files), {
      message: MESSAGES.uploaded,
      explain: (failure) => (failure.statusCode === 409 ? failure.message : `${failure.message} ${GALLERY_LIMIT_HINT}`)
    }),
    reorder: (imageIds) => mutate((id) => communitiesService.reorderGallery(id, imageIds), { message: MESSAGES.ordered, reloadOnFailure: true }),
    updateAlt: (imageId, alt) => mutate((id) => communitiesService.updateImageAlt(id, imageId, alt)),
    remove: (imageId) => mutate((id) => communitiesService.deleteGalleryImage(id, imageId), { message: MESSAGES.removed }),
    uploadTimelineImage: (itemId, file) => mutate((id) => communitiesService.uploadTimelineImage(id, itemId, file), { message: MESSAGES.uploaded }),
    removeTimelineImage: (itemId) => mutate((id) => communitiesService.removeTimelineImage(id, itemId), { message: MESSAGES.removed }),
    uploadVideoThumbnail: (videoId, file) => mutate((id) => communitiesService.uploadVideoThumbnail(id, videoId, file), { message: MESSAGES.uploaded }),
    removeVideoThumbnail: (videoId) => mutate((id) => communitiesService.removeVideoThumbnail(id, videoId), { message: MESSAGES.removed })
  }), [mutate]);

  const reload = useCallback(() => load(communityId), [load, communityId]);

  return { data, status, error, notice, pending, conflict, reload, saveProfile, saveGlocalSettings, timeline, videos, links, images };
};

export default useCommunityProfile;
