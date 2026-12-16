import { useEffect, useMemo, useState } from "react";
import { communitiesService } from "../../api/communities";
import { useAuth } from "../../contexts/AuthContext";
import { isAdmin, toCommunityOption } from "../../utils/communityAccess";

/**
 * The communities this page can manage and the one selected.
 * Heads pick among the communities they head (from the auth state); admins among every
 * community, archived ones included (GET /communities/admin/list).
 *
 * @returns {{ options: Array<{ id, nameTh, nameEn, status }>, status: 'loading' | 'ready' | 'failed',
 *   selectedId: number | null, select: (id) => void }}
 */
const useCommunityManagement = () => {
  const { user, memberships } = useAuth();
  const admin = isAdmin(user);
  const [allCommunities, setAllCommunities] = useState([]);
  const [status, setStatus] = useState(admin ? "loading" : "ready");
  const [selectedId, setSelectedId] = useState(null);

  useEffect(() => {
    if (!admin) {
      setStatus("ready");
      return undefined;
    }
    let active = true;
    setStatus("loading");
    communitiesService.listAllCommunities()
      .then((communities) => {
        if (!active) return;
        setAllCommunities(communities);
        setStatus("ready");
      })
      .catch(() => {
        if (active) setStatus("failed");
      });
    return () => { active = false; };
  }, [admin]);

  const options = useMemo(() => {
    const communities = admin
      ? allCommunities
      : (memberships || []).filter((membership) => membership.role === "head").map((membership) => membership.community);
    return communities
      .map((community) => ({ ...toCommunityOption(community), status: community.status }))
      .sort((left, right) => left.nameTh.localeCompare(right.nameTh, "th"));
  }, [admin, allCommunities, memberships]);

  const effectiveId = options.some((option) => option.id === selectedId) ? selectedId : options[0]?.id ?? null;

  return { options, status, selectedId: effectiveId, select: (id) => setSelectedId(Number(id)) };
};

export default useCommunityManagement;
