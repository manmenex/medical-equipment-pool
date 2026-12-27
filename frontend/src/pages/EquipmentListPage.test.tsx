import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EquipmentListPage } from "@/pages/EquipmentListPage";
import type { Equipment } from "@/types";

const searchEquipment = vi.fn();
vi.mock("@/services/equipment", () => ({ searchEquipment: (...a: unknown[]) => searchEquipment(...a) }));
vi.mock("@/services/masterData", () => ({ listCategories: () => Promise.resolve([]) }));

function eq(i: number, over: Partial<Equipment> = {}): Equipment {
  return {
    id: `eq-${i}`,
    asset_number: null,
    serial_number: null,
    equipment_name: `Device ${i}`,
    category_id: null,
    brand: null,
    model: null,
    department_owner_id: null,
    current_location_id: null,
    status: "available_at_pool",
    bcm_code: null,
    pm_due_date: null,
    cal_due_date: null,
    created_at: "",
    updated_at: "",
    equipment_source: "pool",
    owner_company: null,
    due_back_date: null,
    has_charger: false,
    has_clamp: false,
    returned_to_owner_at: null,
    ...over,
  } as Equipment;
}

function wrap() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <EquipmentListPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => searchEquipment.mockReset().mockResolvedValue({ items: [], next_cursor: null, total: 0 }));
afterEach(() => vi.clearAllMocks());

describe("EquipmentListPage UX", () => {
  it("search input is full width and not in the wrapping filter row", () => {
    wrap();
    const input = screen.getByLabelText("ค้นหาเครื่องมือ");
    expect(input.className).toContain("w-full");
    const filterRow = screen.getByLabelText("ประเภทเครื่อง").parentElement;
    expect(input.parentElement).not.toBe(filterRow);
    expect(filterRow?.className).toContain("flex-wrap");
  });

  it("shows the BCM code labelled and never a lone dash", async () => {
    searchEquipment.mockResolvedValue({
      items: [eq(1, { bcm_code: "13748", equipment_source: "loan" }), eq(2, { serial_number: "SN9" })],
      next_cursor: null,
      total: 2,
    });
    wrap();
    expect(await screen.findByText("รหัส 13748")).toBeInTheDocument();
    expect(screen.getByText("SN SN9")).toBeInTheDocument();
    expect(screen.queryByText("-")).toBeNull();
    expect(document.body.textContent).not.toContain("- ·");
  });

  it("debounces text search", async () => {
    wrap();
    await waitFor(() => expect(searchEquipment).toHaveBeenCalledTimes(1));
    await userEvent.type(screen.getByLabelText("ค้นหาเครื่องมือ"), "pump");
    expect(searchEquipment).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(searchEquipment).toHaveBeenLastCalledWith(expect.objectContaining({ q: "pump" })));
    expect(searchEquipment).toHaveBeenCalledTimes(2);
  });

  it("renders at most 50 cards and reveals more with แสดงเพิ่ม", async () => {
    const all = Array.from({ length: 120 }, (_, i) => eq(i));
    searchEquipment.mockImplementation((params?: { cursor?: string | null }) => {
      const cursor = params?.cursor;
      const start = cursor ? Number(cursor) : 0;
      const end = Math.min(start + 50, 120);
      return Promise.resolve({ items: all.slice(start, end), next_cursor: end < 120 ? String(end) : null, total: 120 });
    });
    wrap();
    await screen.findByText("Device 0");
    expect(screen.getAllByRole("link")).toHaveLength(50);
    await userEvent.click(screen.getByRole("button", { name: "แสดงเพิ่ม" }));
    await waitFor(() => expect(screen.getAllByRole("link")).toHaveLength(100));
    await userEvent.click(screen.getByRole("button", { name: "แสดงเพิ่ม" }));
    await waitFor(() => expect(screen.getAllByRole("link")).toHaveLength(120));
    expect(screen.queryByRole("button", { name: "แสดงเพิ่ม" })).toBeNull();
  });
});

describe("D61 N Smart loan badge + filter", () => {
  it("shows borrowed / returned / unknown badges", async () => {
    const read_at = new Date(Date.now() - 5 * 60_000).toISOString();
    searchEquipment.mockResolvedValue({
      items: [
        eq(1, { nsmart_loan: { state: "borrowed", slip_no: "S1", department: "Ward 5", read_at } }),
        eq(2, { nsmart_loan: { state: "returned", slip_no: null, department: null, read_at } }),
        eq(3, { nsmart_loan: null }),
      ],
      next_cursor: null,
      total: 3,
    });
    wrap();
    expect(await screen.findByText(/N Smart: ยืมค้าง · ใบ S1 · แผนก Ward 5 · 5 นาทีที่แล้ว/)).toBeTruthy();
    expect(screen.getByText(/N Smart: คืนแล้ว · 5 นาทีที่แล้ว/)).toBeTruthy();
    expect(screen.getByText("N Smart: ไม่ทราบ")).toBeTruthy();
  });

  it("stale row shows unknown with last-seen time", async () => {
    const read_at = new Date(Date.now() - 30 * 60_000).toISOString();
    searchEquipment.mockResolvedValue({
      items: [eq(1, { nsmart_loan: { current: false, state: null, slip_no: null, department: null, read_at } })],
      next_cursor: null,
      total: 1,
    });
    wrap();
    expect(await screen.findByText("N Smart: ไม่ทราบ · 30 นาทีที่แล้ว")).toBeTruthy();
  });

  it("filter toggle sends nsmart_mismatch=true", async () => {
    wrap();
    await userEvent.click(screen.getByLabelText("ไม่ตรงกับระบบ"));
    await waitFor(() =>
      expect(searchEquipment).toHaveBeenLastCalledWith(expect.objectContaining({ nsmart_mismatch: true })),
    );
  });
});
