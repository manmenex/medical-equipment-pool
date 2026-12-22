import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { NsmartMismatchesPage } from "@/pages/NsmartMismatchesPage";

const fetchNsmartMismatches = vi.fn();
vi.mock("@/services/nsmartMismatches", () => ({ fetchNsmartMismatches: () => fetchNsmartMismatches() }));

const row = (code: string, kind: string, over: Record<string, unknown> = {}) => ({
  bcm_code: code,
  kind,
  nsmart_dept: "W5A",
  nsmart_order: "BR-1",
  nsmart_borrowed_at: "2026-12-05 14:30",
  equipment_id: `eq-${code}`,
  equipment_name: `Pump ${code}`,
  mep_status: "available_at_pool",
  mep_open_dispatch: false,
  mep_ward: null,
  maybe_resolved: false,
  ...over,
});

const report = (over: Record<string, unknown> = {}) => ({
  has_snapshot: true,
  snapshot_at: "2026-12-06T10:00:00+07:00",
  received_at: "2026-12-06T10:00:05+07:00",
  age_minutes: 5,
  stale: false,
  total: 3,
  items: [
    row("A1", "nsmart_lent_mep_returned"),
    row("B1", "mep_out_nsmart_not_lent", { mep_status: "issued_to_ward", mep_ward: "Ward 5A", mep_open_dispatch: true, maybe_resolved: true }),
    row("U1", "ward_differs", { equipment_id: null, equipment_name: null, mep_status: null }),
  ],
  ...over,
});

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <NsmartMismatchesPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe("NsmartMismatchesPage", () => {
  beforeEach(() => vi.clearAllMocks());

  it("groups by kind with Thai labels, links known devices and flags maybe-resolved", async () => {
    fetchNsmartMismatches.mockResolvedValue(report());
    renderPage();
    expect(await screen.findByText(/N Smart ยังถูกยืม แต่ระบบนี้คืนแล้ว \(1\)/)).toBeInTheDocument();
    expect(screen.getByText(/ระบบนี้ยังเบิกอยู่ แต่ N Smart ไม่ถูกยืม \(1\)/)).toBeInTheDocument();
    expect(screen.getByText(/หน่วยงานไม่ตรงกัน \(1\)/)).toBeInTheDocument();
    const table = screen.getByTestId("table-nsmart_lent_mep_returned");
    expect(within(table).getByRole("link", { name: "A1" })).toHaveAttribute("href", "/equipment/eq-A1");
    expect(within(table).getByText("BR-1")).toBeInTheDocument();
    expect(screen.getAllByText("อาจแก้แล้ว").length).toBeGreaterThan(0);
    expect(screen.getAllByText("ไม่พบเครื่องในระบบ").length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: "U1" })).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByTestId("cards-ward_differs")).toBeInTheDocument();
  });

  it("shows the stale banner when the snapshot is older than 1 hour", async () => {
    fetchNsmartMismatches.mockResolvedValue(report({ stale: true, age_minutes: 90 }));
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("เก่ากว่า 1 ชั่วโมง");
  });

  it("explains when no report has arrived and when the list is empty", async () => {
    fetchNsmartMismatches.mockResolvedValue({ has_snapshot: false, snapshot_at: null, received_at: null, age_minutes: null, stale: false, total: 0, items: [] });
    const { unmount } = renderPage();
    expect(await screen.findByText(/ยังไม่มีข้อมูลจากเครื่องมือคีย์ N Smart/)).toBeInTheDocument();
    unmount();
    fetchNsmartMismatches.mockResolvedValue(report({ total: 0, items: [] }));
    renderPage();
    expect(await screen.findByText("ไม่พบรายการที่ไม่ตรงกัน")).toBeInTheDocument();
  });
});
