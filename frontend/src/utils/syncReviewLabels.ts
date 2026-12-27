export const DISMISS_REASON_LABELS: Record<string, string> = {
  already_recorded: "บันทึกไว้แล้ว",
  duplicate_physical_entry: "บันทึกซ้ำจากการกรอกหลายครั้ง",
  not_real: "ไม่ใช่รายการจริง",
  handled_elsewhere: "ดำเนินการด้วยวิธีอื่นแล้ว",
};

export const OP_TYPE_LABELS: Record<string, string> = {
  dispatch: "เบิก",
  receipt: "รับคืน",
};

export function opTypeLabel(t: string): string {
  return OP_TYPE_LABELS[t] ?? t;
}

const RESULT_CODE_LABELS: Record<string, string> = {
  OP_TOO_OLD: "รายการเกิดขึ้นนานเกิน 7 วันก่อนส่งถึงระบบ ต้องให้เจ้าหน้าที่ยืนยันเวลาก่อนบันทึก",
  EQUIPMENT_NOT_AVAILABLE: "อุปกรณ์ไม่อยู่ในสถานะที่เบิกได้ในขณะที่ส่งรายการ",
  DISPATCH_STATUS_WARNING: "เครื่องนี้ถูกจ่ายไปแล้วโดยยังไม่บันทึกรับคืน หรือถูกแจ้งเสีย ในขณะที่ส่งรายการ ต้องให้เจ้าหน้าที่ตรวจสอบและยืนยัน",
  DISPATCH_WARNING_STALE: "สถานะการจ่ายเครื่องเปลี่ยนไปหลังแสดงคำเตือน ต้องให้เจ้าหน้าที่ตรวจสอบอีกครั้ง",
  EQUIPMENT_STATUS_CHANGED: "สถานะเครื่องเปลี่ยนไประหว่างบันทึก ต้องให้เจ้าหน้าที่ตรวจสอบอีกครั้ง",
  TRANSACTION_CLOSED_BY_REDISPATCH: "รายการนี้ถูกปิดเพราะมีการจ่ายเครื่องใหม่แล้ว",
  EQUIPMENT_NOT_FOUND: "ไม่พบอุปกรณ์ในระบบ",
  TRANSACTION_NOT_FOUND: "ไม่พบรายการเบิกที่อ้างถึง",
  TRANSACTION_ALREADY_RETURNED: "รายการเบิกนี้มีการรับคืนแล้ว",
  RECEIPT_RACE_LOST: "มีการรับคืนรายการนี้พร้อมกันจากอีกที่หนึ่ง",
  DEPENDENCY_MISSING: "ไม่พบรายการเบิกที่รายการรับคืนนี้อ้างถึงในระบบ",
  FORBIDDEN: "ผู้บันทึกไม่มีสิทธิ์ในขณะที่ส่งรายการ (ผู้ดูแลระบบเท่านั้นที่ตรวจสอบได้)",
};

export function resultCodeLabel(code: string | null): string {
  if (!code) return "รอการตรวจสอบ";
  return RESULT_CODE_LABELS[code] ?? "ไม่สามารถบันทึกรายการได้ ต้องให้เจ้าหน้าที่ตรวจสอบ";
}

// Short Thai labels for badges and the stats card. The raw code is shown
// beside them (small grey text / tooltip); unknown codes fall back to the code.
const RESULT_CODE_SHORT_LABELS: Record<string, string> = {
  OP_TOO_OLD: "ส่งช้าเกินกำหนด",
  EQUIPMENT_NOT_AVAILABLE: "เครื่องไม่อยู่ในคลังตอนเบิก",
  DISPATCH_STATUS_WARNING: "เบิกเครื่องที่มีคำเตือนสถานะ",
  DISPATCH_WARNING_STALE: "คำเตือนสถานะเปลี่ยนไปแล้ว",
  EQUIPMENT_STATUS_CHANGED: "สถานะเครื่องเปลี่ยนระหว่างบันทึก",
  TRANSACTION_CLOSED_BY_REDISPATCH: "ถูกปิดเพราะเบิกเครื่องใหม่",
  EQUIPMENT_NOT_FOUND: "ไม่พบเครื่องในระบบ",
  TRANSACTION_NOT_FOUND: "ไม่พบรายการเบิกที่อ้างถึง",
  TRANSACTION_ALREADY_RETURNED: "รับคืนซ้ำ (รับคืนไปแล้ว)",
  RECEIPT_RACE_LOST: "รับคืนพร้อมกันจากอีกที่หนึ่ง",
  DEPENDENCY_MISSING: "ไม่พบรายการเบิกที่รับคืนอ้างถึง",
  FORBIDDEN: "ผู้บันทึกไม่มีสิทธิ์ตอนส่งรายการ",
};

export function resultCodeShortLabel(code: string): string {
  return RESULT_CODE_SHORT_LABELS[code] ?? code;
}

// ---- bulk reopen window (Bangkok local time, UTC+7, no DST) ----
export type ReopenWindow = "1h" | "today" | "7d" | "all";

export const REOPEN_WINDOW_LABELS: Record<ReopenWindow, string> = {
  "1h": "ปิดใน 1 ชั่วโมง",
  today: "ปิดวันนี้",
  "7d": "ปิดใน 7 วัน",
  all: "ทั้งหมด",
};

const BANGKOK_OFFSET_MS = 7 * 3600 * 1000;

/** Start of the Bangkok calendar day containing `d`, as a UTC instant. */
export function bangkokDayStart(d: Date): Date {
  const local = d.getTime() + BANGKOK_OFFSET_MS;
  return new Date(Math.floor(local / 86_400_000) * 86_400_000 - BANGKOK_OFFSET_MS);
}

/** `YYYY-MM-DD` (Bangkok date) -> ISO instant of that day's local midnight. */
export function bangkokDateToIso(date: string): string | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return undefined;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]) - BANGKOK_OFFSET_MS).toISOString();
}

/** ISO `since` for the backend, or undefined for "all". */
export function sinceForWindow(w: ReopenWindow, now: Date): string | undefined {
  if (w === "all") return undefined;
  if (w === "1h") return new Date(now.getTime() - 3600_000).toISOString();
  if (w === "7d") return new Date(now.getTime() - 7 * 86_400_000).toISOString();
  return bangkokDayStart(now).toISOString();
}

export function dismissedMetaLine(name: string | null | undefined, time: string, reason: string | null): string {
  const label = reason ? (DISMISS_REASON_LABELS[reason] ?? reason) : "-";
  return `ปิดโดย ${name ?? "-"} · ${time} · ${label}`;
}
