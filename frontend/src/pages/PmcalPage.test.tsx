import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PmcalPage } from "@/pages/PmcalPage";

const fetchPmcalJobs = vi.fn();
const fetchPmcalSummary = vi.fn();
const downloadPmcalCsv = vi.fn();
vi.mock("@/services/pmcal", () => ({
  fetchPmcalJobs: (...a: unknown[]) => fetchPmcalJobs(...a),
  fetchPmcalSummary: (...a: unknown[]) => fetchPmcalSummary(...a),
  downloadPmcalCsv: (...a: unknown[]) => downloadPmcalCsv(...a),
}));

const job = (wo: string, over: Record<string, unknown> = {}) => ({
  id: `id-${wo}`, kind: "PM", work_order: wo, item_no: "1", bcm_code: `BCM-${wo}`, equipment_name: `Pump ${wo}`,
  department: "ICU", brand: null, model: null, serial_number: null, risk_level: null, job_type: null, vendor: null,
  team: null, frequency_months: 12, plan_date: "2026-12-10", complete_date: null, job_status: "Open", result: null,
  has_attachment: null, pmcal_year: 2026, state: "overdue", pool_equipment_id: null, synced_at: "2026-12-15T03:00:00Z",
  ...over,
});

const summary = (over: Record<string, unknown> = {}) => ({
  kinds: [
    { kind: "PM", total: 3, done: 1, overdue: 1, due: 1, due_this_month: 1 },
    { kind: "CAL", total: 1, done: 0, overdue: 0, due: 1, due_this_month: 0 },
  ],
  departments: ["ER", "ICU"], years: [2026, 2025], last_synced_at: "2026-12-15T03:00:00Z", ...over,
});

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <PmcalPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("PmcalPage", () => {
  beforeEach(() => {
    fetchPmcalJobs.mockReset();
    fetchPmcalSummary.mockReset();
    downloadPmcalCsv.mockReset();
    fetchPmcalSummary.mockResolvedValue(summary());
    fetchPmcalJobs.mockResolvedValue({
      items: [job("1", { pool_equipment_id: "eq-1" }), job("2", { state: "done", complete_date: "2026-12-11", has_attachment: true })],
      total: 2, last_synced_at: "2026-12-15T03:00:00Z",
    });
  });

  it("shows the summary per kind and the jobs with derived state and Pool link", async () => {
    renderPage();
    expect(await screen.findByTestId("summary-PM")).toHaveTextContent("PM · ทั้งหมด 3");
    const table = await screen.findByTestId("pmcal-table");
    expect(within(table).getByText("BCM-1").closest("a")).toHaveAttribute("href", "/equipment/eq-1");
    expect(within(table).getByText("BCM-2").closest("a")).toBeNull();
    expect(within(table).getByText("เลยกำหนด")).toBeInTheDocument();
    expect(within(table).getByText("เสร็จแล้ว")).toBeInTheDocument();
    expect(within(table).getByText("มี")).toBeInTheDocument();
    expect(screen.getByText("พบ 2 รายการ")).toBeInTheDocument();
  });

  it("summary buttons and filters reach the API and reset paging", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "เลยกำหนด 1" }));
    await waitFor(() => expect(fetchPmcalJobs).toHaveBeenLastCalledWith({ kind: "PM", state: "overdue" }, 0, 50));
    fireEvent.change(screen.getByLabelText("หน่วยงาน"), { target: { value: "ER" } });
    await waitFor(() =>
      expect(fetchPmcalJobs).toHaveBeenLastCalledWith({ kind: "PM", state: "overdue", department: "ER" }, 0, 50),
    );
    expect(fetchPmcalSummary).toHaveBeenLastCalledWith(undefined, "ER");
  });

  it("exports CSV with the current filters", async () => {
    downloadPmcalCsv.mockResolvedValue(undefined);
    renderPage();
    fireEvent.change(await screen.findByLabelText("ประเภท"), { target: { value: "CAL" } });
    fireEvent.click(screen.getByRole("button", { name: "ส่งออก CSV" }));
    await waitFor(() => expect(downloadPmcalCsv).toHaveBeenCalledWith({ kind: "CAL" }));
  });

  it("pages through results", async () => {
    fetchPmcalJobs.mockResolvedValue({ items: [job("1")], total: 120, last_synced_at: null });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "ถัดไป" }));
    await waitFor(() => expect(fetchPmcalJobs).toHaveBeenLastCalledWith({}, 50, 50));
  });

  it("says when N Smart has sent nothing yet", async () => {
    fetchPmcalSummary.mockResolvedValue(summary({
      kinds: [
        { kind: "PM", total: 0, done: 0, overdue: 0, due: 0, due_this_month: 0 },
        { kind: "CAL", total: 0, done: 0, overdue: 0, due: 0, due_this_month: 0 },
      ],
      departments: [], years: [], last_synced_at: null,
    }));
    fetchPmcalJobs.mockResolvedValue({ items: [], total: 0, last_synced_at: null });
    renderPage();
    expect(await screen.findByText("ยังไม่มีข้อมูล PM/CAL จาก N Smart")).toBeInTheDocument();
    expect(screen.queryByTestId("summary-PM")).toBeNull();
  });
});

describe("PmcalPage search", () => {
  it("waits for a pause before searching", async () => {
    fetchPmcalSummary.mockResolvedValue(summary());
    fetchPmcalJobs.mockResolvedValue({ items: [], total: 0, last_synced_at: null });
    renderPage();
    const box = await screen.findByLabelText("ค้นหา");
    fireEvent.change(box, { target: { value: "B" } });
    fireEvent.change(box, { target: { value: "BCM" } });
    await waitFor(() => expect(fetchPmcalJobs).toHaveBeenLastCalledWith({ q: "BCM" }, 0, 50));
    expect(fetchPmcalJobs.mock.calls.some((c) => (c[0] as { q?: string }).q === "B")).toBe(false);
  });
});
