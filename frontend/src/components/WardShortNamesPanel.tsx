import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { apiErrorMessage } from "@/services/api";
import { listWardShortNames, saveWardShortName, type WardShortName } from "@/services/masterData";

const KEY = ["ward-short-names"];

function Row({ ward, onSaved }: { ward: WardShortName; onSaved: () => void }) {
  const [value, setValue] = useState(ward.short_name ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = value.trim() !== (ward.short_name ?? "");

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      setValue((await saveWardShortName(ward.ward_id, value.trim() || null)).short_name ?? "");
      onSaved();
    } catch (err) {
      setError(apiErrorMessage(err, "บันทึกชื่อย่อไม่สำเร็จ"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <li className="px-4 py-2 text-sm">
      <form onSubmit={(e) => void save(e)} className="flex flex-wrap items-center gap-2">
        <span className="min-w-[10rem] flex-1">{ward.ward_name}</span>
        <input
          aria-label={`ชื่อย่อ ${ward.ward_name}`}
          placeholder="ชื่อย่อ"
          maxLength={20}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="min-h-11 w-36 rounded-lg border border-[var(--border)] bg-transparent px-3"
        />
        <button
          type="submit"
          aria-label={`บันทึกชื่อย่อ ${ward.ward_name}`}
          disabled={!changed || saving}
          className="min-h-11 rounded-lg bg-status-borrowed px-3 text-xs font-medium text-white disabled:opacity-40"
        >
          {saving ? "กำลังบันทึก..." : "บันทึก"}
        </button>
      </form>
      {error && (
        <p role="alert" className="mt-1 text-xs text-status-repair">
          {error}
        </p>
      )}
    </li>
  );
}

/** D66: short names printed on the dispatch/receipt forms when the full ward name does not fit. */
export function WardShortNamesPanel() {
  const queryClient = useQueryClient();
  const { data, isError } = useQuery({ queryKey: KEY, queryFn: listWardShortNames });
  const [showAll, setShowAll] = useState(false);
  if (isError && !data) return <p role="alert" className="text-sm text-status-repair">โหลดรายชื่อหอผู้ป่วยไม่สำเร็จ</p>;
  if (!data) return <p className="text-sm text-[var(--text-muted)]">กำลังโหลด...</p>;

  // A ward that fits needs nothing, but a short name set earlier stays visible.
  const long = data.filter((w) => !w.fits || w.short_name);
  const rows = showAll ? data : long;
  return (
    <section className="flex flex-col gap-3" aria-label="ชื่อย่อหอผู้ป่วยในฟอร์ม">
      <p className="text-sm text-[var(--text-muted)]">
        ใช้ในฟอร์มจ่าย/รับคืนที่พิมพ์ เฉพาะหอผู้ป่วยที่ชื่อเต็มยาวเกินช่อง ถ้าไม่ใส่ชื่อย่อ ระบบจะย่อตัวอักษรเล็กน้อย และตัดท้ายด้วย … ถ้ายังยาวเกิน
        ส่วน Excel หน้าจอ และข้อความ LINE ใช้ชื่อเต็มเสมอ
      </p>
      {rows.length === 0 ? (
        <p className="text-sm">ชื่อหอผู้ป่วยทุกแห่งพอดีช่องแล้ว</p>
      ) : (
        <ul className="surface divide-y divide-[var(--border)] rounded-xl border">
          {rows.map((w) => (
            <Row key={w.ward_id} ward={w} onSaved={() => void queryClient.invalidateQueries({ queryKey: KEY })} />
          ))}
        </ul>
      )}
      <button type="button" onClick={() => setShowAll((v) => !v)} className="min-h-11 self-start text-sm underline">
        {showAll ? "แสดงเฉพาะชื่อที่ยาวเกินช่อง" : `แสดงทั้งหมด (${data.length})`}
      </button>
    </section>
  );
}
