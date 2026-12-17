import React from "react";
import styles from "./CommunityMembersPanel.module.scss";
import useMemberPhoto from "./useMemberPhoto";

/**
 * A member's photo from the signed-in preview route, or an empty avatar (the member's initial) when there
 * is no photo, it is missing (404) or it could not be loaded. The public `photo.url` is never used: it
 * returns 404 while the member is hidden on Glocal.
 *
 * Props:
 * - communityId (number, required)
 * - memberId (number, required)
 * - photoUrl (string | null): `member.photo.url` (image id and version), null when the member has no photo.
 *   Only the preview's cache key: a replaced photo has a new URL and is loaded again.
 * - name (string): the member's name, for the accessible name and the avatar initial
 */
export default function MemberPhoto({ communityId, memberId, photoUrl = null, name = "" }) {
    const { src, status } = useMemberPhoto({ communityId, memberId, photoUrl });

    if (src) {
        return <img className={styles.Photo} src={src} alt={`รูปของ ${name}`.trim()} />;
    }
    return (
        <span
            className={`${styles.Photo} ${styles.PhotoEmpty}`}
            role="img"
            aria-label={status === "loading" ? "กำลังโหลดรูป" : "ไม่มีรูป"}
        >
            {Array.from(name)[0] || ""}
        </span>
    );
}
