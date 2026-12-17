import { useCallback, useEffect, useRef, useState } from "react";
import { communitiesService } from "../../../api/communities";
import { useAuth } from "../../../contexts/AuthContext";

/**
 * Members of one community, for its heads and admins.
 *
 * @param {number | null} communityId the selected community; null loads nothing
 * @returns {{ members, status: 'idle' | 'loading' | 'ready' | 'failed', error: string | null, pending: boolean,
 *   reload: () => Promise<void>, addMember: ({ email, role }) => Promise<boolean>,
 *   updateMember: (memberId, updates) => Promise<boolean>, removeMember: (memberId) => Promise<boolean> }}
 * Mutations resolve to true when they succeeded for the community still selected. They refuse to start
 * while another is pending, keep the list unchanged and set `error` to the server's message on failure,
 * and reload the list on success. A change that finishes after another community was selected never
 * touches the new community's list, status or notices.
 */
const useCommunityMembers = (communityId) => {
  const { user, refreshMemberships } = useAuth();
  const [members, setMembers] = useState([]);
  const [status, setStatus] = useState("idle");
  const [error, setError] = useState(null);
  const [pending, setPending] = useState(false);
  const selected = useRef(communityId);
  const pendingRef = useRef(false);
  selected.current = communityId;

  const load = useCallback(async (id) => {
    if (!id) {
      setMembers([]);
      setStatus("idle");
      return;
    }
    if (selected.current !== id) return;
    setStatus("loading");
    setError(null);
    try {
      const list = await communitiesService.listMembers(id);
      if (selected.current !== id) return;
      setMembers(list || []);
      setStatus("ready");
    } catch (failure) {
      if (selected.current !== id) return;
      setMembers([]);
      setStatus("failed");
      setError(failure.message || "ไม่สามารถโหลดรายชื่อสมาชิกได้");
    }
  }, []);

  useEffect(() => {
    setMembers([]);
    load(communityId);
  }, [communityId, load]);

  const mutate = useCallback(async (change, affectsSelf) => {
    if (pendingRef.current || !communityId) return false;
    const id = communityId;
    pendingRef.current = true;
    setPending(true);
    setError(null);
    try {
      await change(id);
      if (affectsSelf) refreshMemberships();
      if (selected.current !== id) return false;
      await load(id);
      return true;
    } catch (failure) {
      if (selected.current === id) setError(failure.message || "ไม่สามารถบันทึกการเปลี่ยนแปลงได้");
      return false;
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }, [communityId, load, refreshMemberships]);

  const addMember = useCallback(
    ({ email, role }) => mutate((id) => communitiesService.addMember(id, { email, role }), false),
    [mutate]
  );
  const isSelf = useCallback(
    (memberId) => members.some((entry) => entry.memberId === memberId && entry.userId != null && entry.userId === user?.id),
    [members, user]
  );
  const updateMember = useCallback(
    (memberId, updates) => mutate((id) => communitiesService.updateMember(id, memberId, updates), isSelf(memberId)),
    [mutate, isSelf]
  );
  const removeMember = useCallback(
    (memberId) => mutate((id) => communitiesService.removeMember(id, memberId), isSelf(memberId)),
    [mutate, isSelf]
  );
  const reload = useCallback(() => load(communityId), [load, communityId]);

  return { members, status, error, pending, reload, addMember, updateMember, removeMember };
};

export default useCommunityMembers;
