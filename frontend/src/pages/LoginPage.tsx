import axios from "axios";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { useAutoUpdate } from "@/hooks/useAutoUpdate";
import { useDirtyForm } from "@/hooks/useDirtyForm";
import { shortSha } from "@/lib/version";
import { apiErrorCode, apiErrorMessage } from "@/services/api";
import { login } from "@/services/auth";
import { isUnreachableError } from "@/services/connectivity";
import { fetchPasskeyStatus, hasLocalPasskey, passkeysSupported, signInWithPasskey } from "@/services/passkeys";
import type { ApiError } from "@/types";
import { useAuthStore, whenLogoutWipeDone } from "@/store/authStore";

// The backend's own `detail` is English, and the person reading it is a ward
// nurse mid-shift whose password just stopped working. Branching on the
// stable `code` and writing the message in Thai is the difference between "I
// can wait" and a support call. The numbers come from the server
// (error `details`), never hard-coded: lockout is configurable.
export function lockedMessage(details: Record<string, unknown> | undefined): string {
  const maxAttempts = typeof details?.max_attempts === "number" ? details.max_attempts : undefined;
  const lockedUntil = typeof details?.locked_until === "string" ? new Date(details.locked_until) : undefined;
  const validUntil = lockedUntil && !Number.isNaN(lockedUntil.getTime()) ? lockedUntil : undefined;
  const reason = maxAttempts
    ? `เพราะใส่รหัสผ่านผิด ${maxAttempts} ครั้งติดกัน `
    : "เพราะใส่รหัสผ่านผิดหลายครั้งติดกัน ";
  const wait = validUntil
    ? `กรุณารอจนถึงเวลา ${validUntil.toLocaleTimeString("th-TH", {
        timeZone: "Asia/Bangkok",
        hour: "2-digit",
        minute: "2-digit",
      })} น. แล้วลองใหม่ `
    : "กรุณารอสักครู่แล้วลองใหม่ ";
  return (
    `บัญชีนี้ถูกล็อกชั่วคราว ${reason}${wait}` +
    "ถ้าจำรหัสผ่านไม่ได้ ให้ติดต่อผู้ดูแลระบบเพื่อตั้งรหัสใหม่"
  );
}

// Owner 2026-12-22: "could not reach the server" must not read like a wrong
// password. The login shell is served from the PWA cache, so it can appear
// normally while the server is unreachable.
export const UNREACHABLE_MESSAGE = "ติดต่อเซิร์ฟเวอร์ไม่ได้ ตรวจสอบอินเทอร์เน็ตแล้วลองใหม่";

/**
 * Which kind of "not reachable" it was, with a short code to read out to the administrator.
 * One text for all of them sent people looking at the network when the server was at fault.
 */
export function unreachableMessage(err: unknown): string {
  if (!axios.isAxiosError(err)) return UNREACHABLE_MESSAGE;
  const status = err.response?.status;
  if (status !== undefined && (status >= 500 || status === 408)) {
    return `เซิร์ฟเวอร์ขัดข้อง รหัสผ่านไม่ได้ผิด ลองใหม่ใน 1 นาที ถ้ายังไม่ได้ให้แจ้งผู้ดูแลระบบ (รหัส ${status})`;
  }
  if (status !== undefined) {
    return `เครือข่ายนี้กั้นการเข้าระบบ เข้าระบบเน็ตของที่นี่ก่อน หรือลองเน็ตอื่น (รหัส HTML-${status})`;
  }
  if (err.code === "ECONNABORTED" || err.code === "ETIMEDOUT") {
    return "เซิร์ฟเวอร์ตอบช้าเกินไป ลองใหม่อีกครั้ง (รหัส TIMEOUT)";
  }
  return `${UNREACHABLE_MESSAGE} (รหัส NETWORK)`;
}
export const WRONG_CREDENTIALS_MESSAGE = "รหัสพนักงานหรือรหัสผ่านไม่ถูกต้อง";

/** Only the username is ever stored; never the password. Logout does not clear it. */
export const REMEMBERED_USERNAME_KEY = "mep.rememberedUsername";

