import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SyncReviewPage } from "@/pages/SyncReviewPage";
import type { SyncConflictItem } from "@/services/syncReview";
import type { UserProfile } from "@/types";

const fetchSyncConflicts = vi.fn();
const dismissSyncConflict = vi.fn();
const applySyncConflictNow = vi.fn();
const fetchSheetSyncOpenCount = vi.fn();
const dismissAllSheetSyncConflicts = vi.fn();
const reopenSyncConflict = vi.fn();
const reopenAllSheetSyncConflicts = vi.fn();
const fetchReopenSheetSyncCount = vi.fn();
vi.mock("@/services/syncReview", () => ({
  fetchSyncConflicts: (...a: unknown[]) => fetchSyncConflicts(...a),
  dismissSyncConflict: (...a: unknown[]) => dismissSyncConflict(...a),
  applySyncConflictNow: (...a: unknown[]) => applySyncConflictNow(...a),
  fetchSheetSyncOpenCount: (...a: unknown[]) => fetchSheetSyncOpenCount(...a),
  dismissAllSheetSyncConflicts: (...a: unknown[]) => dismissAllSheetSyncConflicts(...a),
  reopenSyncConflict: (...a: unknown[]) => reopenSyncConflict(...a),
  reopenAllSheetSyncConflicts: (...a: unknown[]) => reopenAllSheetSyncConflicts(...a),
  fetchReopenSheetSyncCount: (...a: unknown[]) => fetchReopenSheetSyncCount(...a),
}));

let mockUser: UserProfile | null = null;
vi.mock("@/hooks/useAuth", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/useAuth")>("@/hooks/useAuth");
  return { ...actual, useAuth: () => ({ user: mockUser, isAuthenticated: true, isLoading: false }) };
});

function makeUser(role: UserProfile["role"]): UserProfile {
  return { id: "u1", employee_code: "U001", full_name: "Test", email: "u@test.dev", role, permissions: {}, must_change_password: false };
}

function item(over: Partial<SyncConflictItem> = {}): SyncConflictItem {
  return {
    op_id: "op-1",
    op_type: "dispatch",
    status: "conflict",
    result_code: "OP_TOO_OLD",
    admin_only: false,
    stale_context: false,
    device_id: "dev-A",
    received_at: "2026-10-01T00:00:00Z",
    first_seen_at: "2026-10-01T00:00:00Z",
    occurred_at: "2026-09-28T00:00:00Z",
    attempt_count: 1,
    operator: { id: "o1", full_name: "สมชาย ใจดี" },
    equipment: { id: "e1", bcm_code: "BCM123", equipment_name: "Pump", status: "available" },
    ward_name: "ICU",
    transaction_id: null,
    receipt_outcome: null,
    resolution: null,
    dismiss_reason: null,
    ...over,
  };
}

function apiError(status: number, code: string) {
  return { isAxiosError: true, response: { status, data: { code, detail: "x" } } };
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <SyncReviewPage />
    </QueryClientProvider>,
  );
}

const page = (items: SyncConflictItem[]) => ({ total: items.length, limit: 100, offset: 0, items });

beforeEach(() => {
  mockUser = makeUser("equipment_pool_staff");
  fetchSyncConflicts.mockReset().mockResolvedValue(page([item()]));
  dismissSyncConflict.mockReset().mockResolvedValue(undefined);
  fetchSheetSyncOpenCount.mockReset().mockResolvedValue(3);
  dismissAllSheetSyncConflicts.mockReset().mockResolvedValue({ dismissed: 3, skipped: 0 });
  applySyncConflictNow.mockReset().mockResolvedValue(undefined);
  reopenSyncConflict.mockReset().mockResolvedValue(undefined);
  reopenAllSheetSyncConflicts.mockReset().mockResolvedValue({ reopened: 2, skipped: 0 });
  fetchReopenSheetSyncCount.mockReset().mockResolvedValue(5);
});
afterEach(() => vi.clearAllMocks());

