import { useState } from "react";

import {
  MAX_GRACE_MINUTES,
  downloadDailySummary,
  printDailyForm,
  type DailyFormKind,
  type DailyFormShift,
} from "@/services/dailyReport";
import { currentBusinessDate } from "@/utils/shift";

// Roadmap PR30: daily report actions on the Reports page. Report date D = the
// Night shift that started 20:00 on D-1 plus Day shift D (backend decides).
// The grace-minutes option lives in the page's "ตัวเลือกขั้นสูง" and is passed in.
export interface GraceProps {
  grace: number;
  graceValid: boolean;
}

const ghostButtonClass = "min-h-11 rounded-lg border border-[var(--border)] px-3 text-xs opacity-80 disabled:opacity-50";
const summaryButtonClass = "rounded-lg bg-status-borrowed px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";
const nightButtonClass = "rounded-lg bg-slate-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";
const buttonClass = "rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-medium disabled:opacity-50";
const inputClass = "rounded-lg border border-[var(--border)] bg-transparent px-3 py-2 text-sm";

function useRunner() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (key: string, action: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await action();
    } catch {
      setError("สร้างรายงานไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
    } finally {
      setBusy(null);
    }
  };
  return { busy, error, run };
}

function ErrorLine({ error, graceValid }: { error: string | null; graceValid: boolean }) {
  return (
    <>
      {!graceValid && (
        <p role="alert" className="mt-2 text-xs text-red-600">
          เผื่อเวลาต้องเป็นจำนวนเต็ม 0-{MAX_GRACE_MINUTES} นาที (แก้ได้ที่ ตัวเลือกขั้นสูง)
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-xs text-red-600">
          {error}
        </p>
      )}
    </>
  );
}

export function ShiftFormsPanel({ grace, graceValid }: GraceProps) {
  const [date, setDate] = useState(() => currentBusinessDate(new Date()));
  const [shift, setShift] = useState<DailyFormShift>("day");
  const { busy, error, run } = useRunner();
  const canRun = Boolean(date) && graceValid && busy === null;

  const form = (kind: DailyFormKind) => () => printDailyForm(date, kind, grace, shift);
  // "สรุปรวมยอด": the Day-shift forms plus the 2-shift workbook (as the pool's old tool).
  const summary = async () => {
    await downloadDailySummary(date, grace);
    await printDailyForm(date, "both", grace, "day");
  };
  const night = () => printDailyForm(date, "both", grace, "night");
  const shiftOptions: [DailyFormShift, string][] = [
    ["day", "กะกลางวัน"],
    ["night", "กะกลางคืน"],
    ["both", "ทั้งสองกะ"],
  ];

  return (
    <section className="surface rounded-xl border p-4" aria-label="พิมพ์ฟอร์มประจำกะ">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs">
          วันที่ (ฟอร์มประจำกะ)
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
        </label>
        <fieldset className="flex flex-col gap-1 text-xs">
          <legend className="mb-1">กะ</legend>
          <div className="flex flex-wrap gap-3">
            {shiftOptions.map(([value, label]) => (
              <label key={value} className="flex items-center gap-1 text-sm">
                <input type="radio" name="daily-form-shift" value={value} checked={shift === value} onChange={() => setShift(value)} />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button className={ghostButtonClass} disabled={!canRun} onClick={() => run("dispatch", form("dispatch"))}>
          พิมพ์ใบส่ง
        </button>
        <button className={ghostButtonClass} disabled={!canRun} onClick={() => run("receipt", form("receipt"))}>
          พิมพ์ใบรับ
        </button>
        <button className={summaryButtonClass} disabled={!canRun} onClick={() => run("summary", summary)}>
          สรุปรวมยอด
        </button>
        <button className={nightButtonClass} disabled={!canRun} onClick={() => run("night", night)}>
          สรุปกะกลางคืน
        </button>
      </div>
      <p className="mt-2 text-xs opacity-70">
        สรุปรวมยอด = ดาวน์โหลด Excel ของ 2 กะ พร้อมพิมพ์ใบส่ง/ใบรับกะกลางวัน · สรุปกะกลางคืน = พิมพ์ใบส่งและใบรับของกะกลางคืนที่เริ่ม 20:00 ของวันที่เลือก (ถึง 08:00 วันถัดไป)
      </p>
      <ErrorLine error={error} graceValid={graceValid} />
    </section>
  );
}

export function DailyExcelPanel({ grace, graceValid }: GraceProps) {
  const [date, setDate] = useState(() => currentBusinessDate(new Date()));
  const { busy, error, run } = useRunner();
  const canRun = Boolean(date) && graceValid && busy === null;

  return (
    <section className="surface rounded-xl border p-4" aria-label="รายงานประจำวัน (Excel)">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs">
          วันที่ (รายงานประจำวัน)
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
        </label>
        <button className={buttonClass} disabled={!canRun} onClick={() => run("xlsx", () => downloadDailySummary(date, grace))}>
          ดาวน์โหลด
        </button>
      </div>
      <p className="mt-2 text-xs opacity-70">กะกลางคืนก่อนหน้า (20:00) + กะกลางวัน 08:00-20:00</p>
      <ErrorLine error={error} graceValid={graceValid} />
    </section>
  );
}
