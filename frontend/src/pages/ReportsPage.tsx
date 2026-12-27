import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";

import { canMarkEquipmentDefective, useAuth } from "@/hooks/useAuth";
import { DailyExcelPanel, ShiftFormsPanel } from "@/components/DailyReportPanel";
import { api } from "@/services/api";
import { fetchBorrowTrend } from "@/services/dashboard";
import { DEFAULT_GRACE_MINUTES, MAX_GRACE_MINUTES } from "@/services/dailyReport";
import { BarChart, Bar, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

type CardKey = "forms" | "daily" | "raw";
interface CardDef {
  key: CardKey;
  icon: string;
  title: string;
  desc: string;
}

const cardClass =
  "surface flex w-full items-start gap-3 rounded-xl border border-[var(--border)] p-3 text-left";
const buttonClass = "rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-medium";

function InfoTip({ text }: { text: string }) {
  return (
    <span
      role="img"
      aria-label={text}
      title={text}
      className="ml-1 inline-flex h-5 w-5 cursor-help items-center justify-center rounded-full border border-[var(--border)] text-xs"
    >
      ⓘ
    </span>
  );
}

function CardBody({ icon, title, desc }: { icon: string; title: string; desc: string }) {
  return (
    <>
      <span aria-hidden="true" className="text-2xl leading-none">
        {icon}
      </span>
      <span className="flex min-w-0 flex-col gap-1">
        <span className="text-base font-semibold">{title}</span>
        <span className="text-sm opacity-70">{desc}</span>
      </span>
    </>
  );
}

function HistoryItem({ to, title, desc }: { to: string; title: string; desc: string }) {
  return (
    <Link to={to} className="surface flex flex-col gap-1 rounded-lg border border-[var(--border)] p-2.5">
      <span className="text-sm font-medium">{title}</span>
      <span className="text-xs opacity-70">{desc}</span>
    </Link>
  );
}

const CARDS: CardDef[] = [
  { key: "forms", icon: "🖨️", title: "พิมพ์ฟอร์มประจำกะ", desc: "ใบส่ง/ใบรับเครื่องหน้าตาเหมือนฟอร์มกระดาษเดิม" },
  { key: "daily", icon: "📊", title: "รายงานประจำวัน (Excel)", desc: "ตารางส่ง-รับ และ Stand By ต่อ Ward ของ 2 กะ" },
];
const RAW_CARD: CardDef = {
  key: "raw",
  icon: "📤",
  title: "ส่งออกข้อมูลดิบ",
  desc: "รายการเบิก/รับทั้งหมดในช่วงเวลา สำหรับวิเคราะห์ต่อ",
};

export function ReportsPage() {
  const { user } = useAuth();
  const [range, setRange] = useState(30);
  const [open, setOpen] = useState<CardKey | null>(null);
  const [grace, setGrace] = useState(String(DEFAULT_GRACE_MINUTES));
  const { data: trend } = useQuery({
    queryKey: ["reports", "trend", range],
    queryFn: () => fetchBorrowTrend(range),
  });

  const graceNumber = Number(grace);
  const graceValid =
    grace.trim() !== "" && Number.isInteger(graceNumber) && graceNumber >= 0 && graceNumber <= MAX_GRACE_MINUTES;

  const download = async (format: "xlsx" | "csv") => {
    // The selected range ("N วันล่าสุด") is sent as Bangkok calendar dates,
    // today inclusive, so the file matches what the owner is looking at.
    const fmt = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(d);
    const now = new Date();
    const from = new Date(now.getTime() - (range - 1) * 86_400_000);
    const resp = await api.get("/reports/export", {
      params: { format, date_from: fmt(from), date_to: fmt(now) },
      responseType: "blob",
    });
    const url = URL.createObjectURL(resp.data as Blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `dispatch_report.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const toggle = (key: CardKey) => setOpen((cur) => (cur === key ? null : key));
  const panels: Record<CardKey, ReactNode> = {
    forms: <ShiftFormsPanel grace={graceNumber} graceValid={graceValid} />,
    daily: <DailyExcelPanel grace={graceNumber} graceValid={graceValid} />,
    raw: (
      <section className="surface rounded-xl border p-4" aria-label="ส่งออกข้อมูลดิบ">
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm">
            ช่วงเวลา
            <select
              value={range}
              onChange={(e) => setRange(Number(e.target.value))}
              className="rounded-lg border border-[var(--border)] bg-transparent px-3 py-2 text-sm"
            >
              <option value={7}>7 วันล่าสุด</option>
              <option value={30}>30 วันล่าสุด</option>
              <option value={90}>90 วันล่าสุด</option>
            </select>
          </label>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => download("xlsx")} className={buttonClass}>
              ส่งออก Excel
            </button>
            <button onClick={() => download("csv")} className={buttonClass}>
              ส่งออก CSV
            </button>
          </div>
        </div>
      </section>
    ),
  };

  const renderCard = (c: CardDef) => (
    <button key={c.key} type="button" className={cardClass} aria-expanded={open === c.key} onClick={() => toggle(c.key)}>
      <CardBody icon={c.icon} title={c.title} desc={c.desc} />
    </button>
  );

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-lg font-semibold">รายงาน</h1>

      <section aria-labelledby="common-tasks-title" className="flex flex-col gap-3">
        <h2 id="common-tasks-title" className="text-base font-semibold">
          งานที่ใช้บ่อย
        </h2>
        <div className="grid max-w-4xl grid-cols-1 gap-2 sm:grid-cols-2">
          {CARDS.map(renderCard)}
          <Link to="/reports/outstanding" className={cardClass}>
            <CardBody icon="⏰" title="เครื่องค้างนาน" desc="เครื่องที่อยู่ Ward นานเกินกำหนด" />
          </Link>
          {canMarkEquipmentDefective(user) && (
            <Link to="/reports/defective" className={cardClass}>
              <CardBody icon="🛠️" title="เครื่องชำรุด" desc="เครื่องที่ไม่พร้อมใช้งานอยู่ตอนนี้ พร้อมการรับคืนที่แจ้งชำรุด" />
            </Link>
          )}
          {canMarkEquipmentDefective(user) && (
            <Link to="/reports/nsmart-mismatches" className={cardClass}>
              <CardBody icon="🔀" title="ไม่ตรงกับ N Smart" desc="รายการที่สถานะใน N Smart ไม่ตรงกับระบบนี้ (ข้อมูลจากเครื่องมือคีย์ N Smart)" />
            </Link>
          )}
          {/* D51/D52 (PM/CAL PR3): entry to the PM/CAL module (read-only, every role). */}
          <Link to="/pmcal" className={cardClass}>
            <CardBody icon="🧪" title="PM / CAL" desc="แผนและผลงาน PM / Calibration จาก N Smart (อ่านอย่างเดียว)" />
          </Link>
          {renderCard(RAW_CARD)}
        </div>
        {open && panels[open]}

        <details className="rounded-lg border border-[var(--border)] p-3">
          <summary className="cursor-pointer text-sm font-medium">ตัวเลือกขั้นสูง</summary>
          <div className="mt-3 flex flex-col gap-1">
            <label className="flex flex-col gap-1 text-sm">
              <span>
                เผื่อเวลา (นาที)
                <InfoTip text="เวลาที่เผื่อให้รายการที่บันทึกช้ากว่าเวลาเปลี่ยนกะเล็กน้อย ให้ยังนับอยู่ในกะเดิม ใช้กับรายงานประจำวันและฟอร์มประจำกะ" />
              </span>
              <input
                type="number"
                min={0}
                max={MAX_GRACE_MINUTES}
                step={1}
                value={grace}
                onChange={(e) => setGrace(e.target.value)}
                aria-invalid={!graceValid}
                className="w-28 rounded-lg border border-[var(--border)] bg-transparent px-3 py-2 text-sm"
              />
            </label>
            <p className="text-xs opacity-70">
              ปกติไม่ต้องแก้ (ค่าเริ่มต้น {DEFAULT_GRACE_MINUTES} นาที) ใส่ 0 เพื่อตัดกะตามเวลาจริงเป๊ะ
            </p>
          </div>
        </details>
      </section>

      <section aria-labelledby="history-title" className="flex flex-col gap-3">
        <h2 id="history-title" className="text-base font-semibold">
          ดูข้อมูลย้อนหลัง
        </h2>
        <div className="grid max-w-4xl grid-cols-1 gap-2 sm:grid-cols-2">
          <HistoryItem to="/reports/receive" title="รายงานการรับคืน" desc="ดูรายการเครื่องที่รับคืนเข้าคลัง" />
          <HistoryItem to="/reports/issue" title="รายงานการเบิก" desc="ดูรายการเครื่องที่เบิกไปแต่ละ Ward" />
          <HistoryItem
            to="/reports/equipment-verify-checklist"
            title="รายการตรวจสอบเครื่องมือ"
            desc="รายการตรวจเช็กเครื่องมือก่อนส่งหรือหลังรับ"
          />
        </div>
        <div className="surface rounded-xl border p-4">
          <div className="mb-1 text-sm font-medium">ความถี่การเบิก</div>
          <p className="mb-3 text-xs opacity-70">
            กราฟจำนวนการเบิกต่อวัน ตามช่วงเวลาที่เลือกใน ส่งออกข้อมูลดิบ ({range} วันล่าสุด)
          </p>
          <ResponsiveContainer width="100%" height={280}>
            <BarChart data={trend ?? []}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
              <XAxis dataKey="date" tick={{ fontSize: 11 }} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
              <Tooltip />
              <Bar dataKey="count" fill="#2563EB" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>
    </div>
  );
}
