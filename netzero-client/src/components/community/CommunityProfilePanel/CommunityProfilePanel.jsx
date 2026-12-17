import React, { useState } from "react";
import styles from "./CommunityProfilePanel.module.scss";
import useCommunityProfile from "./useCommunityProfile";
import ProfileForm, { PairFields } from "./ProfileForm";
import ImageManager, { ImageSlot } from "./ImageManager";
import OrderedListEditor from "./OrderedListEditor";
import GlocalSettings from "./GlocalSettings";
import { useAuth } from "../../../contexts/AuthContext";
import { isAdmin } from "../../../utils/communityAccess";

const LINK_KINDS = [
    ["website", "เว็บไซต์ (Website)"], ["facebook", "Facebook"], ["instagram", "Instagram"], ["line", "LINE"], ["line_oa", "LINE Official Account"],
    ["youtube", "YouTube"], ["tiktok", "TikTok"], ["phone", "โทรศัพท์ (Phone)"], ["email", "อีเมล (Email)"],
    ["learn_more", "เรียนรู้เพิ่มเติม (Learn more)"], ["other", "อื่น ๆ (Other)"]
];
const PRIVATE_BY_DEFAULT = ["phone", "email"];
const emptyPair = () => ({ th: "", en: "" });
const trimPair = (pair) => ({ th: pair.th.trim(), en: pair.en.trim() });

/** Timeline item fields: period, title, description. `item` is null for a new item. */
function TimelineForm({ item, pending, onSubmit, children }) {
    const [form, setForm] = useState(() => ({
        periodLabel: item?.periodLabel ?? "", title: item?.title ?? emptyPair(), description: item?.description ?? emptyPair()
    }));
    const prefix = `timeline-${item?.id ?? "new"}`;
    const [formError, setFormError] = useState(null);
    const submit = async (event) => {
        event.preventDefault();
        if (!form.periodLabel.trim() || !form.title.th.trim()) {
            setFormError("ต้องระบุช่วงเวลาและหัวข้อภาษาไทย");
            return;
        }
        setFormError(null);
        if (await onSubmit({ periodLabel: form.periodLabel.trim(), title: trimPair(form.title), description: trimPair(form.description) }) && !item) {
            setForm({ periodLabel: "", title: emptyPair(), description: emptyPair() });
        }
    };
    return (
        <form className={styles.Form} onSubmit={submit} aria-label={item ? `ช่วงเวลา ${item.periodLabel}` : "เพิ่มช่วงเวลา"}>
            <div className={styles.Grid}>
                <label htmlFor={`${prefix}-period`}>ช่วงเวลา</label>
                <input id={`${prefix}-period`} value={form.periodLabel} maxLength={40} disabled={pending} onChange={(event) => setForm({ ...form, periodLabel: event.target.value })} />
                <PairFields idPrefix={`${prefix}-title`} label="หัวข้อ" value={form.title} maxLength={255} disabled={pending} onChange={(title) => setForm({ ...form, title })} />
                <PairFields idPrefix={`${prefix}-description`} label="รายละเอียด" value={form.description} multiline disabled={pending} onChange={(description) => setForm({ ...form, description })} />
            </div>
            {formError && <p className={styles.Error} role="alert">{formError}</p>}
            {children}
            <div className={styles.FormActions}>
                <button type="submit" className={styles.Primary} disabled={pending}>{item ? "บันทึกช่วงเวลา" : "เพิ่ม"}</button>
            </div>
        </form>
    );
}

