import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PmcalPage } from "@/pages/PmcalPage";

const fetchPmcalJobs = vi.fn();
const fetchPmcalSummary = vi.fn();
const downloadPmcalExport = vi.fn();
const fetchPmcalCalendar = vi.fn();
const fetchPmcalByDepartment = vi.fn();
vi.mock("@/services/pmcal", () => ({
  fetchPmcalJobs: (...a: unknown[]) => fetchPmcalJobs(...a),
  fetchPmcalSummary: (...a: unknown[]) => fetchPmcalSummary(...a),
  downloadPmcalExport: (...a: unknown[]) => downloadPmcalExport(...a),
  fetchPmcalCalendar: (...a: unknown[]) => fetchPmcalCalendar(...a),
  fetchPmcalByDepartment: (...a: unknown[]) => fetchPmcalByDepartment(...a),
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
    downloadPmcalExport.mockReset();
    fetchPmcalCalendar.mockReset();
    fetchPmcalByDepartment.mockReset();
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

  it("exports CSV and Excel with the current filters", async () => {
    downloadPmcalExport.mockResolvedValue(undefined);
    renderPage();
    fireEvent.change(await screen.findByLabelText("ประเภท"), { target: { value: "CAL" } });
    fireEvent.click(screen.getByRole("button", { name: "ส่งออก CSV" }));
    await waitFor(() => expect(downloadPmcalExport).toHaveBeenCalledWith({ kind: "CAL" }, "csv"));
    fireEvent.click(screen.getByRole("button", { name: "ส่งออก Excel" }));
    await waitFor(() => expect(downloadPmcalExport).toHaveBeenLastCalledWith({ kind: "CAL" }, "xlsx"));
  });

  it("calendar shows counts per day and a day click filters the list", async () => {
    const month = new Date().toISOString().slice(0, 7);
    fetchPmcalCalendar.mockResolvedValue([
      { day: `${month}-05`, kind: "PM", total: 2, done: 0, overdue: 1, due: 1 },
      { day: `${month}-05`, kind: "CAL", total: 1, done: 1, overdue: 0, due: 0 },
    ]);
    renderPage();
    fireEvent.click(await screen.findByRole("tab", { name: "ปฏิทิน" }));
    const cell = await screen.findByTestId(`day-${month}-05`);
    await waitFor(() => expect(cell).toHaveTextContent("PM 2"));
    expect(cell).toHaveTextContent("CAL 1");
    expect(cell).toHaveTextContent("เลย 1");
    expect(screen.getByTestId(`day-${month}-06`)).toBeDisabled();
    fireEvent.click(cell);
    await waitFor(() =>
      expect(fetchPmcalJobs).toHaveBeenLastCalledWith(
        expect.objectContaining({ plan_from: `${month}-05`, plan_to: `${month}-05` }), 0, 50,
      ),
    );
    expect(screen.getByRole("tab", { name: "รายการ" })).toHaveAttribute("aria-selected", "true");
  });

  it("calendar moves between months", async () => {
    fetchPmcalCalendar.mockResolvedValue([]);
    renderPage();
    fireEvent.click(await screen.findByRole("tab", { name: "ปฏิทิน" }));
    await waitFor(() => expect(fetchPmcalCalendar).toHaveBeenCalled());
    const first = fetchPmcalCalendar.mock.calls[0][0] as string;
    fireEvent.click(screen.getByRole("button", { name: "เดือนถัดไป" }));
    await waitFor(() => expect(fetchPmcalCalendar.mock.calls[fetchPmcalCalendar.mock.calls.length - 1][0]).not.toBe(first));
  });

  it("by-department shows counts and a click filters the list", async () => {
    fetchPmcalByDepartment.mockResolvedValue([
      { department: "ER", total: 4, done: 1, overdue: 2, due: 1 },
      { department: null, total: 1, done: 0, overdue: 0, due: 1 },
    ]);
    renderPage();
    fireEvent.click(await screen.findByRole("tab", { name: "ตามหน่วยงาน" }));
    const er = await screen.findByRole("button", { name: "ER" });
    expect(screen.getByText("(ไม่ระบุ)")).toBeInTheDocument();
    fireEvent.click(er);
    await waitFor(() =>
      expect(fetchPmcalJobs).toHaveBeenLastCalledWith(expect.objectContaining({ department: "ER" }), 0, 50),
    );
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

describe("PmcalPage reschedule column", () => {
  it("shows the current reschedule on the row", async () => {
    fetchPmcalSummary.mockResolvedValue(summary());
    fetchPmcalJobs.mockResolvedValue({
      items: [job("9", { reschedule: { new_date: "2026-12-20", new_time: "09:30:00", reason: "bme" }, reschedule_count: 2 })],
      total: 1, last_synced_at: null,
    });
    renderPage();
    const btns = await screen.findAllByRole("button", { name: "เลื่อนนัด 9" });
    expect(btns[0]).toHaveTextContent("09:30");
    expect(btns[0]).toHaveTextContent("(2)");
  });
});
