import { CollapsibleSection } from "@/components/CollapsibleSection";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { canManageExportKeys, useAuth } from "@/hooks/useAuth";
import { createExportKey, listExportKeys, revokeExportKey } from "@/services/exportKeys";
import { ModalBackdrop } from "@/components/ModalBackdrop";

/** Admin-only. The full key lives only in component state (never storage,
 *  never the query cache) and is cleared when the modal closes. */
function ExportKeysInner() {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [scopeHn, setScopeHn] = useState(false);
  const [scopeKeying, setScopeKeying] = useState(false);
  const [scopeNsmartSync, setScopeNsmartSync] = useState(false);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const keys = useQuery({ queryKey: ["export-keys"], queryFn: listExportKeys, retry: false });

  const create = useMutation({
    mutationFn: async () => {
      // Only the key string escapes the mutation; it is not left in mutation data.
      const created = await createExportKey(name.trim(), scopeHn, scopeKeying, scopeNsmartSync);
      setNewKey(created.key);
    },
    gcTime: 0,
    onSuccess: () => {
      setName("");
      setScopeHn(false);
      setScopeKeying(false);
      setScopeNsmartSync(false);
      setError(null);
      void qc.invalidateQueries({ queryKey: ["export-keys"] });
    },
    onError: () => setError("สร้างคีย์ไม่สำเร็จ"),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => revokeExportKey(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["export-keys"] }),
    onError: () => setError("เพิกถอนคีย์ไม่สำเร็จ"),
  });

  function closeModal() {
    setNewKey(null);
    setCopied(false);
  }
  async function copy() {
    if (!newKey) return;
    try {
      await navigator.clipboard.writeText(newKey);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <CollapsibleSection id="export-keys" title="คีย์สำหรับระบบภายนอก (Export API)" hint="สร้างและเพิกถอนคีย์สำหรับระบบภายนอก">

      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) create.mutate();
        }}
      >
        <label className="text-xs" htmlFor="export-key-name">
          ชื่อคีย์
        </label>
        <input
          id="export-key-name"
          value={name}
          maxLength={100}
          onChange={(e) => setName(e.target.value)}
          className="rounded-lg border border-[var(--border)] bg-transparent px-2 py-1 text-sm"
        />
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={scopeHn} onChange={(e) => setScopeHn(e.target.checked)} />
          <span>อนุญาตส่ง HN (ใช้ได้เฉพาะพอร์ต HN บนเครื่องเดียวกัน)</span>
        </label>
        {scopeHn && (
          <p className="text-xs text-status-repair">
            คำเตือน: คีย์นี้เข้าถึง HN ของผู้ป่วยได้ ใช้กับเครื่องที่ได้รับอนุญาตเท่านั้น และห้ามเผยแพร่
          </p>
        )}
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={scopeKeying} onChange={(e) => setScopeKeying(e.target.checked)} />
          <span>อนุญาตรายงานสถานะการคีย์ N Smart กลับมา (keying_report)</span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={scopeNsmartSync} onChange={(e) => setScopeNsmartSync(e.target.checked)} />
          <span>อนุญาตตัวเชื่อม N Smart ส่งทะเบียนเครื่องทั้งโรงพยาบาล (nsmart_sync)</span>
        </label>
        <button
          type="submit"
          disabled={!name.trim() || create.isPending}
          className="self-start rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm disabled:opacity-50"
        >
          สร้างคีย์
        </button>
      </form>

      {error && (
        <p role="alert" className="text-xs text-status-repair">
          {error}
        </p>
      )}

      <ul className="flex flex-col gap-2">
        {(keys.data ?? []).map((k) => (
          <li key={k.id} className="flex items-center justify-between gap-2 text-sm">
            <div>
              <span className="font-medium">{k.name}</span>
              {k.scope_hn && (
                <span className="ml-2 rounded-full bg-status-repair px-2 py-0.5 text-xs text-white">HN</span>
              )}
              {k.scope_keying_report && (
                <span className="ml-2 rounded-full bg-emerald-600 px-2 py-0.5 text-xs text-white">keying</span>
              )}
              {k.scope_nsmart_sync && (
                <span className="ml-2 rounded-full bg-sky-700 px-2 py-0.5 text-xs text-white">nsmart_sync</span>
              )}
              <div className="text-xs text-[var(--text-muted)]">
                {k.key_prefix}… · สร้างเมื่อ {new Date(k.created_at).toLocaleDateString("th-TH")}
                {k.revoked_at ? " · เพิกถอนแล้ว" : ""}
              </div>
            </div>
            {!k.revoked_at && (
              <button
                type="button"
                className="rounded-lg border border-[var(--border)] px-2 py-1 text-xs"
                onClick={() => {
                  if (window.confirm(`เพิกถอนคีย์ "${k.name}" ? ไม่สามารถกู้คืนได้`)) revoke.mutate(k.id);
                }}
              >
                เพิกถอน
              </button>
            )}
          </li>
        ))}
      </ul>

      {newKey && (
        <ModalBackdrop role="dialog" aria-modal="true" aria-label="คีย์ใหม่">
          <div className="surface flex w-full max-w-md flex-col gap-3 rounded-xl border p-4">
            <code data-testid="new-export-key" className="break-all rounded bg-black/10 p-2 text-xs">
              {newKey}
            </code>
            <p className="text-sm">คัดลอกไปใส่ไฟล์ app_api_key.txt ของ NsmartReserve — ระบบจะไม่แสดงอีก ห้ามส่งทางแชต</p>
            <div className="flex gap-2">
              <button type="button" onClick={copy} className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm">
                {copied ? "คัดลอกแล้ว" : "คัดลอก"}
              </button>
              <button type="button" onClick={closeModal} className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm">
                ปิด
              </button>
            </div>
          </div>
        </ModalBackdrop>
      )}
    </CollapsibleSection>
  );
}

export function ExportKeysSection() {
  const { user } = useAuth();
  if (!canManageExportKeys(user)) return null;
  return <ExportKeysInner />;
}
