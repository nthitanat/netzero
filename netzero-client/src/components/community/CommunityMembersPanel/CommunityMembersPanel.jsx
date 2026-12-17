import React, { useState } from "react";
import styles from "./CommunityMembersPanel.module.scss";
import useCommunityMembers from "./useCommunityMembers";
import MemberEditor from "./MemberEditor";
import MemberPhoto from "./MemberPhoto";
import { buildProfileMemberInput } from "../../../utils/communityForms";

/**
 * Members of one community, for its heads and admins: add an existing account by email or a profile-only
 * member, change role, edit the public profile, CU details, photo and Glocal display, link or unlink an
 * account, remove. Members are identified by member id. The server decides every right and its refusals
 * (last head, head unlinking, already a member, unknown email, rate limit) are shown as they come.
 *
 * Props:
 * - communityId (number | null, required): the selected community
 * - communityName (string): shown in the heading
 */
const memberName = (member) =>
    [member.firstName, member.lastName].filter(Boolean).join(" ") ||
    member.displayName?.th || member.displayName?.en || "(ไม่มีชื่อ)";

export default function CommunityMembersPanel({ communityId, communityName = "" }) {
    const {
        members, status, error, pending, reload,
        addAccountMember, addProfileMember, saveMember, removeMember, linkAccount, unlinkAccount, uploadPhoto, removePhoto
    } = useCommunityMembers(communityId);
    const [mode, setMode] = useState("account");
    const [email, setEmail] = useState("");
    const [role, setRole] = useState("member");
    const [nameTh, setNameTh] = useState("");
    const [nameEn, setNameEn] = useState("");
    const [addError, setAddError] = useState(null);
    const [editingMemberId, setEditingMemberId] = useState(null);
    const [notice, setNotice] = useState(null);

    const handleAdd = async (event) => {
        event.preventDefault();
        setNotice(null);
        setAddError(null);
        let added;
        if (mode === "account") {
            added = await addAccountMember({ email: email.trim(), role });
        } else {
            let profile;
            try {
                profile = buildProfileMemberInput({ nameTh, nameEn });
            } catch (validation) {
                setAddError(validation.message);
                return;
            }
            added = await addProfileMember(profile);
        }
        if (added) {
            setEmail("");
            setRole("member");
            setNameTh("");
            setNameEn("");
            setNotice("เพิ่มสมาชิกแล้ว");
        }
    };

    const handleRemove = async (member) => {
        if (!window.confirm(`ลบ ${memberName(member)} ออกจากชุมชน${communityName ? " " + communityName : ""}?`)) return;
        setNotice(null);
        if (await removeMember(member.memberId)) setNotice("ลบสมาชิกแล้ว");
    };

    const handleLink = async (memberId, linkEmail) => {
        setNotice(null);
        const linked = await linkAccount(memberId, linkEmail);
        if (linked) setNotice("เชื่อมบัญชีแล้ว");
        return linked;
    };

    const handleUnlink = async (member) => {
        if (!window.confirm(`ยกเลิกการเชื่อมบัญชีของ ${memberName(member)}?`)) return false;
        setNotice(null);
        const unlinked = await unlinkAccount(member.memberId);
        if (unlinked) setNotice("ยกเลิกการเชื่อมบัญชีแล้ว");
        return unlinked;
    };

    const handlePhoto = async (action, message) => {
        setNotice(null);
        const done = await action();
        if (done) setNotice(message);
        return done;
    };

    if (!communityId) return null;

    return (
        <section className={styles.Panel} aria-labelledby="community-members-title">
            <div className={styles.Header}>
                <h2 id="community-members-title">สมาชิก{communityName ? ` — ${communityName}` : ""}</h2>
                <button type="button" onClick={reload} disabled={status === "loading" || pending}>รีเฟรช</button>
            </div>

            <form className={styles.AddForm} onSubmit={handleAdd}>
                <fieldset className={styles.ModeChoice} disabled={pending}>
                    <legend className={styles.Muted}>ประเภทสมาชิกที่จะเพิ่ม</legend>
                    <label>
                        <input type="radio" name="add-member-mode" checked={mode === "account"} onChange={() => setMode("account")} />
                        บัญชีที่มีอยู่ (Existing account, email)
                    </label>
                    <label>
                        <input type="radio" name="add-member-mode" checked={mode === "profile"} onChange={() => setMode("profile")} />
                        เฉพาะโปรไฟล์ (Profile only)
                    </label>
                </fieldset>
                {mode === "account" ? (
                    <>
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
                    </>
                ) : (
                    <>
                        <label htmlFor="add-member-name-th">ชื่อที่แสดง (ไทย)</label>
                        <input id="add-member-name-th" value={nameTh} maxLength={255} onChange={(event) => setNameTh(event.target.value)} disabled={pending} />
                        <label htmlFor="add-member-name-en">ชื่อที่แสดง (อังกฤษ)</label>
                        <input id="add-member-name-en" value={nameEn} maxLength={255} onChange={(event) => setNameEn(event.target.value)} disabled={pending} />
                    </>
                )}
                <button type="submit" className={styles.Primary} disabled={pending}>เพิ่มสมาชิก</button>
            </form>

            {addError && <p className={styles.Error} role="alert">{addError}</p>}
            {error && <p className={styles.Error} role="alert">{error}</p>}
            {notice && !error && <p className={styles.Notice} role="status">{notice}</p>}
            {status === "loading" && <p role="status">กำลังโหลดรายชื่อสมาชิก...</p>}
            {status === "ready" && members.length === 0 && <p>ยังไม่มีสมาชิก</p>}

            <ul className={styles.Members}>
                {members.map((member) => (
                    <li key={member.memberId} className={styles.Member}>
                        <div className={styles.MemberSummary}>
                            <div className={styles.Identity}>
                                <MemberPhoto
                                    communityId={communityId}
                                    memberId={member.memberId}
                                    version={member.photo?.version ?? null}
                                    name={memberName(member)}
                                />
                                <div>
                                    <strong>{memberName(member)}</strong>
                                    {member.email && <span className={styles.Muted}> · {member.email}</span>}
                                    <div className={styles.Muted}>
                                        {member.displayName?.th}{member.displayName?.en && member.displayName.en !== member.displayName.th ? `${member.displayName.th ? " / " : ""}${member.displayName.en}` : ""}
                                    </div>
                                </div>
                            </div>
                            <div className={styles.Badges}>
                                <span>{member.hasAccount ? "มีบัญชี" : "ไม่มีบัญชี (No account)"}</span>
                                <span>{member.role === "head" ? "หัวหน้าชุมชน" : "สมาชิก"}</span>
                                {member.isLeader && <span>ผู้นำชุมชน</span>}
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
                                onSave={saveMember}
                                onCancel={() => setEditingMemberId(null)}
                                onUploadPhoto={(memberId, file) => handlePhoto(() => uploadPhoto(memberId, file), "อัปโหลดรูปแล้ว")}
                                onRemovePhoto={(memberId) => handlePhoto(() => removePhoto(memberId), "ลบรูปแล้ว")}
                                onLinkAccount={handleLink}
                                onUnlinkAccount={handleUnlink}
                            />
                        )}
                    </li>
                ))}
            </ul>
        </section>
    );
}
