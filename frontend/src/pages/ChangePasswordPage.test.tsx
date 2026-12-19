import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ProtectedRoute } from "@/components/ProtectedRoute";
import { ChangePasswordPage } from "@/pages/ChangePasswordPage";
import type { UserProfile } from "@/types";

const changePassword = vi.fn();
vi.mock("@/services/auth", () => ({
  changePassword: (...args: unknown[]) => changePassword(...args),
}));

// Vitest 2 takes the whole function signature as one type argument; the
// older `vi.fn<[Args], Return>()` form was removed and `tsc -b` rejects it
// even though `tsc --noEmit` on the app tsconfig alone does not see it.
const mockUser = vi.fn<() => UserProfile | null>();
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mockUser(), isAuthenticated: true, isLoading: false }),
}));

vi.mock("@/store/authStore", () => ({
  useAuthStore: (selector: (s: { accessToken: string | null }) => unknown) =>
    selector({ accessToken: "token" }),
}));

function makeUser(mustChange: boolean): UserProfile {
  return {
    id: "u1",
    employee_code: "U001",
    full_name: "Test User",
    email: "u@test.dev",
    role: "administrator",
    permissions: {},
    must_change_password: mustChange,
  };
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/change-password"]}>
        <Routes>
          <Route path="/change-password" element={<ChangePasswordPage />} />
          <Route path="/" element={<div>dashboard</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("ChangePasswordPage", () => {
  beforeEach(() => {
    changePassword.mockReset();
    mockUser.mockReset();
    mockUser.mockReturnValue(makeUser(false));
  });

  it("explains why, when the change is forced", () => {
    mockUser.mockReturnValue(makeUser(true));
    renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent("ต้องเปลี่ยนรหัสผ่านก่อนใช้งาน");
  });

  it("does not nag a user who came here voluntarily", () => {
    renderPage();
    expect(screen.queryByText("ต้องเปลี่ยนรหัสผ่านก่อนใช้งาน")).not.toBeInTheDocument();
  });

  it("refuses a mismatched confirmation without calling the API", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText("รหัสผ่านปัจจุบัน"), "current-password-1");
    await user.type(screen.getByLabelText("รหัสผ่านใหม่"), "Harbour7Lantern9");
    await user.type(screen.getByLabelText("ยืนยันรหัสผ่านใหม่"), "Harbour7Lantern8");
    await user.click(screen.getByRole("button", { name: "เปลี่ยนรหัสผ่าน" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("ไม่ตรงกัน");
    expect(changePassword).not.toHaveBeenCalled();
  });

  it("refuses a too-short password without calling the API", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText("รหัสผ่านปัจจุบัน"), "current-password-1");
    await user.type(screen.getByLabelText("รหัสผ่านใหม่"), "abc12");
    await user.type(screen.getByLabelText("ยืนยันรหัสผ่านใหม่"), "abc12");
    await user.click(screen.getByRole("button", { name: "เปลี่ยนรหัสผ่าน" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("อย่างน้อย 6");
    expect(changePassword).not.toHaveBeenCalled();
  });

  // The form checks only length and the bcrypt byte limit. Everything else
  // (Owner decision 2026-11-29) is server-side, so these must reach the API.
  it.each([
    ["thai", "รหัสผ่านใหม่ของฉัน"],
    ["with spaces", "harbour lantern"],
    ["no digit", "harbourlantern"],
    ["digits only", "907142"],
    ["six characters", "harbor"],
  ])("lets %s through to the server", async (_label, accepted) => {
    const user = userEvent.setup();
    changePassword.mockResolvedValue(undefined);
    renderPage();
    await user.type(screen.getByLabelText("รหัสผ่านปัจจุบัน"), "current-password-1");
    await user.type(screen.getByLabelText("รหัสผ่านใหม่"), accepted);
    await user.type(screen.getByLabelText("ยืนยันรหัสผ่านใหม่"), accepted);
    await user.click(screen.getByRole("button", { name: "เปลี่ยนรหัสผ่าน" }));

    await waitFor(() =>
      expect(changePassword).toHaveBeenCalledWith("current-password-1", accepted),
    );
  });

  it("shows the new rule as the hint", () => {
    renderPage();
    expect(
      screen.getByText(
        "ยาวอย่างน้อย 6 ตัว ใช้ตัวอักษรใดก็ได้ (ไทย/อังกฤษ/ตัวเลข) ห้ามใช้รหัสง่ายมาก เช่น 123456 หรือรหัสพนักงาน",
      ),
    ).toBeInTheDocument();
  });

  // The blocklist and the identifier rule are server-side only, so the form
  // must translate their codes rather than re-checking them. Without this
  // the user would get the generic "try again" for a rule they can act on.
  it.each([
    ["PASSWORD_TOO_COMMON", "คนใช้กันบ่อย"],
    ["PASSWORD_TOO_REPETITIVE", "ซ้ำหรือเรียงกัน"],
    ["PASSWORD_CONTAINS_IDENTIFIER", "รหัสพนักงาน"],
  ])("explains the server-side rule %s in Thai", async (code, expected) => {
    const user = userEvent.setup();
    changePassword.mockRejectedValue({ response: { data: { code } } });
    renderPage();
    await user.type(screen.getByLabelText("รหัสผ่านปัจจุบัน"), "current-password-1");
    await user.type(screen.getByLabelText("รหัสผ่านใหม่"), "Harbour7Lantern9");
    await user.type(screen.getByLabelText("ยืนยันรหัสผ่านใหม่"), "Harbour7Lantern9");
    await user.click(screen.getByRole("button", { name: "เปลี่ยนรหัสผ่าน" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(expected);
    expect(screen.queryByText("dashboard")).not.toBeInTheDocument();
  });

  it("submits both passwords and leaves the page on success", async () => {
    const user = userEvent.setup();
    changePassword.mockResolvedValue(undefined);
    renderPage();
    await user.type(screen.getByLabelText("รหัสผ่านปัจจุบัน"), "current-password-1");
    await user.type(screen.getByLabelText("รหัสผ่านใหม่"), "Harbour7Lantern9");
    await user.type(screen.getByLabelText("ยืนยันรหัสผ่านใหม่"), "Harbour7Lantern9");
    await user.click(screen.getByRole("button", { name: "เปลี่ยนรหัสผ่าน" }));

    await waitFor(() =>
      expect(changePassword).toHaveBeenCalledWith("current-password-1", "Harbour7Lantern9"),
    );
    expect(await screen.findByText("dashboard")).toBeInTheDocument();
  });

  it("says which thing was wrong when the backend rejects it", async () => {
    const user = userEvent.setup();
    changePassword.mockRejectedValue({ response: { data: { code: "INVALID_CREDENTIALS" } } });
    renderPage();
    await user.type(screen.getByLabelText("รหัสผ่านปัจจุบัน"), "wrong-current-pass");
    await user.type(screen.getByLabelText("รหัสผ่านใหม่"), "Harbour7Lantern9");
    await user.type(screen.getByLabelText("ยืนยันรหัสผ่านใหม่"), "Harbour7Lantern9");
    await user.click(screen.getByRole("button", { name: "เปลี่ยนรหัสผ่าน" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("รหัสผ่านปัจจุบันไม่ถูกต้อง");
    // Still on the form -- a failed change must not look like a success.
    expect(screen.queryByText("dashboard")).not.toBeInTheDocument();
  });
});

describe("ProtectedRoute forced-change guard", () => {
  beforeEach(() => {
    mockUser.mockReset();
  });

  function renderGuard(initial: string) {
    return render(
      <MemoryRouter initialEntries={[initial]}>
        <Routes>
          <Route
            path="/change-password"
            element={
              <ProtectedRoute>
                <div>change password page</div>
              </ProtectedRoute>
            }
          />
          <Route
            path="/equipment"
            element={
              <ProtectedRoute>
                <div>equipment page</div>
              </ProtectedRoute>
            }
          />
        </Routes>
      </MemoryRouter>,
    );
  }

  it("sends a user who must change their password to the change screen", () => {
    mockUser.mockReturnValue(makeUser(true));
    renderGuard("/equipment");
    expect(screen.getByText("change password page")).toBeInTheDocument();
  });

  it("does not redirect the change screen to itself", () => {
    mockUser.mockReturnValue(makeUser(true));
    renderGuard("/change-password");
    expect(screen.getByText("change password page")).toBeInTheDocument();
  });

  it("leaves everyone else alone", () => {
    mockUser.mockReturnValue(makeUser(false));
    renderGuard("/equipment");
    expect(screen.getByText("equipment page")).toBeInTheDocument();
  });

  it("does not redirect while the profile is still loading", () => {
    // Otherwise every authenticated user would be bounced through the
    // change-password screen on every cold load.
    mockUser.mockReturnValue(null);
    renderGuard("/equipment");
    expect(screen.getByText("equipment page")).toBeInTheDocument();
  });
});
