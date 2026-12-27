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

const formButtonClass = "min-h-11 rounded-lg border border-[var(--border)] px-3 text-sm disabled:opacity-50";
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
  const shiftLabel = shiftOptions.find(([value]) => value === shift)?.[1];

  return (
    <section className="surface rounded-xl border p-4" aria-label="พิมพ์ฟอร์มประจำกะ">
      <label className="flex w-fit flex-col gap-1 text-xs">
        วันที่ (ฟอร์มประจำกะ)
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
      </label>

      <div role="group" aria-labelledby="shift-summary-title" className="mt-4">
        <h3 id="shift-summary-title" className="text-sm font-semibold">
          สรุปจบกะ <span className="text-xs font-normal opacity-70">(ไม่ต้องเลือกกะ)</span>
        </h3>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <button className={summaryButtonClass} disabled={!canRun} onClick={() => run("summary", summary)}>
            สรุปรวมยอด
            <span className="block text-xs font-normal">Excel 2 กะ (คืนก่อนหน้า + กลางวัน)</span>
            <span className="block text-xs font-normal">และพิมพ์ใบส่ง/ใบรับกะกลางวัน</span>
          </button>
          <button className={nightButtonClass} disabled={!canRun} onClick={() => run("night", night)}>
            สรุปกะกลางคืน
            <span className="block text-xs font-normal">พิมพ์ใบส่ง/ใบรับกะกลางคืน</span>
            <span className="block text-xs font-normal">20:00 ของวันที่เลือก ถึง 08:00 วันถัดไป</span>
          </button>
        </div>
      </div>

      <div role="group" aria-labelledby="single-form-title" className="mt-4 border-t border-[var(--border)] pt-3">
        <h3 id="single-form-title" className="text-sm font-semibold">
          พิมพ์แยกใบ <span className="text-xs font-normal opacity-70">(เลือกกะก่อน)</span>
        </h3>
        <fieldset className="mt-2">
          <legend className="sr-only">กะ</legend>
          <div className="flex flex-wrap gap-3">
            {shiftOptions.map(([value, label]) => (
              <label key={value} className="flex min-h-11 items-center gap-1 text-sm">
                <input type="radio" name="daily-form-shift" value={value} checked={shift === value} onChange={() => setShift(value)} />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="mt-1 flex flex-wrap gap-2">
          <button className={formButtonClass} disabled={!canRun} onClick={() => run("dispatch", form("dispatch"))}>
            พิมพ์ใบส่ง {shiftLabel}
          </button>
          <button className={formButtonClass} disabled={!canRun} onClick={() => run("receipt", form("receipt"))}>
            พิมพ์ใบรับ {shiftLabel}
          </button>
        </div>
      </div>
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
