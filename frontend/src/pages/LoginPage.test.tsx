import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { hasDirtyForm } from "@/offline/appUpdate";
import { LoginPage, UNREACHABLE_MESSAGE, WRONG_CREDENTIALS_MESSAGE } from "@/pages/LoginPage";

const useAutoUpdate = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/useAutoUpdate", () => ({ useAutoUpdate }));

const login = vi.fn();
vi.mock("@/services/auth", () => ({
  login: (...args: unknown[]) => login(...args),
}));

const passkeys = vi.hoisted(() => ({ supported: false, enabled: false, registered: false, signIn: vi.fn() }));
vi.mock("@/services/passkeys", () => ({
  passkeysSupported: () => passkeys.supported,
  fetchPasskeyStatus: () => Promise.resolve(passkeys.enabled),
  hasLocalPasskey: () => passkeys.registered,
  signInWithPasskey: (...a: unknown[]) => passkeys.signIn(...a),
}));

const whenLogoutWipeDone = vi.fn(() => Promise.resolve());
vi.mock("@/store/authStore", () => ({
  whenLogoutWipeDone: () => whenLogoutWipeDone(),
  useAuthStore: (selector: (s: { setAccessToken: (t: string) => void }) => unknown) =>
    selector({ setAccessToken: () => undefined }),
}));

// The page branches on the stable `code`, so the error it receives has to
// look like a real axios error -- `apiErrorCode` returns undefined for
// anything `axios.isAxiosError` rejects, which would make a naive mock pass
// the test while the real page fell through to the generic message.
function axiosLikeError(code: string, detail: string, details?: Record<string, unknown>) {
  return {
    isAxiosError: true,
    response: { data: { code, detail, details, status: code === "ACCOUNT_LOCKED" ? 423 : 401 } },
  };
}

function renderPage() {
  return render(
    <MemoryRouter>
      <LoginPage />
    </MemoryRouter>,
  );
}

async function submit(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("รหัสพนักงาน / อีเมล"), "ADMINISTRATOR001");
  await user.type(screen.getByLabelText("รหัสผ่าน"), "Password@123");
  await user.click(screen.getByRole("button", { name: /เข้าสู่ระบบ/ }));
}

describe("LoginPage lockout message", () => {
  beforeEach(() => {
    login.mockReset();
  });

  it("explains the lockout in Thai, with the wait and the way out", async () => {
    // The backend's own detail is English. A ward nurse mid-shift whose
    // password just stopped working needs to read how long to wait and what
    // to do if they have forgotten it -- otherwise this is a support call.
    login.mockRejectedValue(
      axiosLikeError(
        "ACCOUNT_LOCKED",
        "This account is temporarily locked after 5 failed sign-in attempts.",
        { max_attempts: 5, lockout_minutes: 10, locked_until: "2026-11-01T10:30:00+00:00" },
      ),
    );
    const user = userEvent.setup();
    renderPage();
    await submit(user);

    const alert = await screen.findByText(/ถูกล็อกชั่วคราว/);
    expect(alert).toHaveTextContent("5 ครั้ง");
    // 10:30 UTC = 17:30 in Thailand (Asia/Bangkok), whatever the test TZ.
    expect(alert).toHaveTextContent("17:30");
    expect(alert).toHaveTextContent("ผู้ดูแลระบบ");
  });

  it("uses the server's numbers, not hard-coded ones", async () => {
    login.mockRejectedValue(
      axiosLikeError("ACCOUNT_LOCKED", "locked", {
        max_attempts: 3,
        lockout_minutes: 30,
        locked_until: "2026-11-01T00:45:00+00:00",
      }),
    );
    const user = userEvent.setup();
    renderPage();
    await submit(user);

    const alert = await screen.findByText(/ถูกล็อกชั่วคราว/);
    expect(alert).toHaveTextContent("3 ครั้ง");
    expect(alert).not.toHaveTextContent("5 ครั้ง");
    expect(alert).toHaveTextContent("07:45");
  });

  it("shows a Thai wrong-password message, not the lockout one", async () => {
    // The lockout branch must not swallow every other failure.
    login.mockRejectedValue(
      axiosLikeError("INVALID_CREDENTIALS", "Invalid employee code/email or password"),
    );
    const user = userEvent.setup();
    renderPage();
    await submit(user);

    await waitFor(() =>
      expect(screen.getByText(WRONG_CREDENTIALS_MESSAGE)).toBeInTheDocument(),
    );
    expect(screen.queryByText(/ถูกล็อกชั่วคราว/)).not.toBeInTheDocument();
  });
});

