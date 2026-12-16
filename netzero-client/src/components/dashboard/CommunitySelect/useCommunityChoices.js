import { useEffect, useMemo, useState } from "react";
import { communitiesService } from "../../../api/communities";
import { useAuth } from "../../../contexts/AuthContext";
import { communityChoices, isAdmin } from "../../../utils/communityAccess";

/**
 * Community options for a product or event form.
 * Admins choose among every active community, loaded once per mount; everyone else chooses
 * from their memberships, already in the auth state.
 *
 * @param {{ purpose: 'product' | 'event', current: object | null }} input current is the record's community ref
 * @returns {{ options: Array<{ id, nameTh, nameEn }>, status: 'loading' | 'ready' | 'failed' }}
 */
const useCommunityChoices = ({ purpose, current }) => {
  const { user, memberships } = useAuth();
  const admin = isAdmin(user);
  const [activeCommunities, setActiveCommunities] = useState([]);
  const [status, setStatus] = useState(admin ? "loading" : "ready");

  useEffect(() => {
    if (!admin) {
      setStatus("ready");
      return undefined;
    }
    let active = true;
    setStatus("loading");
    communitiesService.listActiveCommunities()
      .then(communities => {
        if (!active) return;
        setActiveCommunities(communities);
        setStatus("ready");
      })
      .catch(() => {
        if (active) setStatus("failed");
      });
    return () => { active = false; };
  }, [admin]);

  const options = useMemo(
    () => communityChoices({ purpose, user, memberships, activeCommunities, current }),
    [purpose, user, memberships, activeCommunities, current]
  );
  return { options, status };
};

export default useCommunityChoices;
