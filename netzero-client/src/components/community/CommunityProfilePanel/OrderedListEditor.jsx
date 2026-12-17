import React from "react";
import styles from "./CommunityProfilePanel.module.scss";

/**
 * A list whose items can be moved up and down and removed. It owns no data: the caller renders each item,
 * performs the move (typically a reorder request with the new id order) and the removal (after confirming).
 *
 * Props:
 * - items (array, required): in display order
 * - renderItem (function, required): (item, index) => node
 * - onMove (function, required): (fromIndex, toIndex)
 * - onRemove (function, required): (item, index)
 * - getKey (function): item => stable key; defaults to item.id
 * - itemLabel (string): names the item in button labels, e.g. "ช่วงเวลา" gives "ย้ายช่วงเวลา 1 ขึ้น"
 * - disabled (boolean): a change is pending; disables the buttons
 */
export default function OrderedListEditor({ items, renderItem, onMove, onRemove, getKey = (item) => item.id, itemLabel = "รายการ", disabled = false }) {
    return (
        <ul className={styles.OrderedList}>
            {items.map((item, index) => (
                <li key={getKey(item)} className={styles.OrderedItem}>
                    <div className={styles.OrderedBody}>{renderItem(item, index)}</div>
                    <div className={styles.OrderedActions}>
                        <button type="button" aria-label={`ย้าย${itemLabel} ${index + 1} ขึ้น`} disabled={disabled || index === 0} onClick={() => onMove(index, index - 1)}>
                            ขึ้น
                        </button>
                        <button type="button" aria-label={`ย้าย${itemLabel} ${index + 1} ลง`} disabled={disabled || index === items.length - 1} onClick={() => onMove(index, index + 1)}>
                            ลง
                        </button>
                        <button type="button" className={styles.Danger} aria-label={`ลบ${itemLabel} ${index + 1}`} disabled={disabled} onClick={() => onRemove(item, index)}>
                            ลบ
                        </button>
                    </div>
                </li>
            ))}
        </ul>
    );
}