describe("LoginPage waits for the logout wipe (PR25E S4)", () => {
  it("does not call login until the pending wipe has finished", async () => {
    login.mockReset();
    let release!: () => void;
    whenLogoutWipeDone.mockReturnValueOnce(new Promise<void>((r) => (release = r)));
    login.mockResolvedValue({ access_token: "t", expires_in: 1 });
    const user = userEvent.setup();
    renderPage();
    await submit(user);
    expect(login).not.toHaveBeenCalled();
    release();
    await waitFor(() => expect(login).toHaveBeenCalledTimes(1));
  });
});

describe("LoginPage identifier hint", () => {
  it("shows a neutral placeholder that does not suggest an admin account", () => {
    renderPage();
    const field = screen.getByLabelText("รหัสพนักงาน / อีเมล");
    expect(field).toHaveAttribute("placeholder", "กรอกรหัสพนักงานหรืออีเมล");
    expect(field.getAttribute("placeholder")).not.toMatch(/admin/i);
  });
});

describe("LoginPage remember username", () => {
  const KEY = "mep.rememberedUsername";
  beforeEach(() => {
    login.mockReset();
    login.mockResolvedValue({ access_token: "t" });
    localStorage.clear();
  });

  it("defaults off and stores nothing when unchecked", async () => {
    const user = userEvent.setup();
    renderPage();
    expect(screen.getByLabelText("จดจำชื่อผู้ใช้")).not.toBeChecked();
    await submit(user);
    await waitFor(() => expect(login).toHaveBeenCalled());
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("stores only the username when checked, never the password", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByLabelText("จดจำชื่อผู้ใช้"));
    await submit(user);
    await waitFor(() => expect(localStorage.getItem(KEY)).toBe("ADMINISTRATOR001"));
    const dump = JSON.stringify({ ...localStorage });
    expect(dump).not.toContain("Password@123");
  });

  it("prefills with box checked, and unchecking removes it on success", async () => {
    localStorage.setItem(KEY, "nurse1");
    const user = userEvent.setup();
    renderPage();
    expect(screen.getByLabelText("รหัสพนักงาน / อีเมล")).toHaveValue("nurse1");
    expect(screen.getByLabelText("จดจำชื่อผู้ใช้")).toBeChecked();
    await user.type(screen.getByLabelText("รหัสผ่าน"), "pw");
    await user.click(screen.getByLabelText("จดจำชื่อผู้ใช้"));
    await user.click(screen.getByRole("button", { name: /เข้าสู่ระบบ/ }));
    await waitFor(() => expect(localStorage.getItem(KEY)).toBeNull());
  });

  it("keeps the remembered name when login fails", async () => {
    localStorage.setItem(KEY, "nurse1");
    login.mockRejectedValue(axiosLikeError("INVALID_CREDENTIALS", "bad"));
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText("รหัสผ่าน"), "pw");
    await user.click(screen.getByRole("button", { name: /เข้าสู่ระบบ/ }));
    await waitFor(() => expect(login).toHaveBeenCalled());
    expect(localStorage.getItem(KEY)).toBe("nurse1");
  });

  it("exposes password-manager friendly attributes", () => {
    renderPage();
    const u = screen.getByLabelText("รหัสพนักงาน / อีเมล");
    const p = screen.getByLabelText("รหัสผ่าน");
    expect(u).toHaveAttribute("name", "username");
    expect(u).toHaveAttribute("autocomplete", "username");
    expect(p).toHaveAttribute("name", "password");
    expect(p).toHaveAttribute("autocomplete", "current-password");
    expect(p).toHaveAttribute("type", "password");
    expect(u.closest("form")).toHaveAttribute("method", "post");
    expect(screen.getByRole("button", { name: /เข้าสู่ระบบ/ })).toHaveAttribute("type", "submit");
  });

  it("focuses the password when a username is remembered, else the username", () => {
    localStorage.setItem(KEY, "nurse1");
    const first = renderPage();
    expect(screen.getByLabelText("รหัสผ่าน")).toBe(document.activeElement);
    first.unmount();
    localStorage.clear();
    renderPage();
    expect(screen.getByLabelText("รหัสพนักงาน / อีเมล")).toBe(document.activeElement);
  });

  it("stores the trimmed username", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByLabelText("จดจำชื่อผู้ใช้"));
    await user.type(screen.getByLabelText("รหัสพนักงาน / อีเมล"), "  bob  ");
    await user.type(screen.getByLabelText("รหัสผ่าน"), "pw");
    await user.click(screen.getByRole("button", { name: /เข้าสู่ระบบ/ }));
    await waitFor(() => expect(localStorage.getItem(KEY)).toBe("bob"));
  });
});

