import { useEffect, useState } from "react";
import { communitiesService } from "../../../api/communities";

/**
 * The signed-in preview of one member's photo as a blob URL. The preview route works whether or not the
 * member is shown on Glocal; the public `photo.url` does not, so it is never used here.
 *
 * @param {{ communityId: number, memberId: number, version: number | null }} member
 *   `version` is `photo.version` and the cache key: a new upload loads a new preview, and null (no photo)
 *   requests nothing.
 * @returns {{ src: string | null, status: 'idle' | 'loading' | 'ready' | 'empty' | 'failed' }}
 *   `empty` is a 404 (no file to show). The blob URL is revoked when the version or member changes and on
 *   unmount; a result for an earlier key is never shown.
 */
const useMemberPhoto = ({ communityId, memberId, version }) => {
  const key = version == null ? null : `${communityId}/${memberId}/${version}`;
  const [loaded, setLoaded] = useState({ key: null, src: null, status: "idle" });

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
