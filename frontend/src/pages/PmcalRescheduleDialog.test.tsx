import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PmcalRescheduleDialog } from "@/pages/PmcalRescheduleDialog";
import type { PmcalJob } from "@/services/pmcal";

let role = "equipment_pool_staff";
vi.mock("@/hooks/useAuth", async (orig) => ({
  ...(await orig<typeof import("@/hooks/useAuth")>()),
  useAuth: () => ({ user: { role } }),
}));

const fetchPmcalReschedules = vi.fn();
const addPmcalReschedule = vi.fn();
const cancelPmcalReschedule = vi.fn();
vi.mock("@/services/pmcal", async (orig) => ({
  ...(await orig<typeof import("@/services/pmcal")>()),
  fetchPmcalReschedules: (...a: unknown[]) => fetchPmcalReschedules(...a),
  addPmcalReschedule: (...a: unknown[]) => addPmcalReschedule(...a),
  cancelPmcalReschedule: (...a: unknown[]) => cancelPmcalReschedule(...a),
}));

const job = { id: "j1", kind: "PM", work_order: "WO-1", bcm_code: "B-1", equipment_name: "Pump", plan_date: "2026-12-01" } as PmcalJob;

const row = (id: string, over: Record<string, unknown> = {}) => ({
  id, new_date: "2026-12-20", new_time: null, reason: "bme", note: null, created_by_name: "Staff A",
  created_at: "2026-12-19T03:00:00Z", cancelled_at: null, cancelled_by_name: null, current: false, ...over,
});

function renderDialog(onClose = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <PmcalRescheduleDialog job={job} onClose={onClose} />
    </QueryClientProvider>,
  );
  return onClose;
}

describe("PmcalRescheduleDialog", () => {
  beforeEach(() => {
    role = "equipment_pool_staff";
    fetchPmcalReschedules.mockReset().mockResolvedValue([]);
    addPmcalReschedule.mockReset();
    cancelPmcalReschedule.mockReset();
  });

  it("adds a reschedule; 'other' needs a note", async () => {
    addPmcalReschedule.mockResolvedValue([row("r1", { current: true, reason: "other", note: "รอคิว" })]);
    renderDialog();
    expect(await screen.findByText("ยังไม่เคยเลื่อน")).toBeInTheDocument();
    const save = screen.getByRole("button", { name: "บันทึกการเลื่อน" });
    fireEvent.change(screen.getByLabelText("วันที่ใหม่"), { target: { value: "2026-12-20" } });
    fireEvent.change(screen.getByLabelText("เหตุผล"), { target: { value: "other" } });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/หมายเหตุ/), { target: { value: " รอคิว " } });
    fireEvent.change(screen.getByLabelText("เวลา (ไม่บังคับ)"), { target: { value: "09:30" } });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() =>
      expect(addPmcalReschedule).toHaveBeenCalledWith("j1", {
        new_date: "2026-12-20", new_time: "09:30", reason: "other", note: "รอคิว",
      }),
    );
    expect(await screen.findByText("ใช้อยู่")).toBeInTheDocument();
    expect(screen.getByText(/อื่นๆ · รอคิว/)).toBeInTheDocument();
  });

  it("shows history and cancels a row", async () => {
    fetchPmcalReschedules.mockResolvedValue([row("r2", { current: true }), row("r1", { new_date: "2026-12-10" })]);
    cancelPmcalReschedule.mockResolvedValue([
      row("r2", { cancelled_at: "2026-12-19T04:00:00Z", cancelled_by_name: "Admin" }),
      row("r1", { new_date: "2026-12-10", current: true }),
    ]);
    renderDialog();
    expect(await screen.findAllByTestId("resched-row")).toHaveLength(2);
    fireEvent.click(screen.getAllByRole("button", { name: "ยกเลิกการเลื่อนนี้" })[0]);
    await waitFor(() => expect(cancelPmcalReschedule).toHaveBeenCalledWith("r2"));
    expect(await screen.findByText("ยกเลิกแล้ว")).toBeInTheDocument();
    expect(screen.getByText(/ยกเลิกโดย Admin/)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "ยกเลิกการเลื่อนนี้" })).toHaveLength(1);
  });

  it("read-only users see history but cannot add or cancel", async () => {
    role = "read_only";
    fetchPmcalReschedules.mockResolvedValue([row("r1", { current: true })]);
    renderDialog();
    expect(await screen.findAllByTestId("resched-row")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "บันทึกการเลื่อน" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "ยกเลิกการเลื่อนนี้" })).not.toBeInTheDocument();
  });

  it("shows the server error", async () => {
    addPmcalReschedule.mockRejectedValue(new Error("boom"));
    renderDialog();
    fireEvent.change(await screen.findByLabelText("วันที่ใหม่"), { target: { value: "2026-12-20" } });
    fireEvent.change(screen.getByLabelText("เหตุผล"), { target: { value: "bme" } });
    fireEvent.click(screen.getByRole("button", { name: "บันทึกการเลื่อน" }));
    expect(await screen.findByText(/boom|ผิดพลาด|error/i)).toBeInTheDocument();
  });
});