describe("LoginPage passkey button (D48)", () => {
  beforeEach(() => {
    passkeys.supported = false;
    passkeys.enabled = false;
    passkeys.registered = false;
    passkeys.signIn.mockReset().mockRejectedValue(new Error("x"));
  });
  const label = "เข้าด้วยสแกนหน้า/ลายนิ้วมือ";

  it("is hidden when the browser/page does not support passkeys", async () => {
    passkeys.enabled = true;
    renderPage();
    await Promise.resolve();
    expect(screen.queryByRole("button", { name: label })).toBeNull();
  });

  it("is hidden when the server reports passkeys disabled", async () => {
    passkeys.supported = true;
    renderPage();
    await Promise.resolve();
    expect(screen.queryByRole("button", { name: label })).toBeNull();
  });

  it("is shown when supported, https and enabled by the server", async () => {
    passkeys.supported = true;
    passkeys.enabled = true;
    renderPage();
    expect(await screen.findByRole("button", { name: label })).toBeInTheDocument();
  });

  it("unregistered device: tap shows guidance and does not call WebAuthn; ลองต่อ does", async () => {
    passkeys.supported = true;
    passkeys.enabled = true;
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByText(/ใช้ได้หลังลงทะเบียนเครื่องนี้ที่/)).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: label }));
    expect(await screen.findByText(/เครื่องนี้ยังไม่ได้ลงทะเบียน/)).toBeInTheDocument();
    expect(passkeys.signIn).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "ลองต่อ" }));
    await waitFor(() => expect(passkeys.signIn).toHaveBeenCalledTimes(1));
  });

  it("registered device: tap calls WebAuthn sign-in directly", async () => {
    passkeys.supported = true;
    passkeys.enabled = true;
    passkeys.registered = true;
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: label }));
    await waitFor(() => expect(passkeys.signIn).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/เครื่องนี้ยังไม่ได้ลงทะเบียน/)).toBeNull();
  });
});

describe("LoginPage connectivity and app version (Owner 2026-12-22)", () => {
  beforeEach(() => {
    login.mockReset();
  });

  it.each([
    ["no response", { isAxiosError: true }, `${UNREACHABLE_MESSAGE} (รหัส NETWORK)`],
    ["too slow", { isAxiosError: true, code: "ECONNABORTED" }, /ตอบช้าเกินไป.*TIMEOUT/],
    ["gateway failure", { isAxiosError: true, response: { status: 502, data: "" } }, /เซิร์ฟเวอร์ขัดข้อง.*502/],
    ["server fault", { isAxiosError: true, response: { status: 500, data: {} } }, /เซิร์ฟเวอร์ขัดข้อง.*500/],
    [
      "a network sign-in page answered instead",
      { isAxiosError: true, response: { status: 200, data: "", headers: { "content-type": "text/html" } } },
      /เครือข่ายนี้กั้น.*HTML-200/,
    ],
  ])("says what failed, never a wrong password: %s", async (_name, error, message) => {
    login.mockRejectedValue(error);
    const user = userEvent.setup();
    renderPage();
    await submit(user);
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.queryByText(WRONG_CREDENTIALS_MESSAGE)).not.toBeInTheDocument();
  });

  it("runs the auto-update and shows the app version", () => {
    useAutoUpdate.mockClear();
    renderPage();
    expect(useAutoUpdate).toHaveBeenCalled();
    expect(screen.getByText(/เวอร์ชัน/)).toBeInTheDocument();
  });

  it("typing blocks the update reload; autofill does not; leaving releases it", async () => {
    const user = userEvent.setup();
    const { unmount } = renderPage();
    const password = screen.getByLabelText("รหัสผ่าน");
    fireEvent.change(password, { target: { value: "autofilled" } });
    expect(hasDirtyForm()).toBe(false);
    await user.type(password, "x");
    expect(hasDirtyForm()).toBe(true);
    unmount();
    expect(hasDirtyForm()).toBe(false);
  });
});
