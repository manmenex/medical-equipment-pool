import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SystemUpdateCard } from "@/components/SystemUpdateCard";
import type { SystemUpdateStatus } from "@/services/systemUpdate";
import type { UserProfile } from "@/types";

const fetchSystemUpdate = vi.fn();
const requestSystemUpdate = vi.fn();
vi.mock("@/services/systemUpdate", () => ({
  fetchSystemUpdate: () => fetchSystemUpdate(),
  requestSystemUpdate: (sha: string) => requestSystemUpdate(sha),
}));

let mockUser: UserProfile | null = null;
vi.mock("@/hooks/useAuth", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/useAuth")>("@/hooks/useAuth");
  return { ...actual, useAuth: () => ({ user: mockUser, isAuthenticated: true, isLoading: false }) };
});

function makeUser(role: UserProfile["role"]): UserProfile {
  return { id: "u1", employee_code: "U001", full_name: "T", email: "u@test.dev", role, permissions: {}, must_change_password: false };
}

const RUN = "b".repeat(40);
const AV = "a".repeat(40);

function status(over: Partial<SystemUpdateStatus> & { state?: SystemUpdateStatus["status"]["state"] } = {}): SystemUpdateStatus {
  const { state = "idle", ...rest } = over;
  return {
    running_version: RUN,
    available: { sha: AV, checked_at: "x" },
    status: { state, sha: null, started_at: null, finished_at: null, message: null },
    request_pending: false,
    log: [],
    ...rest,
  };
}

function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={qc}>
      <SystemUpdateCard />
    </QueryClientProvider>,
  );
  // The card is hidden behind a small "ตัวเลือกผู้ดูแลระบบ" link.
  const reveal = screen.queryByRole("button", { name: "ตัวเลือกผู้ดูแลระบบ" });
  if (reveal) fireEvent.click(reveal);
  return view;
}

describe("SystemUpdateCard", () => {
  beforeEach(() => {
    fetchSystemUpdate.mockReset();
    requestSystemUpdate.mockReset();
  });

  it("is hidden behind a small link until an administrator opens it", () => {
    mockUser = makeUser("administrator");
    fetchSystemUpdate.mockResolvedValue(status());
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <SystemUpdateCard />
      </QueryClientProvider>,
    );
    expect(screen.getByRole("button", { name: "ตัวเลือกผู้ดูแลระบบ" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /อัพเดท/ })).toBeNull();
    expect(fetchSystemUpdate).not.toHaveBeenCalled();
  });

  it("renders nothing and never fetches for a non-administrator", () => {
    mockUser = makeUser("equipment_pool_staff");
    renderIt();
    expect(screen.queryByText("อัพเดทระบบ")).toBeNull();
    expect(fetchSystemUpdate).not.toHaveBeenCalled();
  });

  it("shows versions and the update button for an administrator, confirm then request", async () => {
    mockUser = makeUser("administrator");
    fetchSystemUpdate.mockResolvedValue(status());
    requestSystemUpdate.mockResolvedValue(status({ state: "queued", request_pending: true }));
    renderIt();
    await waitFor(() => expect(screen.getByTestId("available-version")).toHaveTextContent("aaaaaaa"));
    expect(screen.getByTestId("running-version")).toHaveTextContent("bbbbbbb");
    await userEvent.click(screen.getByRole("button", { name: "อัพเดทเป็น aaaaaaa" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("08:00");
    expect(requestSystemUpdate).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "ยืนยันอัพเดท" })).toBeDisabled();
    await userEvent.type(screen.getByLabelText("พิมพ์รหัสเวอร์ชันเพื่อยืนยัน"), "aaaaaaa");
    await userEvent.click(screen.getByRole("button", { name: "ยืนยันอัพเดท" }));
    await waitFor(() => expect(requestSystemUpdate).toHaveBeenCalledWith(AV));
    await waitFor(() => expect(screen.getByTestId("update-state")).toHaveTextContent("รอคิวอัพเดท"));
    expect(screen.getByRole("button", { name: "อัพเดท" })).toBeDisabled();
  });

  it("cancel in the confirm dialog sends nothing", async () => {
    mockUser = makeUser("administrator");
    fetchSystemUpdate.mockResolvedValue(status());
    renderIt();
    await userEvent.click(await screen.findByRole("button", { name: "อัพเดทเป็น aaaaaaa" }));
    await userEvent.click(screen.getByRole("button", { name: "ยกเลิก" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(requestSystemUpdate).not.toHaveBeenCalled();
  });

  it("disables the button when up to date, when nothing is available, and while running", async () => {
    mockUser = makeUser("administrator");
    fetchSystemUpdate.mockResolvedValue(status({ available: { sha: RUN, checked_at: "x" } }));
    const { unmount } = renderIt();
    expect(await screen.findByRole("button", { name: "เป็นเวอร์ชันล่าสุดแล้ว" })).toBeDisabled();
    unmount();

    fetchSystemUpdate.mockResolvedValue(status({ available: null }));
    const second = renderIt();
    expect(await screen.findByRole("button", { name: "อัพเดท" })).toBeDisabled();
    second.unmount();

    fetchSystemUpdate.mockResolvedValue(status({ state: "running", log: ["step 1", "step 2"] }));
    renderIt();
    await waitFor(() => expect(screen.getByTestId("update-state")).toHaveTextContent("กำลังอัพเดท"));
    expect(screen.getByRole("button", { name: "อัพเดท" })).toBeDisabled();
    expect(screen.getByTestId("update-log")).toHaveTextContent("step 2");
  });

  it("shows a failed update's message", async () => {
    mockUser = makeUser("administrator");
    fetchSystemUpdate.mockResolvedValue(status({ state: "failed" }));
    fetchSystemUpdate.mockResolvedValue({ ...status({ state: "failed" }), status: { ...status().status, state: "failed", message: "exit code 1" } });
    renderIt();
    await waitFor(() => expect(screen.getByTestId("update-state")).toHaveTextContent("exit code 1"));
  });

  it("keeps showing progress, not an error, when polls fail during the restart", async () => {
    mockUser = makeUser("administrator");
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fetchSystemUpdate.mockResolvedValueOnce(status({ state: "running" })).mockRejectedValue(new Error("down"));
      renderIt();
      await waitFor(() => expect(screen.getByTestId("update-state")).toHaveTextContent("กำลังอัพเดท"));
      await vi.advanceTimersByTimeAsync(5200);
      await waitFor(() => expect(fetchSystemUpdate).toHaveBeenCalledTimes(2));
      expect(await screen.findByText(/ระบบกำลังรีสตาร์ต/)).toBeInTheDocument();
      expect(screen.queryByRole("alert")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows a clear error when the control folder is not set up", async () => {
    mockUser = makeUser("administrator");
    fetchSystemUpdate.mockRejectedValue(new Error("503"));
    renderIt();
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("ไม่สำเร็จ"));
  });
});
