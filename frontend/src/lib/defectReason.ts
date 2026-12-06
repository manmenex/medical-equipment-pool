// D41: the reason a device is received/marked defective. One string, at most
// 500 characters, built from quick-pick chips plus optional free text. No HN or
// patient name may be entered (the field says so).
export const DEFECT_REASON_MAX = 500;
export const DEFECT_REASON_SEPARATOR = "; ";

export const DEFECT_REASON_CHIPS = [
  "จอแตก/หน้าจอเสีย",
  "สายชาร์จขาด/เสีย",
  "Pole Clamp หัก",
  "เปิดไม่ติด/แบตเสีย",
  "Alarm/Error",
  "อื่นๆ",
] as const;

export function reasonSegments(value: string): string[] {
  return value
    .split(DEFECT_REASON_SEPARATOR.trim())
    .map((s) => s.trim())
    .filter(Boolean);
}

export function hasReasonChip(value: string, chip: string): boolean {
  return reasonSegments(value).includes(chip);
}

/** Adds the chip as a segment, or removes it when already present. */
export function toggleReasonChip(value: string, chip: string): string {
  const segs = reasonSegments(value);
  const next = segs.includes(chip) ? segs.filter((s) => s !== chip) : [...segs, chip];
  return next.join(DEFECT_REASON_SEPARATOR);
}

/** Thai error text when the reason is missing or too long, else null. */
export function defectReasonError(value: string | null | undefined): string | null {
  const v = (value ?? "").trim();
  if (!v) return "กรุณาระบุเหตุผลที่เสีย";
  if (v.length > DEFECT_REASON_MAX) return `เหตุผลยาวเกิน ${DEFECT_REASON_MAX} ตัวอักษร`;
  return null;
}
