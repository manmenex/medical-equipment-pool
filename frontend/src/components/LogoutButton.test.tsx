import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LogoutButton } from "@/components/LogoutButton";

const m = vi.hoisted(() => ({ offline: false, unsent: 0, api: vi.fn(), store: vi.fn() }));
vi.mock("@/hooks/useOfflineMode", () => ({ useOfflineMode: () => m.offline }));
vi.mock("@/offline/offlineStore", () => ({
  // "conflict" rows are already with the server and must not be counted.
  listOutbox: (user: string) =>
    user === "u1" ? Promise.resolve([...Array(m.unsent).fill({ state: "pending" }), { state: "conflict" }]) : Promise.reject(new Error("wrong user")),
}));
vi.mock("@/services/auth", () => ({ logout: () => m.api() }));
vi.mock("@/store/authStore", () => ({ useAuthStore: (sel: (s: object) => unknown) => sel({ logout: m.store, user: { id: "u1" } }) }));

const DIALOG = { name: "ยืนยันการออกจากระบบ" };

async function press() {
  render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<LogoutButton />} />
        <Route path="/login" element={<p>login page</p>} />
      </Routes>
    </MemoryRouter>,
  );
  await userEvent.click(screen.getByRole("button", { name: "ออกจากระบบ" }));
}

describe("LogoutButton", () => {
  beforeEach(() => {
    m.offline = false;
    m.unsent = 0;
    m.api.mockReset().mockResolvedValue(undefined);
    m.store.mockReset();
  });

  it("signs out at once when online with nothing waiting", async () => {
    await press();
    expect(await screen.findByText("login page")).toBeInTheDocument();
    expect(m.store).toHaveBeenCalledTimes(1);
  });

  it("offline: warns first, and staying keeps the session", async () => {
    m.offline = true;
    await press();
    const dlg = await screen.findByRole("dialog", DIALOG);
    expect(dlg).toHaveTextContent("จะเข้าใหม่ไม่ได้จนกว่าการเชื่อมต่อจะกลับมา");
    await userEvent.click(within(dlg).getByRole("button", { name: "อยู่ในระบบต่อ" }));
    expect(m.store).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog", DIALOG)).not.toBeInTheDocument();
  });

  it("offline: confirming signs out of this device", async () => {
    m.offline = true;
    m.api.mockRejectedValue({ isAxiosError: true });
    await press();
    const dlg = await screen.findByRole("dialog", DIALOG);
    await userEvent.click(within(dlg).getByRole("button", { name: "ออกจากระบบ" }));
    expect(await screen.findByText("login page")).toBeInTheDocument();
    expect(m.store).toHaveBeenCalledTimes(1);
  });

  it("server found unreachable during sign-out: warns instead of locking the user out", async () => {
    m.api.mockRejectedValue({ isAxiosError: true });
    await press();
    expect(await screen.findByRole("dialog", DIALOG)).toHaveTextContent("ติดต่อเซิร์ฟเวอร์ไม่ได้");
    expect(m.store).not.toHaveBeenCalled();
  });

  it("a server refusal (session already gone) still signs out", async () => {
    m.api.mockRejectedValue({ isAxiosError: true, response: { status: 401, data: {} } });
    await press();
    await waitFor(() => expect(m.store).toHaveBeenCalledTimes(1));
  });

  it("warns about entries still waiting to be sent", async () => {
    m.unsent = 3;
    await press();
    const dlg = await screen.findByRole("dialog", DIALOG);
    expect(dlg).toHaveTextContent("มีรายการรอส่ง 3 รายการ");
    // Once sign-out is on its way, "stay" can no longer be promised.
    let finish!: () => void;
    m.api.mockReturnValue(new Promise<void>((r) => (finish = r)));
    await userEvent.click(within(dlg).getByRole("button", { name: "ออกจากระบบ" }));
    expect(within(dlg).getByRole("button", { name: "อยู่ในระบบต่อ" })).toBeDisabled();
    finish();
    expect(await screen.findByText("login page")).toBeInTheDocument();
  });
});