describe("SyncReviewPage", () => {
  it("renders list rows with OP_TOO_OLD explanation", async () => {
    renderPage();
    expect(await screen.findByText("BCM123")).toBeInTheDocument();
    expect(screen.getByText("OP_TOO_OLD")).toBeInTheDocument();
    expect(screen.getByText(/เกิน 7 วัน/)).toBeInTheDocument();
    expect(screen.getByText("ICU")).toBeInTheDocument();
    expect(screen.getByText("สมชาย ใจดี")).toBeInTheDocument();
    expect(screen.getByText("dev-A")).toBeInTheDocument();
  });

  it("dismisses with a required reason after confirmation", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "ปิดรายการ" }));
    const confirm = screen.getByRole("button", { name: "ยืนยัน" });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText("เหตุผล"), { target: { value: "not_real" } });
    fireEvent.click(confirm);
    await waitFor(() => expect(dismissSyncConflict).toHaveBeenCalledWith("op-1", "not_real", undefined));
    await waitFor(() => expect(fetchSyncConflicts.mock.calls.length).toBeGreaterThan(1));
  });

  it("applies now after confirmation and disables while in flight", async () => {
    let release: () => void = () => undefined;
    applySyncConflictNow.mockReturnValue(new Promise<void>((r) => (release = r)));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "บันทึกทันที" }));
    expect(applySyncConflictNow).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "ยืนยัน" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "กำลังดำเนินการ..." })).toBeDisabled());
    expect(applySyncConflictNow).toHaveBeenCalledWith("op-1");
    release();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("handles 409 SYNC_OP_NOT_RESOLVABLE by refreshing", async () => {
    applySyncConflictNow.mockRejectedValue(apiError(409, "SYNC_OP_NOT_RESOLVABLE"));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "บันทึกทันที" }));
    fireEvent.click(screen.getByRole("button", { name: "ยืนยัน" }));
    expect(await screen.findByText(/ถูกดำเนินการไปแล้ว/)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(fetchSyncConflicts.mock.calls.length).toBeGreaterThan(1));
  });

  it("shows SYNC_APPLY_FAILED in the dialog and refreshes", async () => {
    applySyncConflictNow.mockRejectedValue(apiError(409, "SYNC_APPLY_FAILED"));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "บันทึกทันที" }));
    fireEvent.click(screen.getByRole("button", { name: "ยืนยัน" }));
    const box = await screen.findByText(/สถานะเครื่องเปลี่ยนไปแล้ว/);
    expect(box).toHaveClass("text-status-repair");
    expect(box).not.toHaveClass("bg-status-available/15");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(fetchSyncConflicts.mock.calls.length).toBeGreaterThan(1));
  });

  it("states which time apply-now will record", async () => {
    fetchSyncConflicts.mockResolvedValue(
      page([item(), item({ op_id: "op-2", result_code: "EQUIPMENT_NOT_AVAILABLE" })]),
    );
    renderPage();
    const buttons = await screen.findAllByRole("button", { name: "บันทึกทันที" });
    fireEvent.click(buttons[0]);
    expect(screen.getByRole("dialog")).toHaveTextContent(new Date("2026-09-28T00:00:00Z").toLocaleString("th-TH"));
    fireEvent.click(screen.getByRole("button", { name: "ยกเลิก" }));
    fireEvent.click(buttons[1]);
    expect(screen.getByRole("dialog")).toHaveTextContent("เวลาปัจจุบัน");
  });

  it("shows a truncation note when total exceeds shown items", async () => {
    fetchSyncConflicts.mockResolvedValue({ total: 250, limit: 100, offset: 0, items: [item()] });
    renderPage();
    expect(await screen.findByText("แสดง 1 จาก 250 รายการ")).toBeInTheDocument();
  });

  it("denies read-only users without calling the API", () => {
    mockUser = makeUser("read_only");
    renderPage();
    expect(screen.getByText("คุณไม่มีสิทธิ์เข้าถึงหน้านี้")).toBeInTheDocument();
    expect(fetchSyncConflicts).not.toHaveBeenCalled();
  });

  it("disables actions on admin-only rows for staff", async () => {
    fetchSyncConflicts.mockResolvedValue(page([item({ admin_only: true, result_code: "FORBIDDEN" })]));
    renderPage();
    expect(await screen.findByRole("button", { name: "ปิดรายการ" })).toBeDisabled();
  });

  it("D20: bulk dismiss button is admin-only and confirms before dismissing", async () => {
    mockUser = makeUser("equipment_pool_staff");
    const { unmount } = renderPage();
    await screen.findByText("BCM123");
    expect(screen.queryByText(/ปิดรายการจาก Sheet Sync ทั้งหมด/)).toBeNull();
    unmount();

    mockUser = makeUser("administrator");
    renderPage();
    const btn = await screen.findByRole("button", { name: "ปิดรายการจาก Sheet Sync ทั้งหมด (3)" });
    fireEvent.click(btn);
    expect(screen.getByRole("dialog")).toHaveTextContent("ไม่บันทึกเบิก/รับคืน");
    expect(dismissAllSheetSyncConflicts).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "ยืนยัน" }));
    await waitFor(() => expect(dismissAllSheetSyncConflicts).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(fetchSheetSyncOpenCount.mock.calls.length).toBeGreaterThan(1));
    expect(await screen.findByTestId("sync-review-message")).toHaveTextContent("3 รายการ");
  });

  it("dismissed tab is admin-only and reopens a single item with a reason", async () => {
    mockUser = makeUser("equipment_pool_staff");
    const { unmount } = renderPage();
    await screen.findByText("BCM123");
    expect(screen.queryByRole("tab", { name: "ที่ปิดแล้ว" })).toBeNull();
    unmount();

    mockUser = makeUser("administrator");
    fetchSyncConflicts.mockImplementation((p: { status?: string }) =>
      Promise.resolve(
        p?.status === "dismissed"
          ? page([item({ status: "resolved", resolution: "dismissed", dismiss_reason: "not_real" })])
          : page([item()]),
      ),
    );
    renderPage();
    fireEvent.click(await screen.findByRole("tab", { name: "ที่ปิดแล้ว" }));
    fireEvent.click(await screen.findByRole("button", { name: "เปิดคืน" }));
    const confirm = screen.getByRole("button", { name: "ยืนยัน" });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText("เหตุผล"), { target: { value: "ปิดผิด" } });
    fireEvent.click(confirm);
    await waitFor(() => expect(reopenSyncConflict).toHaveBeenCalledWith("op-1", "ปิดผิด"));
    expect(await screen.findByTestId("sync-review-message")).toHaveTextContent("เปิดคืนรายการเรียบร้อย");
    await waitFor(() => expect(fetchSheetSyncOpenCount.mock.calls.length).toBeGreaterThan(1));
  });

  it("bulk reopen of Sheet Sync items confirms with a required reason", async () => {
    mockUser = makeUser("administrator");
    fetchSyncConflicts.mockImplementation((p: { status?: string }) =>
      Promise.resolve(
        p?.status === "dismissed" ? page([item({ status: "resolved", resolution: "dismissed" })]) : page([item()]),
      ),
    );
    renderPage();
    fireEvent.click(await screen.findByRole("tab", { name: "ที่ปิดแล้ว" }));
    fireEvent.click(await screen.findByRole("button", { name: "เปิดคืนรายการ Sheet Sync ที่ปิดไว้" }));
    const confirm = screen.getByRole("button", { name: "ยืนยัน" });
    expect(confirm).toBeDisabled();
    expect(reopenAllSheetSyncConflicts).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("เหตุผล"), { target: { value: "ตรวจใหม่" } });
    fireEvent.click(confirm);
    await waitFor(() => expect(reopenAllSheetSyncConflicts).toHaveBeenCalledWith("ตรวจใหม่", expect.any(String)));
    expect(await screen.findByTestId("sync-review-message")).toHaveTextContent("2 รายการ");
  });

  it("bulk reopen: window defaults to today, preview count follows the window, 'all' warns", async () => {
    mockUser = makeUser("administrator");
    fetchSyncConflicts.mockImplementation((p: { status?: string }) =>
      Promise.resolve(
        p?.status === "dismissed" ? page([item({ status: "resolved", resolution: "dismissed" })]) : page([item()]),
      ),
    );
    fetchReopenSheetSyncCount.mockImplementation((since?: string) => Promise.resolve(since ? 5 : 236));
    renderPage();
    fireEvent.click(await screen.findByRole("tab", { name: "ที่ปิดแล้ว" }));
    fireEvent.click(await screen.findByRole("button", { name: "เปิดคืนรายการ Sheet Sync ที่ปิดไว้" }));
    const select = screen.getByLabelText("ช่วงเวลาที่ปิด") as HTMLSelectElement;
    expect(select.value).toBe("today");
    expect(Array.from(select.options).map((o) => o.text)).toEqual([
      "ปิดใน 1 ชั่วโมง",
      "ปิดวันนี้",
      "ปิดใน 7 วัน",
      "ทั้งหมด",
    ]);
    expect(await screen.findByText("จะเปิดคืน 5 รายการ")).toBeInTheDocument();
    expect(fetchReopenSheetSyncCount.mock.calls[0][0]).toEqual(expect.any(String));
    expect(screen.queryByRole("note")).toBeNull();
    fireEvent.change(select, { target: { value: "all" } });
    expect(await screen.findByText("จะเปิดคืน 236 รายการ")).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent("คำเตือน");
    fireEvent.change(screen.getByLabelText("เหตุผล"), { target: { value: "ตรวจใหม่" } });
    fireEvent.click(screen.getByRole("button", { name: "ยืนยัน" }));
    await waitFor(() => expect(reopenAllSheetSyncConflicts).toHaveBeenCalledWith("ตรวจใหม่", undefined));
  });

  it("shows Thai result-code label with raw code, falling back to the raw code", async () => {
    fetchSyncConflicts.mockResolvedValue(
      page([
        item({ op_id: "a", result_code: "TRANSACTION_ALREADY_RETURNED" }),
        item({ op_id: "b", result_code: "SOME_NEW_CODE" }),
      ]),
    );
    renderPage();
    expect(await screen.findByText("รับคืนซ้ำ (รับคืนไปแล้ว)")).toBeInTheDocument();
    expect(screen.getByText("TRANSACTION_ALREADY_RETURNED")).toBeInTheDocument();
    expect(screen.getByText("SOME_NEW_CODE")).toBeInTheDocument();
  });

  it("dismissed items show who/when/why instead of the bare reason, and the date filter refetches", async () => {
    mockUser = makeUser("administrator");
    fetchSyncConflicts.mockImplementation((p: { status?: string }) =>
      Promise.resolve(
        p?.status === "dismissed"
          ? page([
              item({
                status: "resolved",
                resolution: "dismissed",
                dismiss_reason: "already_recorded",
                resolved_by: { id: "u9", full_name: "สมหญิง" },
                resolved_at: "2026-11-29T03:00:00Z",
              }),
            ])
          : page([item()]),
      ),
    );
    renderPage();
    fireEvent.click(await screen.findByRole("tab", { name: "ที่ปิดแล้ว" }));
    const meta = await screen.findByTestId("dismissed-meta");
    expect(meta).toHaveTextContent(/^ปิดโดย สมหญิง · .+ · บันทึกไว้แล้ว$/);
    fireEvent.change(screen.getByLabelText("ปิดตั้งแต่วันที่"), { target: { value: "2026-11-29" } });
    await waitFor(() =>
      expect(fetchSyncConflicts).toHaveBeenCalledWith(
        expect.objectContaining({ status: "dismissed", resolved_from: "2026-11-28T17:00:00.000Z" }),
      ),
    );
  });

  it("TRANSACTION_ALREADY_RETURNED: no apply-now, shows hint, dismiss is primary, timeline kept", async () => {
    fetchSyncConflicts.mockResolvedValue(page([item({ result_code: "TRANSACTION_ALREADY_RETURNED" })]));
    renderPage();
    const dismiss = await screen.findByRole("button", { name: "ปิดรายการ" });
    expect(screen.queryByRole("button", { name: "บันทึกทันที" })).toBeNull();
    expect(screen.getByTestId("already-returned-hint")).toHaveTextContent(
      'รายการนี้รับคืนในแอปแล้ว กด "ปิดรายการ" ได้เลย',
    );
    expect(dismiss.className).toContain("bg-status-borrowed");
    expect(screen.getByRole("button", { name: "ดูลำดับเหตุการณ์" })).toBeInTheDocument();
  });

  it("other codes (EQUIPMENT_NOT_AVAILABLE) still offer apply-now and a plain dismiss", async () => {
    fetchSyncConflicts.mockResolvedValue(page([item({ result_code: "EQUIPMENT_NOT_AVAILABLE" })]));
    renderPage();
    const dismiss = await screen.findByRole("button", { name: "ปิดรายการ" });
    expect(screen.getByRole("button", { name: "บันทึกทันที" })).toBeInTheDocument();
    expect(screen.queryByTestId("already-returned-hint")).toBeNull();
    expect(dismiss.className).not.toContain("bg-status-borrowed");
  });
});
