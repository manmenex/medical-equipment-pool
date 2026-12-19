import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { roleLabel } from "@/hooks/useAuth";
import { apiErrorMessage } from "@/services/api";
import { createUser, listUsers, resetUserPassword, revokeUserSessions, updateUser } from "@/services/users";
import type { ManagedUser, PasswordResetResult } from "@/services/users";
import type { Role } from "@/types";
import { ModalBackdrop } from "@/components/ModalBackdrop";

const ROLES: Role[] = ["administrator", "equipment_pool_staff", "read_only"];
const INPUT = "rounded-lg border border-[var(--border)] bg-transparent px-3 py-2";

export function UsersPanel({ currentUserId }: { currentUserId?: string }) {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["users"], queryFn: listUsers });
  const [error, setError] = useState<string | null>(null);
  const [confirmUser, setConfirmUser] = useState<ManagedUser | null>(null);
  // Held only in component state while the dialog is open; cleared on close.
  const [tempResult, setTempResult] = useState<PasswordResetResult | null>(null);
  const [copied, setCopied] = useState(false);
  const [signOutUser, setSignOutUser] = useState<ManagedUser | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editError, setEditError] = useState<string | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["users"] });

  const patchMutation = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: { role_name?: Role; is_active?: boolean } }) =>
      updateUser(id, patch),
    onSuccess: () => {
      setError(null);
      return refresh();
    },
    onError: (err) => setError(apiErrorMessage(err, "อัปเดตผู้ใช้ไม่สำเร็จ")),
  });

  const renameMutation = useMutation({
    mutationFn: ({ id, full_name }: { id: string; full_name: string }) => updateUser(id, { full_name }),
    onSuccess: () => {
      setEditingId(null);
      setEditError(null);
      return refresh();
    },
    onError: (err) => setEditError(apiErrorMessage(err, "แก้ไขชื่อไม่สำเร็จ")),
  });

  const startEdit = (u: ManagedUser) => {
    setEditingId(u.id);
    setEditName(u.full_name);
    setEditError(null);
  };

  const resetMutation = useMutation({
    mutationFn: (id: string) => resetUserPassword(id),
    onSuccess: (result) => {
      setError(null);
      setConfirmUser(null);
      setCopied(false);
      setTempResult(result);
    },
    onError: (err) => {
      setConfirmUser(null);
      setError(apiErrorMessage(err, "รีเซ็ตรหัสผ่านไม่สำเร็จ"));
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (id: string) => revokeUserSessions(id),
    onSuccess: () => {
      setError(null);
      setNotice(`ออกจากระบบทุกเครื่องของ ${signOutUser?.employee_code ?? ""} แล้ว`);
      setSignOutUser(null);
    },
    onError: (err) => {
      setSignOutUser(null);
      setNotice(null);
      setError(apiErrorMessage(err, "ออกจากระบบทุกเครื่องไม่สำเร็จ"));
    },
  });

  const copyPassword = async () => {
    if (!tempResult) return;
    try {
      await navigator.clipboard.writeText(tempResult.temporary_password);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const closeTemp = () => {
    resetMutation.reset();
    setTempResult(null);
    setCopied(false);
  };

  return (
    <div className="flex flex-col gap-4">
      <CreateUserForm onCreated={refresh} />
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-sm text-green-700">
          {notice}
        </p>
      )}
      {isLoading ? (
        <p className="text-sm">กำลังโหลด...</p>
      ) : (
        <div className="surface overflow-x-auto rounded-xl border">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b">
                <th className="p-2">รหัสพนักงาน</th>
                <th className="p-2">ชื่อ</th>
                <th className="p-2">อีเมล</th>
                <th className="p-2">ระดับสิทธิ์</th>
                <th className="p-2">สถานะ</th>
                <th className="p-2">การดำเนินการ</th>
              </tr>
            </thead>
            <tbody>
              {(data ?? []).map((u) => {
                const isSelf = u.id === currentUserId;
                return (
                  <tr key={u.id} className="border-b last:border-0">
                    <td className="p-2">{u.employee_code}</td>
                    <td className="p-2">
                      {editingId === u.id ? (
                        <div className="flex flex-col items-start gap-2">
                          <input
                            aria-label={`ชื่อ ${u.employee_code}`}
                            value={editName}
                            maxLength={100}
                            onChange={(e) => setEditName(e.target.value)}
                            className={INPUT}
                          />
                          {editError && (
                            <p role="alert" className="text-sm text-red-600">
                              {editError}
                            </p>
                          )}
                          <div className="flex gap-2">
                            <button
                              disabled={renameMutation.isPending}
                              onClick={() => {
                                const name = editName.trim();
                                if (!name) {
                                  setEditError("กรุณากรอกชื่อ");
                                  return;
                                }
                                renameMutation.mutate({ id: u.id, full_name: name });
                              }}
                              className="rounded-lg bg-status-borrowed px-2 py-1 text-white disabled:opacity-50"
                            >
                              บันทึก
                            </button>
                            <button onClick={() => setEditingId(null)} className="surface rounded-lg border px-2 py-1">
                              ยกเลิก
                            </button>
                          </div>
                        </div>
                      ) : (
                        u.full_name
                      )}
                    </td>
                    <td className="p-2">{u.email ?? "-"}</td>
                    <td className="p-2">
                      <select
                        aria-label={`ระดับสิทธิ์ ${u.employee_code}`}
                        value={u.role}
                        disabled={isSelf || patchMutation.isPending}
                        onChange={(e) => patchMutation.mutate({ id: u.id, patch: { role_name: e.target.value as Role } })}
                        className={INPUT}
                      >
                        {ROLES.map((r) => (
                          <option key={r} value={r}>
                            {roleLabel(r)}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="p-2">
                      {u.is_active ? "ใช้งาน" : "ปิดใช้งาน"}
                      {u.passkey_count ? (
                        <span className="ml-1 text-xs text-[var(--text-muted)]">· สแกนหน้า/นิ้ว {u.passkey_count} เครื่อง</span>
                      ) : null}
                    </td>
                    <td className="flex flex-wrap gap-2 p-2">
                      <button
                        disabled={isSelf || patchMutation.isPending}
                        onClick={() => patchMutation.mutate({ id: u.id, patch: { is_active: !u.is_active } })}
                        className="surface rounded-lg border px-2 py-1 disabled:opacity-50"
                        aria-label={`${u.is_active ? "ปิดใช้งาน" : "เปิดใช้งาน"} ${u.employee_code}`}
                      >
                        {u.is_active ? "ปิดใช้งาน" : "เปิดใช้งาน"}
                      </button>
                      <button
                        onClick={() => startEdit(u)}
                        className="surface rounded-lg border px-2 py-1"
                        aria-label={`แก้ไขชื่อ ${u.employee_code}`}
                      >
                        แก้ไขชื่อ
                      </button>
                      <button
                        disabled={isSelf}
                        onClick={() => setConfirmUser(u)}
                        className="surface rounded-lg border px-2 py-1 disabled:opacity-50"
                        aria-label={`รีเซ็ตรหัสผ่าน ${u.employee_code}`}
                      >
                        รีเซ็ตรหัสผ่าน
                      </button>
                      <button
                        disabled={isSelf}
                        onClick={() => {
                          setNotice(null);
                          setSignOutUser(u);
                        }}
                        className="surface rounded-lg border px-2 py-1 disabled:opacity-50"
                        aria-label={`ออกจากระบบทุกเครื่อง ${u.employee_code}`}
                      >
                        ออกจากระบบทุกเครื่อง
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {confirmUser && (
        <ModalBackdrop role="dialog" aria-modal="true" aria-label="ยืนยันการรีเซ็ตรหัสผ่าน">
          <div className="surface flex max-w-sm flex-col gap-3 rounded-xl border p-4">
            <p>
              ต้องการรีเซ็ตรหัสผ่านของ {confirmUser.employee_code} ({confirmUser.full_name}) หรือไม่? รหัสผ่านเดิมจะใช้ไม่ได้ทันที
            </p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setConfirmUser(null)} className="surface rounded-lg border px-3 py-1.5">
                ยกเลิก
              </button>
              <button
                onClick={() => resetMutation.mutate(confirmUser.id)}
                disabled={resetMutation.isPending}
                className="rounded-lg bg-status-borrowed px-3 py-1.5 text-white"
              >
                ยืนยัน
              </button>
            </div>
          </div>
        </ModalBackdrop>
      )}

      {signOutUser && (
        <ModalBackdrop role="dialog" aria-modal="true" aria-label="ยืนยันการออกจากระบบทุกเครื่อง">
          <div className="surface flex max-w-sm flex-col gap-3 rounded-xl border p-4">
            <p>
              ต้องการให้ {signOutUser.employee_code} ({signOutUser.full_name}) ออกจากระบบทุกเครื่องหรือไม่? ต้องเข้าสู่ระบบใหม่ทุกเครื่อง
            </p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setSignOutUser(null)} className="surface rounded-lg border px-3 py-1.5">
                ยกเลิก
              </button>
              <button
                onClick={() => revokeMutation.mutate(signOutUser.id)}
                disabled={revokeMutation.isPending}
                className="rounded-lg bg-status-borrowed px-3 py-1.5 text-white"
              >
                ยืนยัน
              </button>
            </div>
          </div>
        </ModalBackdrop>
      )}

      {tempResult && (
        <ModalBackdrop role="dialog" aria-modal="true" aria-label="รหัสผ่านชั่วคราว">
          <div className="surface flex max-w-sm flex-col gap-3 rounded-xl border p-4">
            <p>รหัสผ่านชั่วคราวของ {tempResult.employee_code}</p>
            <code data-testid="temp-password" className="break-all rounded border p-2 font-mono">
              {tempResult.temporary_password}
            </code>
            <p role="note" className="text-sm font-medium text-red-600">
              รหัสผ่านนี้จะแสดงเพียงครั้งเดียว กรุณาคัดลอกและส่งให้ผู้ใช้ ผู้ใช้ต้องเปลี่ยนรหัสผ่านเมื่อเข้าสู่ระบบครั้งถัดไป
            </p>
            <div className="flex justify-end gap-2">
              <button onClick={copyPassword} className="surface rounded-lg border px-3 py-1.5">
                {copied ? "คัดลอกแล้ว" : "คัดลอก"}
              </button>
              <button onClick={closeTemp} className="rounded-lg bg-status-borrowed px-3 py-1.5 text-white">
                ปิด
              </button>
            </div>
          </div>
        </ModalBackdrop>
      )}
    </div>
  );
}

function CreateUserForm({ onCreated }: { onCreated: () => void }) {
  const [employeeCode, setEmployeeCode] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("read_only");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: (input: Parameters<typeof createUser>[0]) => createUser(input),
    onSuccess: (created) => {
      setMessage(`เพิ่มผู้ใช้ ${created.employee_code} สำเร็จ`);
      setError(null);
      setEmployeeCode("");
      setFullName("");
      setEmail("");
      setPassword("");
      setRole("read_only");
      onCreated();
    },
    onError: (err) => {
      setMessage(null);
      setError(apiErrorMessage(err, "เพิ่มผู้ใช้ไม่สำเร็จ"));
    },
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        mutation.mutate({
          employee_code: employeeCode.trim(),
          full_name: fullName.trim(),
          email: email.trim() === "" ? null : email.trim(),
          password,
          role_name: role,
        });
      }}
      className="surface flex max-w-md flex-col gap-3 rounded-xl border p-4"
    >
      <input required aria-label="รหัสพนักงาน" placeholder="รหัสพนักงาน" value={employeeCode} onChange={(e) => setEmployeeCode(e.target.value)} className={INPUT} />
      <input required aria-label="ชื่อ-นามสกุล" placeholder="ชื่อ-นามสกุล" value={fullName} onChange={(e) => setFullName(e.target.value)} className={INPUT} />
      <input type="email" aria-label="อีเมล (ไม่บังคับ)" placeholder="อีเมล (ไม่บังคับ)" value={email} onChange={(e) => setEmail(e.target.value)} className={INPUT} />
      <input required type="password" autoComplete="new-password" aria-label="รหัสผ่านเริ่มต้น" placeholder="รหัสผ่านเริ่มต้น" value={password} onChange={(e) => setPassword(e.target.value)} className={INPUT} />
      <select aria-label="ระดับสิทธิ์ผู้ใช้ใหม่" value={role} onChange={(e) => setRole(e.target.value as Role)} className={INPUT}>
        {ROLES.map((r) => (
          <option key={r} value={r}>
            {roleLabel(r)}
          </option>
        ))}
      </select>
      <button type="submit" disabled={mutation.isPending} className="rounded-lg bg-status-borrowed px-3 py-2 text-white">
        เพิ่มผู้ใช้
      </button>
      {message && <p className="text-sm text-green-700">{message}</p>}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
    </form>
  );
}
