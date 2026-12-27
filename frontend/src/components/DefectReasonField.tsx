import { useId } from "react";

import { DEFECT_REASON_CHIPS, DEFECT_REASON_MAX, hasReasonChip, toggleReasonChip } from "@/lib/defectReason";

/**
 * D41: reason a device is defective (required) or a closing note (optional).
 * Quick-pick chips write their label into the single text value; the operator
 * may add free text. The hint forbids HN / patient name.
 */
export function DefectReasonField({
  value,
  onChange,
  label = "เหตุผลที่เสีย",
  required = true,
  showChips = true,
}: {
  value: string;
  onChange: (v: string) => void;
  label?: string;
  required?: boolean;
  showChips?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1" data-testid="defect-reason-field">
      <label className="text-xs text-[var(--text-muted)]" htmlFor={id}>
        {label} {required ? <span className="text-status-repair">*</span> : <span>(ไม่บังคับ)</span>}
      </label>
      {showChips && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="เหตุผลที่พบบ่อย">
          {DEFECT_REASON_CHIPS.map((chip) => {
            const on = hasReasonChip(value, chip);
            return (
              <button
                key={chip}
                type="button"
                aria-pressed={on}
                onClick={() => onChange(toggleReasonChip(value, chip))}
                className={`min-h-9 rounded-full border px-3 py-1 text-xs ${on ? "border-status-repair bg-status-repair/10" : "border-[var(--border)]"}`}
              >
                {chip}
              </button>
            );
          })}
        </div>
      )}
      <textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={2}
        maxLength={DEFECT_REASON_MAX}
        placeholder="พิมพ์เพิ่มเติมได้"
        className="w-full rounded-lg border border-[var(--border)] bg-transparent px-3 py-2 text-sm"
      />
      <p className="flex justify-between text-xs text-[var(--text-muted)]">
        <span>ห้ามใส่ HN/ชื่อผู้ป่วย</span>
        <span>
          {value.length}/{DEFECT_REASON_MAX}
        </span>
      </p>
    </div>
  );
}
