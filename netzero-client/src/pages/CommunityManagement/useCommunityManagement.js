import { useMemo, useState } from "react";
import { useAuth } from "../../contexts/AuthContext";
import { isAdmin, toCommunityOption } from "../../utils/communityAccess";

/**
 * The communities this page can manage and the one selected.
 * Heads pick among the communities they head (from the auth state); admins among every
 * community, archived ones included, from the page's useCommunityAdmin list.
 *
 * @param {{ adminCommunities: object[], adminStatus: string }} adminList used for admins only
 * @returns {{ options: Array<{ id, nameTh, nameEn, status }>, status: 'loading' | 'ready' | 'failed',
 *   selectedId: number | null, select: (id) => void }}
 */
const useCommunityManagement = ({ adminCommunities, adminStatus }) => {
  const { user, memberships } = useAuth();
  const admin = isAdmin(user);
  const [selectedId, setSelectedId] = useState(null);
  const status = admin ? (adminStatus === "idle" ? "loading" : adminStatus) : "ready";

  const options = useMemo(() => {
    const communities = admin
      ? adminCommunities
      : (memberships || []).filter((membership) => membership.role === "head").map((membership) => membership.community);
    return communities
      .map((community) => ({ ...toCommunityOption(community), status: community.status }))
      .sort((left, right) => left.nameTh.localeCompare(right.nameTh, "th"));
  }, [admin, adminCommunities, memberships]);

  const effectiveId = options.some((option) => option.id === selectedId) ? selectedId : options[0]?.id ?? null;

  return { options, status, selectedId: effectiveId, select: (id) => setSelectedId(Number(id)) };
};

export default useCommunityManagement;