/** Video fields: YouTube link or id (new videos), title. `video` is null for a new video. */
function VideoForm({ video, pending, onSubmit, children }) {
    const [url, setUrl] = useState("");
    const [title, setTitle] = useState(video?.title ?? emptyPair());
    const [formError, setFormError] = useState(null);
    const prefix = `video-${video?.id ?? "new"}`;
    const submit = async (event) => {
        event.preventDefault();
        if ((!video && !url.trim()) || !title.th.trim()) {
            setFormError(video ? "ต้องระบุชื่อวิดีโอภาษาไทย" : "ต้องระบุลิงก์ YouTube และชื่อวิดีโอภาษาไทย");
            return;
        }
        setFormError(null);
        const body = { title: trimPair(title) };
        if (url.trim()) body.url = url.trim();
        if (await onSubmit(body) && !video) {
            setUrl("");
            setTitle(emptyPair());
        }
    };
    return (
        <form className={styles.Form} onSubmit={submit} aria-label={video ? `วิดีโอ ${video.videoKey}` : "เพิ่มวิดีโอ"}>
            {video && (
                <p className={styles.Muted}>
                    <a href={`https://www.youtube.com/watch?v=${video.videoKey}`} target="_blank" rel="noopener noreferrer">{`youtube.com/watch?v=${video.videoKey}`}</a>
                </p>
            )}
            <div className={styles.Grid}>
                <label htmlFor={`${prefix}-url`}>{video ? "เปลี่ยนลิงก์ YouTube หรือรหัสวิดีโอ" : "ลิงก์ YouTube หรือรหัสวิดีโอ"}</label>
                <input id={`${prefix}-url`} value={url} maxLength={500} disabled={pending} onChange={(event) => setUrl(event.target.value)} />
                <PairFields idPrefix={`${prefix}-title`} label="ชื่อวิดีโอ" value={title} maxLength={255} disabled={pending} onChange={setTitle} />
            </div>
            {formError && <p className={styles.Error} role="alert">{formError}</p>}
            {children}
            <div className={styles.FormActions}>
                <button type="submit" className={styles.Primary} disabled={pending}>{video ? "บันทึกวิดีโอ" : "เพิ่ม"}</button>
            </div>
        </form>
    );
}

