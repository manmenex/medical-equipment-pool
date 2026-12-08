import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DefectiveReportPage } from "@/pages/DefectiveReportPage";

const fetchDefective = vi.fn();
const changeEquipmentStatus = vi.fn();
let mockRole = "equipment_pool_staff";
vi.mock("@/services/equipment", () => ({ changeEquipmentStatus: (...a: unknown[]) => changeEquipmentStatus(...a) }));
vi.mock("@/hooks/useAuth", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/useAuth")>("@/hooks/useAuth");
  return { ...actual, useAuth: () => ({ user: { role: mockRole }, isAuthenticated: true, isLoading: false }) };
});
const listCategories = vi.fn();
vi.mock("@/services/defectiveReport", () => ({ fetchDefective: (...a: unknown[]) => fetchDefective(...a) }));
vi.mock("@/services/masterData", () => ({ listCategories: () => listCategories() }));

const row = (id: string, over: Record<string, unknown> = {}) => ({
  equipment_id: `eq-${id}`,
  bcm_code: `BCM-${id}`,
  equipment_name: `Pump ${id}`,
  category: "Infusion",
  brand: "Acme",
  model: "M1",
  source_badge: null,
  transaction_no: `T-${id}`,
  received_at: "2026-12-01T03:00:00+07:00",
  receipt_ward: "Ward B",
  dispatch_ward: "Ward A",
  receiver: "สมชาย",
  notes: "leaks",
  days_since: 5,
  defect_reason: "จอแตก/หน้าจอเสีย",
  marked_at: "2026-12-01T03:00:00+07:00",
  marked_by: "สมชาย",
  source: "receipt",
  ...over,
});

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <DefectiveReportPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe("DefectiveReportPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRole = "equipment_pool_staff";
    listCategories.mockResolvedValue([{ id: "c1", name: "Infusion" }]);
    fetchDefective.mockResolvedValue({
      total: 2,
      items: [
        row("1"),
        row("2", {
          receipt_ward: null,
          dispatch_ward: null,
          receiver: null,
          notes: null,
          received_at: null,
          days_since: null,
        }),
      ],
    });
  });

  it("shows the count and every column, linking BCM to equipment detail", async () => {
    renderPage();
    expect(await screen.findByText("รวม 2 เครื่อง")).toBeInTheDocument();
    const table = screen.getByTestId("defective-table");
    const link = within(table).getByRole("link", { name: "BCM-1" });
    expect(link).toHaveAttribute("href", "/equipment/eq-1");
    for (const h of ["เหตุผล", "วันที่เสีย", "Ward ที่คืน", "Ward ที่เบิก", "ผู้รับ", "หมายเหตุ", "ยี่ห้อ/รุ่น"]) {
      expect(within(table).getByRole("columnheader", { name: h })).toBeInTheDocument();
    }
    expect(within(table).getAllByText("Acme M1").length).toBe(2);
    expect(within(table).getByText("Ward B")).toBeInTheDocument();
    expect(within(table).getByText("leaks")).toBeInTheDocument();
    expect(within(table).getAllByText("จอแตก/หน้าจอเสีย").length).toBeGreaterThan(0);
  });

  it("shows time, who and reason of a manual mark that has no receipt", async () => {
    fetchDefective.mockResolvedValue({
      total: 1,
      items: [
        row("9", {
          transaction_no: null, received_at: null, receipt_ward: null, dispatch_ward: null, receiver: null, notes: null,
          source: "manual", defect_reason: "Alarm/Error", marked_by: "สมหญิง", marked_at: "2026-12-05T10:00:00+07:00",
        }),
      ],
    });
    renderPage();
    const table = await screen.findByTestId("defective-table");
    expect(within(table).getByText("Alarm/Error")).toBeInTheDocument();
    expect(within(table).getByText("สมหญิง")).toBeInTheDocument();
    expect(within(table).queryByText("-", { selector: "td:nth-child(5)" })).not.toBeInTheDocument();
    const cards = within(screen.getByTestId("defective-cards")).getAllByRole("listitem");
    expect(within(cards[0]).getByText("เหตุผล").nextElementSibling).toHaveTextContent("Alarm/Error");
  });

  it("D41: pool staff can close a defective job with an optional note, then the list refreshes", async () => {
    changeEquipmentStatus.mockResolvedValue({});
    const user = userEvent.setup();
    renderPage();
    const table = await screen.findByTestId("defective-table");
    await user.click(within(table).getByRole("button", { name: /ใช้งานได้แล้ว BCM-1/ }));
    const dialog = screen.getByRole("dialog", { name: "ใช้งานได้แล้ว" });
    await user.type(within(dialog).getByRole("textbox"), "ซ่อมแล้ว");
    fetchDefective.mockResolvedValue({ total: 1, items: [row("2")] });
    await user.click(within(dialog).getByRole("button", { name: "ยืนยัน" }));
    await waitFor(() => expect(changeEquipmentStatus).toHaveBeenCalledWith("eq-1", "available_at_pool", "ซ่อมแล้ว"));
    expect(await screen.findByText("รวม 1 เครื่อง")).toBeInTheDocument();
  });

  it("links to the history, overall and per device", async () => {
    renderPage();
    await screen.findByTestId("defective-table");
    expect(screen.getByRole("link", { name: "ดูประวัติ" })).toHaveAttribute("href", "/reports/defective/history");
    const table = screen.getByTestId("defective-table");
    expect(within(table).getByRole("link", { name: "ประวัติเครื่อง BCM-1" })).toHaveAttribute(
      "href",
      "/reports/defective/history?equipment_id=eq-1"
    );
  });

  it("a read-only viewer gets no close button", async () => {
    mockRole = "read_only";
    renderPage();
    await screen.findByTestId("defective-table");
    expect(screen.queryByRole("button", { name: /ใช้งานได้แล้ว/ })).not.toBeInTheDocument();
  });

  it("renders a mobile card per device with dashes for missing receipt data", async () => {
    renderPage();
    await screen.findByText("รวม 2 เครื่อง");
    const cards = within(screen.getByTestId("defective-cards")).getAllByRole("listitem");
    expect(cards).toHaveLength(2);
    expect(within(cards[0]).getByText("Ward ที่คืน").nextElementSibling).toHaveTextContent("Ward B");
    expect(within(cards[1]).getByText("Ward ที่คืน").nextElementSibling).toHaveTextContent("-");
  });

  it("refetches with the chosen equipment type", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("รวม 2 เครื่อง");
    expect(fetchDefective).toHaveBeenLastCalledWith("");
    await screen.findByRole("option", { name: "Infusion" });
    await user.selectOptions(screen.getByLabelText("ชนิดเครื่อง"), "c1");
    await waitFor(() => expect(fetchDefective).toHaveBeenLastCalledWith("c1"));
  });

  it("shows an empty message", async () => {
    fetchDefective.mockResolvedValue({ total: 0, items: [] });
    renderPage();
    expect(await screen.findByText("ไม่มีเครื่องชำรุด")).toBeInTheDocument();
  });
});
