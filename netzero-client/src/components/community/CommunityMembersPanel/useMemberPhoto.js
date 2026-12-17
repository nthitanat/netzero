import { useEffect, useState } from "react";
import { communitiesService } from "../../../api/communities";

const NOTHING_LOADED = { key: null, src: null, status: "idle" };

/**
 * The signed-in preview of one member's photo as a blob URL. The preview route works whether or not the
 * member is shown on Glocal; the public `photo.url` does not, so it is never fetched here. It is only the
 * cache key.
 *
 * @param {{ communityId: number, memberId: number, photoUrl: string | null }} member
 *   `photoUrl` is `photo.url`, which carries the image id and its version: a replaced photo (same image,
 *   higher version) or another image loads a new preview, and null (no photo) requests nothing.
 * @returns {{ src: string | null, status: 'idle' | 'loading' | 'ready' | 'empty' | 'failed' }}
 *   `empty` is a 404 (no file to show). The blob URL is revoked when the key changes and on unmount, and
 *   the loaded result is cleared on every key change, so a revoked URL or a result for another key is never
 *   shown, even when the key returns to an earlier one.
 */
const useMemberPhoto = ({ communityId, memberId, photoUrl }) => {
  const key = photoUrl ? `${communityId}/${memberId}/${photoUrl}` : null;
  const [loaded, setLoaded] = useState(NOTHING_LOADED);
  const [loadedFor, setLoadedFor] = useState(key);

  // Cleared during render, before the new key is ever shown (React's "adjust state on a prop change").
  if (loadedFor !== key) {
    setLoadedFor(key);
    setLoaded(NOTHING_LOADED);
  }

  useEffect(() => {
    if (key === null) return undefined;
    let active = true;
    let url = null;
    communitiesService.fetchMemberPhoto(communityId, memberId)
      .then((blob) => {
        if (!active) return;
        url = URL.createObjectURL(blob);
        setLoaded({ key, src: url, status: "ready" });
      })
      .catch((failure) => {
        if (!active) return;
        // The error body of a blob request is a Blob, so only the status is read.
        setLoaded({ key, src: null, status: failure?.statusCode === 404 ? "empty" : "failed" });
      });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [key, communityId, memberId]);

  if (key === null) return { src: null, status: "idle" };
  if (loaded.key !== key) return { src: null, status: "loading" };
  return { src: loaded.src, status: loaded.status };
};

export default useMemberPhoto;
