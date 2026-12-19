import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { apiErrorMessage } from "@/services/api";
import { listCategories } from "@/services/masterData";
import {
  fetchLineLayout,
  previewLineLayout,
  resetLineLayout,
  saveLineLayout,
  type LayoutItem,
} from "@/services/standbyLineLayout";
import type { StandbyCutoff, StandbyField } from "@/services/standbySummary";

// D62: editor for the user's own LINE text layout of one cut-off.
interface Props {
  date: string;
  cutoff: StandbyCutoff;
  wards: StandbyField[];
  onClose: () => void;
}

type Row = LayoutItem & { _id: number };
let nextId = 1;
const withIds = (items: LayoutItem[]): Row[] => items.map((i) => ({ ...i, _id: nextId++ }) as Row);
const btn = "min-h-[36px] rounded-md border border-[var(--border)] px-2 py-1 text-xs disabled:opacity-40";
const inp = "min-w-0 flex-1 rounded-md border border-[var(--border)] bg-transparent px-2 py-1 text-sm";

export function LineLayoutEditor({ date, cutoff, wards, onClose }: Props) {
  const queryClient = useQueryClient();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [debounced, setDebounced] = useState<Row[] | null>(null);
  const [catId, setCatId] = useState("");
  const [measure, setMeasure] = useState<"available" | "out">("available");
  const [wardKey, setWardKey] = useState("");
  const [error, setError] = useState<string | null>(null);

  const loaded = useQuery({ queryKey: ["standby-layout", cutoff], queryFn: () => fetchLineLayout(cutoff), staleTime: 0 });
  const categories = useQuery({ queryKey: ["categories"], queryFn: listCategories, staleTime: 60_000 });
  useEffect(() => {
    if (loaded.data && rows === null) setRows(withIds(loaded.data.layout));
  }, [loaded.data, rows]);
  useEffect(() => {
    if (rows === null) return;
    const t = setTimeout(() => setDebounced(rows), 250);
    return () => clearTimeout(t);
  }, [rows]);

  const preview = useQuery({
    queryKey: ["standby-layout-preview", date, cutoff, JSON.stringify(debounced)],
    queryFn: () => previewLineLayout(date, cutoff, debounced as LayoutItem[]),
    enabled: debounced !== null,
    retry: false,
  });

  const done = async () => {
    await queryClient.invalidateQueries({ queryKey: ["standby-text"] });
    onClose();
  };
  const save = useMutation({
    mutationFn: () => saveLineLayout(cutoff, rows as LayoutItem[]),
    onSuccess: done,
    onError: (e) => setError(apiErrorMessage(e)),
  });
  const reset = useMutation({
    mutationFn: () => resetLineLayout(cutoff),
    onSuccess: done,
    onError: (e) => setError(apiErrorMessage(e)),
  });

  const catName = (id: string) => categories.data?.find((c) => c.id === id)?.name;
  const update = (id: number, patch: Partial<Row>) =>
    setRows((rs) => (rs ?? []).map((r) => (r._id === id ? ({ ...r, ...patch } as Row) : r)));
  const move = (i: number, d: -1 | 1) =>
    setRows((rs) => {
      const a = [...(rs ?? [])];
      const j = i + d;
      if (j < 0 || j >= a.length) return a;
      [a[i], a[j]] = [a[j], a[i]];
      return a;
    });
  const remove = (id: number) => setRows((rs) => (rs ?? []).filter((r) => r._id !== id));
  const add = (item: LayoutItem) => setRows((rs) => [...(rs ?? []), ...withIds([item])]);

  const describe = (r: Row): { name: string; flag: string | null; placeholder?: string } => {
    if (r.type === "builtin") return { name: r.default_label || r.key, flag: null, placeholder: r.default_label ?? "" };
    if (r.type === "ward") {
      const found = wards.find((w) => (r.ward_id ? w.ward_id === r.ward_id : w.key === r.ward_key));
      const name = found?.label ?? r.ward_key.replace(/^ward:/, "");
      return {
        name: `หอ: ${name}`,
        flag: r.ward_id && !found ? "ไม่พบหอนี้แล้ว (จะแสดง -)" : null,
        placeholder: r.default_label ?? name,
      };
    }
    if (r.type === "category") {
      const n = catName(r.category_id);
      const flag = categories.data && !n ? "ไม่พบประเภทเครื่องนี้แล้ว (จะแสดง -)" : null;
      return {
        name: `${n ?? "ประเภทเครื่อง"} (${r.measure === "available" ? "ว่างที่ศูนย์" : "ออกไปที่หอ"})`,
        flag,
        placeholder: n ?? "",
      };
    }
    return { name: "ข้อความ", flag: null };
  };

  const ready = rows !== null;
  const busy = save.isPending || reset.isPending;
  return (
    <div
      role="dialog"
      aria-label="ปรับรูปแบบข้อความ LINE"
      data-testid="line-layout-editor"
      className="mb-3 rounded-lg border border-[var(--border)] p-3"
    >
      <h3 className="mb-1 text-sm font-medium">ปรับรูปแบบข้อความ LINE ({cutoff === "night" ? "Night" : "Day"})</h3>
      <p className="mb-2 text-xs text-[var(--text-muted)]">
        ใช้กับบัญชีของคุณเท่านั้น เปลี่ยนเฉพาะข้อความ LINE (ไม่เปลี่ยนตารางหรือตัวเลข)
      </p>
      {loaded.isError && (
        <p role="alert" className="text-xs text-red-600">
          โหลดรูปแบบไม่สำเร็จ
        </p>
      )}
      <ol className="mb-3 flex max-h-[40vh] flex-col gap-1 overflow-y-auto" data-testid="layout-rows">
        {(rows ?? []).map((r, i) => {
          const d = r.type === "text" ? null : describe(r);
          return (
            <li key={r._id} data-testid="layout-row" className="flex flex-wrap items-center gap-1">
              <button type="button" className={btn} aria-label="เลื่อนขึ้น" disabled={i === 0} onClick={() => move(i, -1)}>
                ↑
              </button>
              <button
                type="button"
                className={btn}
                aria-label="เลื่อนลง"
                disabled={i === (rows?.length ?? 0) - 1}
                onClick={() => move(i, 1)}
              >
                ↓
              </button>
              <label className="flex items-center gap-1 text-xs">
                <input
                  type="checkbox"
                  checked={r.visible}
                  onChange={(e) => update(r._id, { visible: e.target.checked })}
                  aria-label="แสดงบรรทัดนี้"
                />
                แสดง
              </label>
              {r.type === "text" ? (
                <input
                  className={inp}
                  value={r.text}
                  maxLength={200}
                  placeholder="(บรรทัดว่าง)"
                  aria-label="ข้อความ"
                  onChange={(e) => update(r._id, { text: e.target.value })}
                />
              ) : (
                <>
                  <span className="w-40 shrink-0 break-words text-xs">{d!.name}</span>
                  {r.type === "builtin" && r.key === "date" ? (
                    <span className="flex-1 text-xs text-[var(--text-muted)]">วันที่</span>
                  ) : (
                    <input
                      className={inp}
                      value={r.label ?? ""}
                      maxLength={80}
                      placeholder={d!.placeholder}
                      aria-label={`ชื่อบรรทัด ${d!.name}`}
                      onChange={(e) => update(r._id, { label: e.target.value })}
                    />
                  )}
                  {r.type === "builtin" && r.key === "charger_clamp" && (
                    <input
                      className={inp}
                      value={r.label2 ?? ""}
                      maxLength={80}
                      placeholder="Clamp"
                      aria-label="ชื่อ Clamp"
                      onChange={(e) => update(r._id, { label2: e.target.value })}
                    />
                  )}
                </>
              )}
              {d?.flag && <span className="text-xs text-amber-600">{d.flag}</span>}
              {(r.type === "text" || r.type === "category" || r.type === "ward") && (
                <button type="button" className={btn} aria-label="ลบบรรทัด" onClick={() => remove(r._id)}>
                  ลบ
                </button>
              )}
            </li>
          );
        })}
      </ol>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button type="button" className={btn} disabled={!ready} onClick={() => add({ type: "text", text: "", visible: true })}>
          + เพิ่มข้อความ/บรรทัดว่าง
        </button>
        <select aria-label="ประเภทเครื่อง" value={catId} onChange={(e) => setCatId(e.target.value)} className={`${inp} flex-none`}>
          <option value="">เลือกประเภทเครื่อง</option>
          {(categories.data ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select
          aria-label="นับอะไร"
          value={measure}
          onChange={(e) => setMeasure(e.target.value as "available" | "out")}
          className={`${inp} flex-none`}
        >
          <option value="available">ว่างที่ศูนย์</option>
          <option value="out">ออกไปที่หอ</option>
        </select>
        <button
          type="button"
          className={btn}
          disabled={!ready || !catId}
          onClick={() => add({ type: "category", category_id: catId, measure, visible: true })}
        >
          + เพิ่มบรรทัดนับเครื่อง
        </button>
        <select aria-label="หอ" value={wardKey} onChange={(e) => setWardKey(e.target.value)} className={`${inp} flex-none`}>
          <option value="">เลือกหอ</option>
          {wards.map((w) => (
            <option key={w.key} value={w.key}>
              {w.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          className={btn}
          disabled={!ready || !wardKey}
          onClick={() => {
            const w = wards.find((x) => x.key === wardKey);
            if (w) add({ type: "ward", ward_key: w.key, ward_id: w.ward_id ?? null, label: null, visible: true });
          }}
        >
          + เพิ่มบรรทัดหอ
        </button>
      </div>
      <h4 className="mb-1 text-xs font-medium">ตัวอย่าง</h4>
      <pre data-testid="layout-preview" className="mb-3 whitespace-pre-wrap break-words rounded-lg border border-[var(--border)] p-2 text-sm">
        {preview.data ?? ""}
      </pre>
      {error && (
        <p role="alert" className="mb-2 text-xs text-red-600">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={`${btn} min-h-[44px] px-3 text-sm font-medium`} disabled={!ready || busy} onClick={() => save.mutate()}>
          บันทึก
        </button>
        <button type="button" className={`${btn} min-h-[44px] px-3 text-sm`} disabled={busy} onClick={() => reset.mutate()}>
          คืนค่าเริ่มต้น
        </button>
        <button type="button" className={`${btn} min-h-[44px] px-3 text-sm`} disabled={busy} onClick={onClose}>
          ปิด
        </button>
      </div>
    </div>
  );
}