/** Link fields: kind, value, labels and the public switch (phone and email start private). `link` is null for a new link. */
function LinkForm({ link, pending, onSubmit }) {
    const [form, setForm] = useState(() => ({
        kind: link?.kind ?? "website", value: link?.value ?? "", label: link?.label ?? emptyPair(), isPublic: link ? link.isPublic : true
    }));
    const [formError, setFormError] = useState(null);
    const prefix = `link-${link?.id ?? "new"}`;
    const changeKind = (kind) =>
        setForm((previous) => ({ ...previous, kind, isPublic: link ? previous.isPublic : !PRIVATE_BY_DEFAULT.includes(kind) }));
    const submit = async (event) => {
        event.preventDefault();
        if (!form.value.trim()) {
            setFormError("ต้องระบุค่าของลิงก์");
            return;
        }
        setFormError(null);
        const saved = await onSubmit({ kind: form.kind, value: form.value.trim(), label: trimPair(form.label), isPublic: form.isPublic });
        if (saved && !link) setForm({ kind: "website", value: "", label: emptyPair(), isPublic: true });
    };
    return (
        <form className={styles.Form} onSubmit={submit} aria-label={link ? `ลิงก์ ${link.kind} ${link.value}` : "เพิ่มลิงก์"}>
            <div className={styles.Grid}>
                <label htmlFor={`${prefix}-kind`}>ประเภท</label>
                <select id={`${prefix}-kind`} value={form.kind} disabled={pending} onChange={(event) => changeKind(event.target.value)}>
                    {LINK_KINDS.map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
                </select>
                <label htmlFor={`${prefix}-value`}>ค่า (ลิงก์ เบอร์ หรืออีเมล)</label>
                <input id={`${prefix}-value`} value={form.value} maxLength={500} disabled={pending} onChange={(event) => setForm({ ...form, value: event.target.value })} />
                <PairFields idPrefix={`${prefix}-label`} label="ป้ายชื่อ" value={form.label} maxLength={100} disabled={pending} onChange={(label) => setForm({ ...form, label })} />
            </div>
            <label className={styles.Checkbox}>
                <input type="checkbox" checked={form.isPublic} disabled={pending} onChange={(event) => setForm({ ...form, isPublic: event.target.checked })} />
                แสดงต่อสาธารณะ
            </label>
            {formError && <p className={styles.Error} role="alert">{formError}</p>}
            <div className={styles.FormActions}>
                <button type="submit" className={styles.Primary} disabled={pending}>{link ? "บันทึกลิงก์" : "เพิ่ม"}</button>
            </div>
        </form>
    );
}

/** An ordered list (timeline, videos or links) with its add form. A move sends the full id order the server expects. */
function ListSection({ title, items, itemLabel, actions, pending, onRemove, renderItem, addForm, emptyText }) {
    const handleMove = (from, to) => {
        const ids = items.map((item) => item.id);
        ids.splice(to, 0, ids.splice(from, 1)[0]);
        actions.reorder(ids);
    };
    return (
        <div>
            <h3 className={styles.SectionTitle}>{title}</h3>
            {items.length === 0 ? (
                <p className={styles.Muted}>{emptyText}</p>
            ) : (
                <OrderedListEditor items={items} itemLabel={itemLabel} disabled={pending} onMove={handleMove} onRemove={onRemove} renderItem={renderItem} />
            )}
            {addForm}
        </div>
    );
}

const TABS = [
    ["profile", "ข้อมูลหน้า (Profile)"], ["images", "รูปภาพ (Images)"], ["timeline", "ไทม์ไลน์ (Timeline)"],
    ["videos", "วิดีโอ (Videos)"], ["links", "ลิงก์ (Links)"]
];

/**
 * The Glocal page of one community, for its heads and admins: profile text, images, timeline, videos and links, and for
 * admins its Glocal publishing settings. The server decides every right (an archived community refuses heads, publishing is
 * admin-only and needs a tagline, a story and a cover); its refusals are shown as they come.
 *
 * Props:
 * - communityId (number | null, required): the selected community
 * - communityName (string): shown in the heading
 */
export default function CommunityProfilePanel({ communityId, communityName = "" }) {
    const { user } = useAuth();
    const admin = isAdmin(user);
    const { data, status, error, notice, pending, conflict, reload, saveProfile, saveGlocalSettings, timeline, videos, links, images } =
        useCommunityProfile(communityId);
    const [tab, setTab] = useState("profile");
    const activeTab = tab === "glocal" && !admin ? "profile" : tab;

    if (!communityId) return null;

    const confirmed = (message, action) => {
        if (window.confirm(message)) action();
    };
    const tabs = admin ? [...TABS, ["glocal", "Glocal"]] : TABS;

    return (
        <section className={styles.Panel} aria-labelledby="community-profile-title">
            <div className={styles.Header}>
                <h2 id="community-profile-title">หน้าชุมชน{communityName ? ` — ${communityName}` : ""}</h2>
                <button type="button" onClick={reload} disabled={status === "loading" || pending}>รีเฟรช</button>
            </div>

            {data?.community.status === "archived" && (
                <p className={styles.Notice} role="status">ชุมชนนี้ถูกเก็บถาวร: หัวหน้าชุมชนแก้ไขหน้านี้ไม่ได้ ผู้ดูแลระบบยังบันทึกได้</p>
            )}
            {error && <p className={styles.Error} role="alert">{error}</p>}
            {notice && !error && <p className={styles.Notice} role="status">{notice}</p>}
            {status === "loading" && <p role="status">กำลังโหลดหน้าชุมชน...</p>}

            {data && (
                <>
                    <div className={styles.SubTabs} role="tablist">
                        {tabs.map(([id, label]) => (
                            <button key={id} type="button" role="tab" aria-selected={activeTab === id}
                                className={activeTab === id ? styles.ActiveTab : undefined} onClick={() => setTab(id)}>
                                {label}
                            </button>
                        ))}
                    </div>

                    {/* Kept mounted (hidden) so unsaved text survives a switch of sub-tab. */}
                    <div hidden={activeTab !== "profile"}>
                        <ProfileForm profile={data.profile} pending={pending} conflict={conflict} onSave={saveProfile} />
                    </div>

                    {activeTab === "images" && (
                        <ImageManager
                            cover={data.cover}
                            gallery={data.gallery}
                            pending={pending}
                            images={images}
                            onRemoveImage={(image) => confirmed(
                                image.role === "cover" ? "ลบรูปปก? หน้าที่เผยแพร่ต้องมีรูปปก" : "ลบรูปนี้ออกจากแกลเลอรี?",
                                () => images.remove(image.id)
                            )}
                        />
                    )}

                    {activeTab === "timeline" && (
                        <ListSection
                            title="ไทม์ไลน์ (Timeline)" items={data.timeline} itemLabel="ช่วงเวลา" actions={timeline} pending={pending}
                            emptyText="ยังไม่มีช่วงเวลา"
                            onRemove={(item) => confirmed(`ลบช่วงเวลา ${item.periodLabel}?`, () => timeline.remove(item.id))}
                            renderItem={(item) => (
                                <TimelineForm item={item} pending={pending} onSubmit={(body) => timeline.update(item.id, body)}>
                                    <ImageSlot image={item.image} label="รูปช่วงเวลา" id={`timeline-${item.id}-image`} pending={pending}
                                        onUpload={(file) => images.uploadTimelineImage(item.id, file)} onRemove={() => images.removeTimelineImage(item.id)} />
                                </TimelineForm>
                            )}
                            addForm={<><h4 className={styles.SectionTitle}>เพิ่มช่วงเวลา</h4><TimelineForm item={null} pending={pending} onSubmit={timeline.create} /></>}
                        />
                    )}

                    {activeTab === "videos" && (
                        <ListSection
                            title="วิดีโอ (Videos)" items={data.videos} itemLabel="วิดีโอ" actions={videos} pending={pending}
                            emptyText="ยังไม่มีวิดีโอ"
                            onRemove={(video) => confirmed(`ลบวิดีโอ ${video.title.th || video.videoKey}?`, () => videos.remove(video.id))}
                            renderItem={(video) => (
                                <VideoForm video={video} pending={pending} onSubmit={(body) => videos.update(video.id, body)}>
                                    <ImageSlot image={video.thumbnail} label="รูปปกวิดีโอ" id={`video-${video.id}-thumbnail`} pending={pending}
                                        onUpload={(file) => images.uploadVideoThumbnail(video.id, file)} onRemove={() => images.removeVideoThumbnail(video.id)} />
                                    <p className={styles.Muted}>ไม่ได้ใส่รูปปก: Glocal ใช้รูปตัวอย่างจาก YouTube</p>
                                </VideoForm>
                            )}
                            addForm={<><h4 className={styles.SectionTitle}>เพิ่มวิดีโอ</h4><VideoForm video={null} pending={pending} onSubmit={videos.create} /></>}
                        />
                    )}

                    {activeTab === "links" && (
                        <ListSection
                            title="ลิงก์ (Links)" items={data.links} itemLabel="ลิงก์" actions={links} pending={pending}
                            emptyText="ยังไม่มีลิงก์"
                            onRemove={(link) => confirmed(`ลบลิงก์ ${link.value}?`, () => links.remove(link.id))}
                            renderItem={(link) => <LinkForm link={link} pending={pending} onSubmit={(body) => links.update(link.id, body)} />}
                            addForm={<><h4 className={styles.SectionTitle}>เพิ่มลิงก์</h4><LinkForm link={null} pending={pending} onSubmit={links.create} /></>}
                        />
                    )}

                    {activeTab === "glocal" && (
                        <GlocalSettings
                            key={`${data.profile.glocalStatus}-${data.profile.isFeatured}-${data.profile.glocalOrder}`}
                            profile={data.profile}
                            pending={pending}
                            onSave={saveGlocalSettings}
                        />
                    )}
                </>
            )}
        </section>
    );
}
