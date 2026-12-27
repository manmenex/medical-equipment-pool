import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { CollapsibleSection } from "@/components/CollapsibleSection";
import { apiErrorMessage } from "@/services/api";
import {
  defaultPasskeyLabel,
  deletePasskey,
  fetchPasskeyStatus,
  listPasskeys,
  passkeysSupported,
  registerPasskey,
} from "@/services/passkeys";

/** D48: "สแกนหน้า/ลายนิ้วมือ" -- register this device and manage own passkeys.
 *  Rendered only when the browser supports passkeys, the page is https and the
 *  server reports passkeys enabled. */
export function PasskeySettings() {
  const supported = passkeysSupported();
  const qc = useQueryClient();
  const enabled = useQuery({ queryKey: ["passkey-status"], queryFn: fetchPasskeyStatus, enabled: supported, retry: false });
  const show = supported && enabled.data === true;
  const list = useQuery({ queryKey: ["passkeys"], queryFn: listPasskeys, enabled: show, retry: false });

  const [adding, setAdding] = useState(false);
  const [password, setPassword] = useState("");
  const [label, setLabel] = useState(() => defaultPasskeyLabel());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!show) return null;

  const register = async () => {
    setPending(true);
    setError(null);
    try {
      await registerPasskey(password, label.trim() || defaultPasskeyLabel());
      setPassword("");
      setAdding(false);
      await qc.invalidateQueries({ queryKey: ["passkeys"] });
    } catch (err) {
      setError(apiErrorMessage(err, "ลงทะเบียนไม่สำเร็จ"));
    } finally {
      setPending(false);
    }
  };

  const remove = async (id: string) => {
    setError(null);
    try {
      await deletePasskey(id);
      await qc.invalidateQueries({ queryKey: ["passkeys"] });
    } catch (err) {
      setError(apiErrorMessage(err, "ลบไม่สำเร็จ"));
    }
  };

  return (
    <CollapsibleSection id="passkeys" title="สแกนหน้า/ลายนิ้วมือ" hint="เข้าสู่ระบบโดยไม่ต้องพิมพ์รหัสผ่าน">
      <ul className="flex flex-col gap-1 text-sm">
        {(list.data ?? []).map((p) => (
          <li key={p.id} className="flex items-center justify-between gap-2">
            <span>
              {p.label}
              <span className="ml-2 text-xs text-[var(--text-muted)]">
                {p.last_used_at ? `ใช้ล่าสุด ${new Date(p.last_used_at).toLocaleDateString("th-TH")}` : "ยังไม่เคยใช้"}
              </span>
            </span>
            <button
              onClick={() => remove(p.id)}
              aria-label={`ลบ ${p.label}`}
              className="rounded-lg border border-[var(--border)] px-2 py-1 text-xs"
            >
              ลบ
            </button>
          </li>
        ))}
        {list.data && list.data.length === 0 && (
          <li className="text-[var(--text-muted)]">ยังไม่ได้เปิดใช้บนเครื่องใด</li>
        )}
      </ul>
      {!adding ? (
        <button
          onClick={() => setAdding(true)}
          className="inline-block self-start rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm"
        >
          เปิดใช้สแกนหน้า/ลายนิ้วมือบนเครื่องนี้
        </button>
      ) : (
        <div className="flex flex-col gap-2 text-sm">
          <label htmlFor="passkey-label">ชื่อเครื่อง</label>
          <input
            id="passkey-label"
            value={label}
            maxLength={100}
            onChange={(e) => setLabel(e.target.value)}
            className="rounded-lg border border-[var(--border)] bg-transparent px-3 py-2"
          />
          <label htmlFor="passkey-password">ยืนยันรหัสผ่านปัจจุบัน</label>
          <input
            id="passkey-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="rounded-lg border border-[var(--border)] bg-transparent px-3 py-2"
          />
          <div className="flex gap-2">
            <button onClick={() => setAdding(false)} className="surface rounded-lg border px-3 py-1.5">
              ยกเลิก
            </button>
            <button
              onClick={register}
              disabled={pending || password === ""}
              className="rounded-lg bg-status-borrowed px-3 py-1.5 text-white disabled:opacity-60"
            >
              ลงทะเบียน
            </button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
    </CollapsibleSection>
  );
}