function readRemembered(): string {
  try {
    return localStorage.getItem(REMEMBERED_USERNAME_KEY) ?? "";
  } catch {
    return "";
  }
}

export function LoginPage() {
  const navigate = useNavigate();
  const setAccessToken = useAuthStore((s) => s.setAccessToken);
  const expired = useAuthStore((s) => s.sessionExpiredAt != null);
  const [initialRemembered] = useState(readRemembered);
  const [identifier, setIdentifier] = useState(initialRemembered);
  const [remember, setRemember] = useState(initialRemembered !== "");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Apply a waiting app version here too, not only after sign-in. Real typing
  // or a sign-in in progress blocks the reload; browser autofill (no key
  // press) does not, or remembered devices would never update.
  const [typed, setTyped] = useState(false);
  useDirtyForm(loading || (typed && (password !== "" || identifier !== initialRemembered)));
  useAutoUpdate();

  // D48: offer the passkey button only on a passkey-capable https page AND when
  // the server reports passkeys enabled (never calls the server otherwise).
  const [passkeyAvailable, setPasskeyAvailable] = useState(false);
  useEffect(() => {
    if (!passkeysSupported()) return;
    let alive = true;
    void fetchPasskeyStatus().then((ok) => {
      if (alive) setPasskeyAvailable(ok);
    });
    return () => {
      alive = false;
    };
  }, []);

  // This device has not registered a passkey: do not call WebAuthn (iOS would
  // show a confusing "no passkeys / scan QR / security key" sheet); guide instead.
  const [needsRegister, setNeedsRegister] = useState(false);

  const handlePasskey = async (force = false) => {
    setError(null);
    if (!force && !hasLocalPasskey()) {
      setNeedsRegister(true);
      return;
    }
    setNeedsRegister(false);
    setLoading(true);
    try {
      await whenLogoutWipeDone();
      const { access_token } = await signInWithPasskey();
      setAccessToken(access_token);
      navigate("/", { replace: true });
    } catch (err) {
      if (apiErrorCode(err) === "ACCOUNT_LOCKED") {
        const data = axios.isAxiosError(err)
          ? (err.response?.data as ApiError | undefined)
          : (err as { response?: { data?: ApiError } })?.response?.data;
        setError(lockedMessage(data?.details));
      } else {
        setError(isUnreachableError(err) ? unreachableMessage(err) : "เข้าด้วยสแกนหน้า/ลายนิ้วมือไม่สำเร็จ ลองใหม่หรือใช้รหัสผ่าน");
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      // PR25E S4: never let a previous logout's wipe run after this login.
      await whenLogoutWipeDone();
      const { access_token } = await login(identifier, password);
      try {
        if (remember) localStorage.setItem(REMEMBERED_USERNAME_KEY, identifier.trim());
        else localStorage.removeItem(REMEMBERED_USERNAME_KEY);
      } catch {
        /* storage unavailable: remembering is a convenience only */
      }
      setAccessToken(access_token);
      navigate("/", { replace: true });
    } catch (err) {
      if (apiErrorCode(err) === "ACCOUNT_LOCKED") {
        const data = axios.isAxiosError(err)
          ? (err.response?.data as ApiError | undefined)
          : (err as { response?: { data?: ApiError } })?.response?.data;
        setError(lockedMessage(data?.details));
      } else if (isUnreachableError(err)) {
        setError(unreachableMessage(err));
      } else if (apiErrorCode(err) === "INVALID_CREDENTIALS") {
        setError(WRONG_CREDENTIALS_MESSAGE);
      } else {
        setError(apiErrorMessage(err, "เข้าสู่ระบบไม่สำเร็จ"));
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <form
        method="post"
        onSubmit={handleSubmit}
        onKeyDown={() => setTyped(true)}
        onPaste={() => setTyped(true)}
        className="surface w-full max-w-sm rounded-2xl border p-6 shadow-sm"
      >
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-status-borrowed text-2xl text-white">
            🏥
          </div>
          <h1 className="text-lg font-semibold">Medical Equipment Pool</h1>
          <p className="text-sm text-[var(--text-muted)]">เบิก-รับคืนเครื่องมือแพทย์</p>
        </div>

        {/* htmlFor/id, not decoration: without the association these labels
            are loose text and a screen reader announces two unlabelled text
            fields on the sign-in screen. */}
        <label htmlFor="login-identifier" className="mb-1 block text-sm font-medium">
          รหัสพนักงาน / อีเมล
        </label>
        <input
          id="login-identifier"
          name="username"
          autoComplete="username"
          autoFocus={initialRemembered === ""}
          value={identifier}
          onChange={(e) => setIdentifier(e.target.value)}
          className="mb-4 w-full rounded-lg border border-[var(--border)] bg-transparent px-3 py-2 outline-none focus:border-status-borrowed"
          placeholder="กรอกรหัสพนักงานหรืออีเมล"
          required
        />

        <label htmlFor="login-password" className="mb-1 block text-sm font-medium">
          รหัสผ่าน
        </label>
        <div className="field-group mb-4 flex items-center rounded-lg border border-[var(--border)]">
          <input
            id="login-password"
            name="password"
            autoComplete="current-password"
            autoFocus={initialRemembered !== ""}
            type={showPassword ? "text" : "password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full bg-transparent px-3 py-2 outline-none"
            required
          />
          <button
            type="button"
            onClick={() => setShowPassword((s) => !s)}
            className="px-3 text-[var(--text-muted)]"
            aria-label="แสดง/ซ่อนรหัสผ่าน"
          >
            {showPassword ? "🙈" : "👁"}
          </button>
        </div>

        <label className="mb-4 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
            className="h-4 w-4 shrink-0"
          />
          จดจำชื่อผู้ใช้
        </label>

        {expired && (
          <p className="mb-4 rounded-lg bg-amber-500/10 p-2 text-sm">
            เซสชันหมดอายุ เข้าสู่ระบบด้วยบัญชีเดิมเพื่อส่งรายการที่ค้างในเครื่อง หรือ{" "}
            <Link to="/borrow" className="font-medium underline">
              กลับไปคีย์ต่อ
            </Link>
          </p>
        )}
        {error && <p className="mb-4 text-sm text-status-repair">{error}</p>}

        <button
          type="submit"
          disabled={loading}
          className="block w-full sm:mx-auto sm:w-auto sm:min-w-[12rem] sm:px-8 rounded-lg bg-status-borrowed py-2.5 font-medium text-white transition hover:opacity-90 disabled:opacity-60"
        >
          {loading ? "กำลังเข้าสู่ระบบ..." : "เข้าสู่ระบบ"}
        </button>
        {passkeyAvailable && (
          <button
            type="button"
            onClick={() => void handlePasskey()}
            disabled={loading}
            className="mt-3 block w-full rounded-lg border border-[var(--border)] py-2.5 font-medium disabled:opacity-60 sm:mx-auto sm:w-auto sm:min-w-[12rem] sm:px-8"
          >
            เข้าด้วยสแกนหน้า/ลายนิ้วมือ
          </button>
        )}
        {passkeyAvailable && (
          <p className="mt-2 text-center text-xs text-[var(--text-muted)]">
            ใช้ได้หลังลงทะเบียนเครื่องนี้ที่ ตั้งค่า → สแกนหน้า/ลายนิ้วมือ
          </p>
        )}
        {passkeyAvailable && needsRegister && (
          <p role="status" className="mt-2 text-center text-sm">
            เครื่องนี้ยังไม่ได้ลงทะเบียน เข้าสู่ระบบด้วยรหัสผ่านก่อน แล้วไปที่ ตั้งค่า → สแกนหน้า/ลายนิ้วมือ{" "}
            <button type="button" onClick={() => void handlePasskey(true)} className="underline">
              ลองต่อ
            </button>
          </p>
        )}
        <p className="mt-4 text-center text-xs text-[var(--text-muted)]">
          เวอร์ชัน <span className="font-mono">{shortSha(__APP_VERSION__ || "dev")}</span>
        </p>
      </form>
    </div>
  );
}
