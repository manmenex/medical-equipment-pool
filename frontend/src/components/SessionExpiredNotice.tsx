import { Link } from "react-router-dom";

import { useAuthStore } from "@/store/authStore";

/** D63: the session ran out; entries are kept on this device until the same user signs in. */
export function SessionExpiredNotice() {
  const expired = useAuthStore((s) => s.sessionExpiredAt != null);
  if (!expired) return null;
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/60 bg-amber-500/10 px-4 py-2 text-sm">
      <span className="min-w-0 flex-1">
        <strong>เซสชันหมดอายุ</strong> เบิกจ่ายและรับคืนต่อได้ รายการเก็บไว้ในเครื่องนี้ และจะส่งเมื่อคุณเข้าสู่ระบบ (ภายใน 24 ชั่วโมง)
      </span>
      <Link to="/login" className="flex min-h-11 items-center rounded-lg bg-status-borrowed px-3 font-medium text-white">
        เข้าสู่ระบบ
      </Link>
    </div>
  );
}
