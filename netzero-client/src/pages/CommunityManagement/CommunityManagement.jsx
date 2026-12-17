import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import styles from "./CommunityManagement.module.scss";
import useCommunityManagement from "./useCommunityManagement";
import { FloatingNavBar, GoogleIcon, OrganicDecoration } from "../../components/common";
import CommunityMembersPanel from "../../components/community/CommunityMembersPanel/CommunityMembersPanel";
import CommunityProfilePanel from "../../components/community/CommunityProfilePanel/CommunityProfilePanel";
import CommunityAdminPanel from "../../components/community/CommunityAdminPanel/CommunityAdminPanel";
import useCommunityAdmin from "../../components/community/CommunityAdminPanel/useCommunityAdmin";
import { useAuth } from "../../contexts/AuthContext";
import { canManageCommunities, isAdmin, resolveAccess } from "../../utils/communityAccess";

export default function CommunityManagement() {
    const navigate = useNavigate();
    const { user, memberships, membershipStatus, isLoading } = useAuth();
    const admin = isAdmin(user);
    const adminState = useCommunityAdmin(admin);
    const { options, status, selectedId, select } = useCommunityManagement({
        adminCommunities: adminState.communities,
        adminStatus: adminState.status
    });
    const [activeTab, setActiveTab] = useState("members");
    const canManage = canManageCommunities(user, memberships);
    const access = resolveAccess({ allowed: canManage, user, membershipStatus, authLoading: isLoading });
    const tabs = [["members", "สมาชิก"], ["page", "หน้าชุมชน"], ...(admin ? [["communities", "ชุมชนทั้งหมด"]] : [])];
    const selected = options.find((option) => option.id === selectedId);

    if (access !== "allowed") {
        return (
            <div className={styles.Container}>
                <div className={styles.UnauthorizedContainer}>
                    {access === "checking" ? (
                        <p role="status">กำลังตรวจสอบสิทธิ์การเข้าใช้...</p>
                    ) : (
                        <>
                            <GoogleIcon iconType="warning" size="large" />
                            <h2>ไม่สามารถเข้าถึงได้</h2>
                            <p>คุณต้องเป็นหัวหน้าชุมชนหรือผู้ดูแลระบบ เพื่อเข้าใช้หน้านี้</p>
                            <button className={styles.BackButton} onClick={() => navigate("/")}>
                                กลับสู่หน้าหลัก
                            </button>
                        </>
                    )}
                </div>
                <FloatingNavBar onNavigate={(path) => navigate(path)} theme="seller" />
            </div>
        );
    }

    return (
        <div className={styles.Container}>
            <OrganicDecoration className={styles.BackgroundDecoration} />
            <div className={styles.Header}>
                <h1 className={styles.Title}>จัดการชุมชน</h1>
                <p className={styles.Subtitle}>สมาชิกและข้อมูลที่แสดงบน Glocal</p>
            </div>

            {canManage && (
                <div className={styles.TabContainer}>
                    <div className={styles.TabButtons} role="tablist">
                        {tabs.map(([id, label]) => (
                            <button
                                key={id}
                                type="button"
                                role="tab"
                                aria-selected={activeTab === id}
                                className={`${styles.TabButton} ${activeTab === id ? styles.Active : ""}`}
                                onClick={() => setActiveTab(id)}
                            >
                                {label}
                            </button>
                        ))}
                    </div>
                </div>
            )}

            <div className={styles.Content}>
                {admin && activeTab === "communities" ? (
                    <CommunityAdminPanel {...adminState} />
                ) : (
                    <>
                    <div className={styles.Picker}>
                        <label htmlFor="managed-community">ชุมชน</label>
                        <select
                            id="managed-community"
                            value={selectedId ?? ""}
                            onChange={(event) => select(event.target.value)}
                            disabled={status !== "ready" || options.length === 0}
                        >
                            {options.map((option) => (
                                <option key={option.id} value={option.id}>
                                    {option.nameTh}{option.status === "archived" ? " (เก็บถาวร)" : ""}
                                </option>
                            ))}
                        </select>
                        {status === "loading" && <span role="status">กำลังโหลด...</span>}
                        {status === "failed" && <span role="alert">ไม่สามารถโหลดรายชื่อชุมชนได้</span>}
                    </div>
                    {activeTab === "page" ? (
                        <CommunityProfilePanel communityId={selectedId} communityName={selected?.nameTh || ""} />
                    ) : (
                        <CommunityMembersPanel communityId={selectedId} communityName={selected?.nameTh || ""} />
                    )}
                    </>
                )}
            </div>

            <FloatingNavBar onNavigate={(path) => navigate(path)} theme="seller" />
        </div>
    );
}
