import React, { useState } from "react";
import styles from "./CommunityMembersPanel.module.scss";
import useCommunityMembers from "./useCommunityMembers";
import MemberEditor from "./MemberEditor";

/**
 * Members of one community, for its heads and admins: add by email, change role,
 * edit the public profile and Glocal display, remove. The server decides every right
 * and its refusals (last head, rate limit, unknown email) are shown as they come.
 *
 * Props:
 * - communityId (number | null, required): the selected community
 * - communityName (string): shown in the heading
 */
export default function CommunityMembersPanel({ communityId, communityName = "" }) {
    const { members, status, error, pending, reload, addMember, updateMember, removeMember } = useCommunityMembers(communityId);
    const [email, setEmail] = useState("");
    const [role, setRole] = useState("member");
    const [editingMemberId, setEditingMemberId] = useState(null);
    const [notice, setNotice] = useState(null);

    const handleAdd = async (event) => {
        event.preventDefault();
        setNotice(null);
        if (await addMember({ email: email.trim(), role })) {
            setEmail("");
            setRole("member");
            setNotice("เพิ่มสมาชิกแล้ว");
        }
    };

    const handleRemove = async (member) => {
        const name = [member.firstName, member.lastName].filter(Boolean).join(" ");
        if (!window.confirm(`ลบ ${name} ออกจากชุมชน${communityName ? " " + communityName : ""}?`)) return;
        setNotice(null);
        if (await removeMember(member.memberId)) setNotice("ลบสมาชิกแล้ว");
    };

    if (!communityId) return null;

    return (
        <section className={styles.Panel} aria-labelledby="community-members-title">
            <div className={styles.Header}>
                <h2 id="community-members-title">สมาชิก{communityName ? ` — ${communityName}` : ""}</h2>
                <button type="button" onClick={reload} disabled={status === "loading" || pending}>รีเฟรช</button>
            </div>

            <form className={styles.AddForm} onSubmit={handleAdd}>
                <label htmlFor="add-member-email">อีเมลบัญชี NetZero</label>
                <input
                    id="add-member-email"
                    type="email"
                    required
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    disabled={pending}
                />
                <label htmlFor="add-member-role">บทบาท</label>
                <select id="add-member-role" value={role} onChange={(event) => setRole(event.target.value)} disabled={pending}>
                    <option value="member">สมาชิก</option>
                    <option value="head">หัวหน้าชุมชน</option>
                </select>
                <button type="submit" className={styles.Primary} disabled={pending}>เพิ่มสมาชิก</button>
            </form>

            {error && <p className={styles.Error} role="alert">{error}</p>}
            {notice && !error && <p className={styles.Notice} role="status">{notice}</p>}
            {status === "loading" && <p role="status">กำลังโหลดรายชื่อสมาชิก...</p>}
            {status === "ready" && members.length === 0 && <p>ยังไม่มีสมาชิก</p>}

            <ul className={styles.Members}>
                {members.map((member) => (
                    <li key={member.memberId} className={styles.Member}>
                        <div className={styles.MemberSummary}>
                            <div>
                                <strong>{[member.firstName, member.lastName].filter(Boolean).join(" ")}</strong>
                                {member.email && <span className={styles.Muted}> · {member.email}</span>}
                                <div className={styles.Muted}>
                                    {member.displayName?.th}{member.displayName?.en && member.displayName.en !== member.displayName.th ? ` / ${member.displayName.en}` : ""}
                                </div>
                            </div>
                            <div className={styles.Badges}>
                                <span>{member.role === "head" ? "หัวหน้าชุมชน" : "สมาชิก"}</span>
                                <span>{member.showOnGlocal ? "แสดงบน Glocal" : "ไม่แสดงบน Glocal"}</span>
                                <span>ลำดับ {member.displayOrder}</span>
                            </div>
                            <div className={styles.Actions}>
                                <button type="button" onClick={() => setEditingMemberId(editingMemberId === member.memberId ? null : member.memberId)} disabled={pending}>
                                    แก้ไข
                                </button>
                                <button type="button" className={styles.Danger} onClick={() => handleRemove(member)} disabled={pending}>
                                    ลบ
                                </button>
                            </div>
                        </div>
                        {editingMemberId === member.memberId && (
                            <MemberEditor
                                member={member}
                                pending={pending}
                                onSave={updateMember}
                                onCancel={() => setEditingMemberId(null)}
                            />
                        )}
                    </li>
                ))}
            </ul>
        </section>
    );
}
