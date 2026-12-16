import React from "react";
import { useNavigate } from "react-router-dom";
import styles from "./CommunityManagement.module.scss";
import useCommunityManagement from "./useCommunityManagement";
import { FloatingNavBar, GoogleIcon, OrganicDecoration } from "../../components/common";
import CommunityMembersPanel from "../../components/community/CommunityMembersPanel/CommunityMembersPanel";
import { useAuth } from "../../contexts/AuthContext";
import { canManageCommunities, resolveAccess } from "../../utils/communityAccess";

export default function CommunityManagement() {
    const navigate = useNavigate();
    const { user, memberships, membershipStatus } = useAuth();
    const { options, status, selectedId, select } = useCommunityManagement();
    const access = resolveAccess({ allowed: canManageCommunities(user, memberships), user, membershipStatus });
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

            <div className={styles.Content}>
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
                <CommunityMembersPanel communityId={selectedId} communityName={selected?.nameTh || ""} />
            </div>

            <FloatingNavBar onNavigate={(path) => navigate(path)} theme="seller" />
        </div>
    );
}
