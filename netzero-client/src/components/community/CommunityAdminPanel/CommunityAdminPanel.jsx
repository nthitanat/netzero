import React, { useState } from "react";
import styles from "./CommunityAdminPanel.module.scss";
import { COMMUNITY_REGIONS, toCommunityForm } from "../../../utils/communityForms";

const REGION_LABELS = {
    north: "ภาคเหนือ",
    northeast: "ภาคตะวันออกเฉียงเหนือ",
    central: "ภาคกลาง",
    east: "ภาคตะวันออก",
    west: "ภาคตะวันตก",
    south: "ภาคใต้",
    national: "ทั่วประเทศ"
};

function CommunityForm({ community, pending, onSubmit, onCancel }) {
    const isCreate = !community;
    const [form, setForm] = useState(() => toCommunityForm(community));
    const setField = (field, value) => setForm((previous) => ({ ...previous, [field]: value }));
    const prefix = isCreate ? "new-community" : `community-${community.id}`;

    return (
        <form
            className={styles.Form}
            onSubmit={async (event) => {
                event.preventDefault();
                if (await onSubmit(form)) onCancel();
            }}
        >
            {isCreate && (
                <>
                    <label htmlFor={`${prefix}-slug`}>รหัสชุมชน (slug)</label>
                    <input id={`${prefix}-slug`} value={form.slug} maxLength={80} placeholder="hmong-nan-khun-sathan" onChange={(event) => setField("slug", event.target.value)} disabled={pending} required />
                </>
            )}
            <label htmlFor={`${prefix}-name-th`}>ชื่อ (ไทย)</label>
            <input id={`${prefix}-name-th`} value={form.nameTh} maxLength={255} onChange={(event) => setField("nameTh", event.target.value)} disabled={pending} required />
            <label htmlFor={`${prefix}-name-en`}>ชื่อ (อังกฤษ)</label>
            <input id={`${prefix}-name-en`} value={form.nameEn} maxLength={255} onChange={(event) => setField("nameEn", event.target.value)} disabled={pending} required />
            <label htmlFor={`${prefix}-type`}>ประเภท</label>
            <select id={`${prefix}-type`} value={form.type} onChange={(event) => setField("type", event.target.value)} disabled={pending}>
                <option value="community">ชุมชน</option>
                <option value="group">กลุ่ม</option>
            </select>
            <label htmlFor={`${prefix}-region`}>ภูมิภาค</label>
            <select id={`${prefix}-region`} value={form.region} onChange={(event) => setField("region", event.target.value)} disabled={pending}>
                <option value="">ไม่ระบุ</option>
                {COMMUNITY_REGIONS.map((region) => (
                    <option key={region} value={region}>{REGION_LABELS[region]}</option>
                ))}
            </select>
            <label htmlFor={`${prefix}-province`}>จังหวัด</label>
            <input id={`${prefix}-province`} value={form.province} maxLength={100} onChange={(event) => setField("province", event.target.value)} disabled={pending} />
            <div className={styles.FormActions}>
                <button type="button" onClick={onCancel} disabled={pending}>ยกเลิก</button>
                <button type="submit" className={styles.Primary} disabled={pending}>
                    {pending ? "กำลังบันทึก..." : isCreate ? "สร้างชุมชน" : "บันทึก"}
                </button>
            </div>
        </form>
    );
}

/**
 * Community administration for admins: every community, archived ones included, with active head counts.
 *
 * Props: the result of useCommunityAdmin(true) — communities, status, error, pending, reload,
 * create(form), update(communityId, form), setArchived(communityId, archived). The page owns that state
 * so its community picker and this panel show the same list.
 */
export default function CommunityAdminPanel({ communities, status, error, pending, reload, create, update, setArchived }) {
    const [creating, setCreating] = useState(false);
    const [editingId, setEditingId] = useState(null);

    const toggleArchive = async (community) => {
        const archiving = community.status === "active";
        const question = archiving
            ? `เก็บถาวร "${community.name.th}"? ชุมชนจะไม่แสดงบน Glocal และรับสินค้า กิจกรรม หรือสมาชิกใหม่ไม่ได้`
            : `กู้คืน "${community.name.th}" ให้กลับมาใช้งาน?`;
        if (window.confirm(question)) await setArchived(community.id, archiving);
    };

    return (
        <section className={styles.Panel} aria-labelledby="community-admin-title">
            <div className={styles.Header}>
                <h2 id="community-admin-title">ชุมชนทั้งหมด</h2>
                <div className={styles.HeaderActions}>
                    <button type="button" onClick={reload} disabled={status === "loading" || pending}>รีเฟรช</button>
                    <button type="button" className={styles.Primary} onClick={() => setCreating(true)} disabled={creating || pending}>
                        เพิ่มชุมชน
                    </button>
                </div>
            </div>

            {error && <p className={styles.Error} role="alert">{error}</p>}
            {creating && <CommunityForm community={null} pending={pending} onSubmit={create} onCancel={() => setCreating(false)} />}
            {status === "loading" && <p role="status">กำลังโหลดรายชื่อชุมชน...</p>}

            <ul className={styles.Communities}>
                {communities.map((community) => (
                    <li key={community.id} className={styles.Community}>
                        <div className={styles.Summary}>
                            <div>
                                <strong>{community.name.th}</strong>
                                <span className={styles.Muted}> / {community.name.en}</span>
                                <div className={styles.Muted}>{community.slug}{community.province ? ` · ${community.province}` : ""}</div>
                            </div>
                            <div className={styles.Badges}>
                                <span className={community.status === "archived" ? styles.Archived : undefined}>
                                    {community.status === "archived" ? "เก็บถาวร" : "ใช้งาน"}
                                </span>
                                <span>หัวหน้าที่ใช้งานอยู่ {community.activeHeadCount ?? 0} คน</span>
                                {community.status === "active" && !community.activeHeadCount && (
                                    <span className={styles.Warning}>ไม่มีหัวหน้าที่ใช้งานอยู่</span>
                                )}
                            </div>
                            <div className={styles.Actions}>
                                <button type="button" onClick={() => setEditingId(editingId === community.id ? null : community.id)} disabled={pending}>
                                    แก้ไข
                                </button>
                                <button type="button" onClick={() => toggleArchive(community)} disabled={pending}>
                                    {community.status === "active" ? "เก็บถาวร" : "กู้คืน"}
                                </button>
                            </div>
                        </div>
                        {editingId === community.id && (
                            <CommunityForm
                                community={community}
                                pending={pending}
                                onSubmit={(form) => update(community.id, form)}
                                onCancel={() => setEditingId(null)}
                            />
                        )}
                    </li>
                ))}
            </ul>
        </section>
    );
}
