import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DefectiveHistoryPage } from "@/pages/DefectiveHistoryPage";

const fetchDefectiveHistory = vi.fn();
const listCategories = vi.fn();
vi.mock("@/services/defectiveReport", () => ({
  fetchDefectiveHistory: (...a: unknown[]) => fetchDefectiveHistory(...a),
}));
vi.mock("@/services/masterData", () => ({ listCategories: () => listCategories() }));

const row = (id: string, over: Record<string, unknown> = {}) => ({
  equipment_id: `eq-${id}`,
  bcm_code: `BCM-${id}`,
  equipment_name: `Pump ${id}`,
  category: "Infusion",
  brand: "Acme",
  model: "M1",
  source_badge: null,
  defect_started_at: "2026-12-01T03:00:00+07:00",
  defect_source: "receipt",
  defect_reason: "จอแตก/หน้าจอเสีย",
  marked_by: "สมชาย",
  transaction_no: `T-${id}`,
  receipt_ward: "Ward B",
  dispatch_ward: "Ward A",
  ended_at: "2026-12-03T10:00:00+07:00",
  end_kind: "usable",
  fix_note: "เปลี่ยนจอแล้ว",
  ended_by: "สมหญิง",
  duration_days: 2,
  ongoing: false,
  ...over,
});

function renderPage(url = "/reports/defective/history") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[url]}>
        <DefectiveHistoryPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe("DefectiveHistoryPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listCategories.mockResolvedValue([{ id: "c1", name: "Infusion" }]);
    fetchDefectiveHistory.mockResolvedValue({
      total: 4,
      items: [
        row("1"),
        row("2", {
          defect_source: "manual", defect_reason: null, marked_by: null, receipt_ward: null,
          ended_at: null, end_kind: "ongoing", fix_note: null, ended_by: null, duration_days: 0, ongoing: true,
        }),
        row("3", { end_kind: "decommissioned", fix_note: "ซ่อมไม่คุ้ม", duration_days: 12 }),
        row("4", { end_kind: "dispatched", fix_note: null, duration_days: 7 }),
      ],
    });
  });

  it("lists episodes with how each ended, duration, and dashes for missing reason", async () => {
    renderPage();
    expect(await screen.findByText("รวม 4 รายการ")).toBeInTheDocument();
    const table = screen.getByTestId("defective-history-table");
    expect(within(table).getByRole("link", { name: "BCM-1" })).toHaveAttribute("href", "/equipment/eq-1");
    expect(within(table).getByText("เปลี่ยนจอแล้ว")).toBeInTheDocument();
    expect(within(table).getByText(/^ใช้งานได้แล้ว /)).toBeInTheDocument();
    expect(within(table).getByText("ยังชำรุดอยู่")).toBeInTheDocument();
    expect(within(table).getByText(/^จำหน่ายออก /)).toBeInTheDocument();
    expect(within(table).getByText(/^เบิกออกขณะชำรุด /)).toBeInTheDocument();
    expect(within(table).getByText("2 วัน")).toBeInTheDocument();
    expect(within(table).getByText("น้อยกว่า 1 วัน")).toBeInTheDocument();
    expect(within(table).getByText("12 วัน")).toBeInTheDocument();
    const rows = within(table).getAllByRole("row");
    expect(within(rows[2]).getAllByText("-").length).toBeGreaterThanOrEqual(3); // reason, who, ward, fix note
  });

  it("renders mobile cards with the same facts and a per-device link", async () => {
    renderPage();
    await screen.findByText("รวม 4 รายการ");
    const cards = within(screen.getByTestId("defective-history-cards")).getAllByRole("listitem");
    expect(cards).toHaveLength(4);
    expect(within(cards[0]).getByText("วิธีแก้ไข").nextElementSibling).toHaveTextContent("เปลี่ยนจอแล้ว");
    expect(within(cards[1]).getByText("สิ้นสุด").nextElementSibling).toHaveTextContent("ยังชำรุดอยู่");
    expect(within(cards[1]).getByText("เหตุผล").nextElementSibling).toHaveTextContent("-");
    expect(within(cards[0]).getByRole("link", { name: /ประวัติเครื่อง BCM-1/ })).toHaveAttribute(
      "href",
      "/reports/defective/history?equipment_id=eq-1"
    );
  });

  it("per-device view passes equipment_id from the URL", async () => {
    renderPage("/reports/defective/history?equipment_id=eq-9");
    await screen.findByText("รวม 4 รายการ");
    expect(fetchDefectiveHistory).toHaveBeenCalledWith(expect.objectContaining({ equipmentId: "eq-9" }));
    expect(screen.getByText("แสดงเฉพาะเครื่องนี้")).toBeInTheDocument();
  });

  it("refetches with type, BCM search and date range", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("รวม 4 รายการ");
    await user.selectOptions(screen.getByLabelText("ชนิดเครื่อง"), "c1");
    await waitFor(() => expect(fetchDefectiveHistory).toHaveBeenLastCalledWith(expect.objectContaining({ categoryId: "c1" })));
    await user.type(screen.getByLabelText("ค้นหา BCM"), "12");
    await waitFor(() => expect(fetchDefectiveHistory).toHaveBeenLastCalledWith(expect.objectContaining({ bcm: "12" })));
    await user.type(screen.getByLabelText("ตั้งแต่วันที่"), "2026-12-01");
    await user.type(screen.getByLabelText("ถึงวันที่"), "2026-12-05");
    await waitFor(() =>
      expect(fetchDefectiveHistory).toHaveBeenLastCalledWith(
        expect.objectContaining({ dateFrom: "2026-12-01", dateTo: "2026-12-05" })
      )
    );
  });

  it("shows an empty message", async () => {
    fetchDefectiveHistory.mockResolvedValue({ total: 0, items: [] });
    renderPage();
    expect(await screen.findByText("ไม่มีประวัติเครื่องชำรุด")).toBeInTheDocument();
  });
});
