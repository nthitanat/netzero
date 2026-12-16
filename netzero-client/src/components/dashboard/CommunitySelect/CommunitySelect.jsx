import React from "react";
import styles from "./CommunitySelect.module.scss";
import useCommunityChoices from "./useCommunityChoices";

/**
 * Community selector for the product and event forms. The parent owns the label and value.
 *
 * Props:
 * - id (string, required): the select's id, for the parent's label.
 * - purpose ('product' | 'event', required): which communities are offered (utils/communityAccess communityChoices).
 * - value (string, required): '' for no community, otherwise the community id as a string.
 * - onChange (function, required): called with the new value in the same form.
 * - current (object | null): the record's current community ref; always offered.
 * - allowNone (boolean, default false): offers "ไม่ระบุชุมชน".
 * - disabled (boolean, default false), className (string): passed to the select.
 */
export default function CommunitySelect({
    id,
    purpose,
    value,
    onChange,
    current = null,
    allowNone = false,
    disabled = false,
    className = ""
}) {
    const { options, status } = useCommunityChoices({ purpose, current });

    return (
        <>
            <select
                id={id}
                className={className}
                value={value}
                onChange={(event) => onChange(event.target.value)}
                disabled={disabled || status === "loading"}
            >
                {(allowNone || value === "") && (
                    <option value="" disabled={!allowNone}>
                        {allowNone ? "ไม่ระบุชุมชน" : "เลือกชุมชน"}
                    </option>
                )}
                {options.map((option) => (
                    <option key={option.id} value={String(option.id)}>
                        {option.nameTh}
                    </option>
                ))}
            </select>
            {status === "failed" && (
                <p className={styles.Hint} role="status">ไม่สามารถโหลดรายชื่อชุมชนได้ กรุณาลองใหม่อีกครั้ง</p>
            )}
            {status === "ready" && options.length === 0 && !allowNone && (
                <p className={styles.Hint}>คุณยังไม่ได้เป็นหัวหน้าของชุมชนใด</p>
            )}
        </>
    );
}
