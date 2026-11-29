import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { CollapsibleSection } from "@/components/CollapsibleSection";

import { QUICK_PRESETS_KEY, useQuickPresets } from "@/hooks/useQuickPresets";
import { apiErrorMessage } from "@/services/api";
import { listWards } from "@/services/masterData";
import { MAX_PRESET_ITEMS, MAX_REASON_LENGTH, saveQuickPresets, type QuickPresets } from "@/services/quickPresets";

const btn = "min-h-11 min-w-11 rounded-md border border-[var(--border)] px-2 text-sm disabled:opacity-40";

function move<T>(list: T[], i: number, d: number): T[] {
  const j = i + d;
  if (j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

/** Ordered list editor: rows with up/down/remove plus an `adder` slot. */
function OrderedList({
  items,
  label,
  render,
  onChange,
}: {
  items: string[];
  label: string;
  render: (v: string) => string;
  onChange: (next: string[]) => void;
}) {
  if (items.length === 0) return <p className="text-xs text-[var(--text-muted)]">ยังไม่มีรายการ</p>;
  return (
    <ul className="flex flex-col gap-1.5" aria-label={label}>
      {items.map((v, i) => (
        <li key={v} className="flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-2 py-1">
          <span className="min-w-0 flex-1 truncate text-sm">{render(v)}</span>
          <button type="button" className={btn} aria-label={`เลื่อนขึ้น ${render(v)}`} disabled={i === 0} onClick={() => onChange(move(items, i, -1))}>
            ↑
          </button>
          <button type="button" className={btn} aria-label={`เลื่อนลง ${render(v)}`} disabled={i === items.length - 1} onClick={() => onChange(move(items, i, 1))}>
            ↓
          </button>
          <button type="button" className={btn} aria-label={`ลบ ${render(v)}`} onClick={() => onChange(items.filter((x) => x !== v))}>
            ✕
          </button>
        </li>
      ))}
    </ul>
  );
}

function useSave(section: keyof QuickPresets, onSaved?: () => void) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (value: string[]) => {
    setBusy(true);
    setError(null);
    try {
      const out = await saveQuickPresets({ [section]: value });
      qc.setQueryData(QUICK_PRESETS_KEY, out);
      onSaved?.();
    } catch (err) {
      setError(apiErrorMessage(err, "บันทึกไม่สำเร็จ"));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, save };
}

function Footer({ busy, error, dirty, onSave }: { busy: boolean; error: string | null; dirty: boolean; onSave: () => void }) {
  return (
    <>
      {error && (
        <p role="alert" className="text-sm text-status-repair">
          {error}
        </p>
      )}
      <button
        type="button"
        onClick={onSave}
        disabled={busy || !dirty}
        className="min-h-11 self-start rounded-lg bg-status-borrowed px-4 text-sm font-medium text-white disabled:opacity-40"
      >
        {busy ? "กำลังบันทึก..." : "บันทึก"}
      </button>
    </>
  );
}

export function QuickWardsEditor({ onSaved, onDraftChange }: { onSaved?: () => void; onDraftChange?: (draft: string[]) => void }) {
  const { wardIds } = useQuickPresets();
  const { data: wards } = useQuery({ queryKey: ["wards"], queryFn: listWards });
  const [draft, setDraft] = useState<string[]>(wardIds);
  const [pick, setPick] = useState("");
  const { busy, error, save } = useSave("ward_ids", onSaved);
  const key = wardIds.join(",");
  useEffect(() => setDraft(wardIds), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => onDraftChange?.(draft), [draft.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  const name = (id: string) => wards?.find((w) => w.id === id)?.name ?? id;
  const available = (wards ?? []).filter((w) => !draft.includes(w.id));
  const full = draft.length >= MAX_PRESET_ITEMS;
  return (
    <div className="flex flex-col gap-2">
      <OrderedList items={draft} label="หอผู้ป่วยด่วน" render={name} onChange={setDraft} />
      <div className="flex gap-2">
        <select
          aria-label="เลือกหอผู้ป่วยที่จะเพิ่ม"
          value={pick}
          onChange={(e) => setPick(e.target.value)}
          className="min-h-11 min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-transparent px-2 text-sm"
        >
          <option value="">เลือกหอผู้ป่วย</option>
          {available.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          className={btn}
          disabled={!pick || full}
          onClick={() => {
            setDraft([...draft, pick]);
            setPick("");
          }}
        >
          เพิ่ม
        </button>
      </div>
      <Footer busy={busy} error={error} dirty={draft.join(",") !== key} onSave={() => void save(draft)} />
    </div>
  );
}

export function CorrectionReasonsEditor({ onSaved, onDraftChange }: { onSaved?: () => void; onDraftChange?: (draft: string[]) => void }) {
  const { reasons } = useQuickPresets();
  const [draft, setDraft] = useState<string[]>(reasons);
  const [text, setText] = useState("");
  const { busy, error, save } = useSave("correction_reasons", onSaved);
  const key = reasons.join("\u0000");
  useEffect(() => setDraft(reasons), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => onDraftChange?.(draft), [draft.join("\u0000")]); // eslint-disable-line react-hooks/exhaustive-deps
  const t = text.trim();
  const canAdd = !!t && draft.length < MAX_PRESET_ITEMS && !draft.some((r) => r.toLowerCase() === t.toLowerCase());
  const add = () => {
    if (!canAdd) return;
    setDraft([...draft, t]);
    setText("");
  };
  return (
    <div className="flex flex-col gap-2">
      <OrderedList items={draft} label="เหตุผลการแก้ไขรายการ" render={(v) => v} onChange={setDraft} />
      <div className="flex gap-2">
        <input
          aria-label="เพิ่มเหตุผล"
          value={text}
          maxLength={MAX_REASON_LENGTH}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          className="min-h-11 min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-transparent px-3 text-sm"
        />
        <button type="button" className={btn} disabled={!canAdd} onClick={add}>
          เพิ่ม
        </button>
      </div>
      <Footer busy={busy} error={error} dirty={draft.join("\u0000") !== key} onSave={() => void save(draft)} />
    </div>
  );
}

/** Admin-only "+" button that opens an editor in a small dialog. */
export function PlusEditorButton({ label, title, children }: { label: string; title: string; children: (close: () => void) => React.ReactNode }) {
  const { canEdit } = useQuickPresets();
  const [open, setOpen] = useState(false);
  if (!canEdit) return null;
  return (
    <>
      <button type="button" aria-label={label} onClick={() => setOpen(true)} className="min-h-11 min-w-11 shrink-0 rounded-lg border border-[var(--border)] text-lg">
        +
      </button>
      {open && (
        <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center">
          <div className="surface flex max-h-[85vh] w-full max-w-md flex-col gap-3 overflow-auto rounded-xl border p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">{title}</h2>
              <button type="button" className={btn} aria-label="ปิด" onClick={() => setOpen(false)}>
                ✕
              </button>
            </div>
            {children(() => setOpen(false))}
          </div>
        </div>
      )}
    </>
  );
}

const mockBox = "flex min-h-8 items-center rounded-lg border border-[var(--border)] px-3 text-xs text-[var(--text-muted)]";
const mockChip = "rounded-full border border-[var(--border)] px-3 py-1 text-xs";

/** Non-interactive mock of the Borrow/Return ward search box, "+" and chip row. */
export function WardChipsPreview({ names }: { names: string[] }) {
  return (
    <div aria-label="ตัวอย่างหน้าเบิกจ่าย / รับคืน" role="group" className="pointer-events-none select-none rounded-lg border border-dashed border-[var(--border)] p-2">
      <div className="mb-1.5 text-[10px] text-[var(--text-muted)]">ตัวอย่างหน้าเบิกจ่าย / รับคืน</div>
      <div className="flex gap-2">
        <div className={`${mockBox} flex-1`}>ค้นหาหอผู้ป่วย</div>
        <div className="flex min-h-8 min-w-8 items-center justify-center rounded-lg border border-[var(--border)] text-base">+</div>
      </div>
      <ul aria-label="ตัวอย่างชิปหอผู้ป่วย" className="mt-1.5 flex flex-wrap gap-1.5">
        {names.map((n) => (
          <li key={n} className={mockChip}>
            {n}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Non-interactive mock of the reason chips in the correction dialog. */
export function ReasonChipsPreview({ reasons }: { reasons: string[] }) {
  return (
    <div aria-label="ตัวอย่างหน้าต่างแก้ไขรายการ" role="group" className="pointer-events-none select-none rounded-lg border border-dashed border-[var(--border)] p-2">
      <div className="mb-1.5 text-[10px] text-[var(--text-muted)]">ตัวอย่างหน้าต่างแก้ไขรายการ · เหตุผล *</div>
      <ul aria-label="ตัวอย่างชิปเหตุผล" className="flex flex-wrap gap-1.5">
        {reasons.map((r) => (
          <li key={r} className={mockChip}>
            {r}
          </li>
        ))}
        <li className="flex min-h-6 min-w-6 items-center justify-center rounded-lg border border-[var(--border)] text-sm">+</li>
      </ul>
    </div>
  );
}

export function QuickPresetsSection() {
  const { canEdit, wardIds, reasons } = useQuickPresets();
  const { data: wards } = useQuery({ queryKey: ["wards"], queryFn: listWards });
  const [wardDraft, setWardDraft] = useState<string[] | null>(null);
  const [reasonDraft, setReasonDraft] = useState<string[] | null>(null);
  if (!canEdit) return null;
  const name = (id: string) => wards?.find((w) => w.id === id)?.name ?? id;
  return (
    <CollapsibleSection id="quick-presets" title="ตัวเลือกด่วน" hint="หอผู้ป่วยด่วนและเหตุผลการแก้ไขรายการ">
      <div className="flex flex-col gap-2">
        <h3 className="text-xs font-medium text-[var(--text-muted)]">หอผู้ป่วยด่วน (เบิกจ่าย / รับคืน)</h3>
        <WardChipsPreview names={(wardDraft ?? wardIds).map(name)} />
        <QuickWardsEditor onDraftChange={setWardDraft} />
      </div>
      <div className="flex flex-col gap-2">
        <h3 className="text-xs font-medium text-[var(--text-muted)]">เหตุผลการแก้ไขรายการ</h3>
        <ReasonChipsPreview reasons={reasonDraft ?? reasons} />
        <CorrectionReasonsEditor onDraftChange={setReasonDraft} />
      </div>
    </CollapsibleSection>
  );
}
