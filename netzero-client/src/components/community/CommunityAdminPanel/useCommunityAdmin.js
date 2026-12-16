import { useCallback, useEffect, useRef, useState } from "react";
import { communitiesService } from "../../../api/communities";
import { buildCommunityInput } from "../../../utils/communityForms";

/**
 * Every community, archived ones included, for admins (O5, P11).
 *
 * @param {boolean} enabled loads only for admins
 * @returns {{ communities, status: 'idle' | 'loading' | 'ready' | 'failed', error: string | null, pending: boolean,
 *   reload: () => Promise<void>, create: (form) => Promise<boolean>, update: (communityId, form) => Promise<boolean>,
 *   setArchived: (communityId, archived: boolean) => Promise<boolean> }}
 * Mutations resolve to true on success, refuse to start while another is pending, set `error`
 * to the validation or server message on failure, and reload the list on success.
 */
const useCommunityAdmin = (enabled) => {
  const [communities, setCommunities] = useState([]);
  const [status, setStatus] = useState(enabled ? "loading" : "idle");
  const [error, setError] = useState(null);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const load = useCallback(async () => {
    setStatus("loading");
    try {
      const list = await communitiesService.listAllCommunities();
      if (!mounted.current) return;
      setCommunities(list || []);
      setStatus("ready");
    } catch (failure) {
      if (!mounted.current) return;
      setStatus("failed");
      setError(failure.message || "ไม่สามารถโหลดรายชื่อชุมชนได้");
    }
  }, []);

  useEffect(() => {
    if (enabled) {
      load();
    } else {
      setCommunities([]);
      setStatus("idle");
    }
  }, [enabled, load]);

  const mutate = useCallback(async (change) => {
    if (pendingRef.current) return false;
    pendingRef.current = true;
    setPending(true);
    setError(null);
    try {
      await change();
      await load();
      return true;
    } catch (failure) {
      if (mounted.current) setError(failure.message || "ไม่สามารถบันทึกการเปลี่ยนแปลงได้");
      return false;
    } finally {
      pendingRef.current = false;
      if (mounted.current) setPending(false);
    }
  }, [load]);

  const create = useCallback(
    (form) => mutate(() => communitiesService.createCommunity(buildCommunityInput(form, { isCreate: true }))),
    [mutate]
  );
  const update = useCallback(
    (communityId, form) => mutate(() => communitiesService.updateCommunity(communityId, buildCommunityInput(form, { isCreate: false }))),
    [mutate]
  );
  const setArchived = useCallback(
    (communityId, archived) => mutate(() => communitiesService.updateCommunity(communityId, { status: archived ? "archived" : "active" })),
    [mutate]
  );

  return { communities, status, error, pending, reload: load, create, update, setArchived };
};

export default useCommunityAdmin;
