import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CorrectionNotes, MonitorPage, correctionFocus, groupEvents } from "@/pages/MonitorPage";
import type { MonitorEvent } from "@/services/monitor";

const fetchMonitorEvents = vi.fn();
const listWards = vi.fn();
const getTransaction = vi.fn();
const invalidateOperationalData = vi.fn(() => Promise.resolve([]));
const voidTransaction = vi.fn();
const switchTransactionAction = vi.fn();
const changeTransactionDevice = vi.fn();
vi.mock("@/services/borrow", () => ({
  getTransaction: (...a: unknown[]) => getTransaction(...a),
  voidTransaction: (...a: unknown[]) => voidTransaction(...a),
  changeTransactionDevice: (...a: unknown[]) => changeTransactionDevice(...a),
  switchTransactionAction: (...a: unknown[]) => switchTransactionAction(...a),
  WARD_CORRECTION_REASON_MAX_LENGTH: 500,
  addHn: vi.fn(),
  revealHn: vi.fn(),
}));
vi.mock("@/lib/invalidateOperationalData", () => ({
  invalidateOperationalData: () => invalidateOperationalData(),
}));
vi.mock("@/hooks/useAuth", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/useAuth")>("@/hooks/useAuth");
  return {
    ...actual,
    useAuth: () => ({
      user: { id: "u", employee_code: "U", full_name: "T", email: "t@t", role: "administrator", permissions: {}, must_change_password: false },
      isAuthenticated: true,
      isLoading: false,
    }),
  };
});

vi.mock("@/services/monitor", () => ({
  fetchMonitorEvents: (...a: unknown[]) => fetchMonitorEvents(...a),
}));
vi.mock("@/services/cuffs", () => ({
  getOutstandingCuffs: () =>
    Promise.resolve({
      total_outstanding: 1,
      items: [{
        ward_id: "w1", ward_name: "ICU", cuffs: { back_hip_rib: 0, knee: 1, shoulder: 0, ankle: 0 }, total: 1,
        transactions: [{ transaction_id: "t1", transaction_no: "TX-1", equipment_id: "e1", bcm_code: "BCM-C1", equipment_name: "Cryo", dispatched_at: "", device_received: true, cuffs: { back_hip_rib: 0, knee: 1, shoulder: 0, ankle: 0 } }],
      }],
    }),
}));
const getKeyingStatus = vi.fn();
vi.mock("@/services/keyingStatus", () => ({ getKeyingStatus: (...a: unknown[]) => getKeyingStatus(...a) }));
const listCategories = vi.fn(async () => [{ id: "c9", name: "CRYOTHERAPY SYSTEMS", default_pm_interval_days: null, default_cal_interval_days: null }]);
vi.mock("@/services/masterData", () => ({
  listWards: (...a: unknown[]) => listWards(...a),
  listCategories: () => listCategories(),
}));

function ev(id: string, over: Partial<MonitorEvent> = {}): MonitorEvent {
  return {
    id,
    kind: "dispatch",
    event_at: "2026-07-28T03:00:10Z",
    business_date: "2026-07-28",
    shift: "day",
    ward: { id: "w1", name: "ICU" },
    operator: { id: "u1", full_name: "Somchai" },
    equipment: { id: `e${id}`, bcm_code: `BCM-${id}`, name: "Pump", category: null },
    receipt_outcome: null,
    close_reason: null,
    ...over,
  };
}

function setup() {
  getKeyingStatus.mockResolvedValue({
    "1": { dispatch: { status: "keyed", nsmart_ref: "RSV-9" }, receipt: null },
    "2": { dispatch: { status: "pending" }, receipt: null },
    "3": { dispatch: { status: "manual", message: "ไม่พบเลขครุภัณฑ์" }, receipt: null },
    R1: { dispatch: { status: "cancelled" }, receipt: { status: "failed", message: "timeout" } },
  });
  fetchMonitorEvents.mockImplementation(async ({ kind, ward_id }: { kind: string; ward_id?: string }) => {
    if (kind === "receipt") {
      const items = [ev("R1", { kind: "receipt", receipt_outcome: "defective", shift: "night", business_date: "2026-07-27" })];
      return { items, next_cursor: null, total: 1 };
    }
    const items = ward_id ? [ev("3")] : [ev("1"), ev("2"), ev("3", { ward: { id: "w2", name: "ER" } })];
    return { items, next_cursor: null, total: items.length };
  });
  listWards.mockResolvedValue([
    { id: "w1", code: "W1", name: "ICU", department_id: null },
    { id: "w2", code: "W2", name: "ER", department_id: null },
  ]);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <MonitorPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
});

describe("groupEvents", () => {
  it("prefers the keyer label over the operator name", () => {
    const g = groupEvents([ev("K", { keyer_label: " BME Synth " }), ev("L")]);
    expect(g[0].submissions.map((x) => x.operator).sort()).toEqual(["BME Synth", "Somchai"]);
  });

  it("groups by date+shift and merges same ward/operator/minute into one submission", () => {
    const g = groupEvents([ev("1"), ev("2"), ev("3", { ward: { id: "w2", name: "ER" } }), ev("4", { shift: "night" })]);
    expect(g).toHaveLength(2);
    expect(g[0].submissions).toHaveLength(2);
    expect(g[0].submissions[0].events).toHaveLength(2);
    expect(g[0].equipmentCount).toBe(3);
  });
});

describe("MonitorPage D37 returned-from", () => {
  it("files each receipt under the ward it was returned at (Owner 2026-12-15)", async () => {
    fetchMonitorEvents.mockImplementation(async ({ kind }: { kind: string }) => {
      if (kind === "receipt") {
        const items = [
          ev("RA", { kind: "receipt", returned_from_ward: { id: "w2", name: "Ward 4B" } }),
          ev("RB", { kind: "receipt", returned_from_ward: null }),
        ];
        return { items, next_cursor: null, total: 2 };
      }
      return { items: [ev("1")], next_cursor: null, total: 1 };
    });
    listWards.mockResolvedValue([{ id: "w1", code: "W1", name: "ICU", department_id: null }]);
    getKeyingStatus.mockResolvedValue({});
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <MonitorPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await userEvent.click(await screen.findByRole("tab", { name: "รับ (2)" }));
    // RA came back at Ward 4B (dispatched to ICU): its job header is Ward 4B, not ICU.
    await userEvent.click(await screen.findByRole("button", { name: /Ward 4B/ }));
    expect(screen.getByText("BCM-RA")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /ICU/ }));
    expect(screen.getByText("BCM-RB")).toBeInTheDocument();
    expect(screen.queryByTestId("returned-from")).toBeNull();
  });
});

describe("MonitorPage", () => {
  it("D34: shows a read-only keying badge per dispatch and per receipt row", async () => {
    setup();
    await userEvent.click(await screen.findByRole("button", { name: /ICU/ }));
    expect(await screen.findByText("คีย์ N Smart แล้ว (RSV-9)")).toBeInTheDocument();
    expect(screen.getByText("รอคีย์")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: "รับ (1)" }));
    await userEvent.click(screen.getByRole("button", { name: /ICU/ }));
    // the receipt side shows the receipt status, not the dispatch one
    expect(await screen.findByText("ต้องคีย์เอง: timeout")).toBeInTheDocument();
    expect(screen.queryByText("ถูกยกเลิก – ตรวจ N Smart")).not.toBeInTheDocument();
  });

  it("shows tab counts, Day group, expands to BCM codes, switches to receipts with outcome", async () => {
    setup();
    await waitFor(() => expect(screen.getByRole("tab", { name: "จ่าย (3)" })).toBeInTheDocument());
    expect(screen.getByRole("tab", { name: "รับ (1)" })).toBeInTheDocument();
    expect(screen.getByText(/Day/)).toBeInTheDocument();
    expect(screen.queryByText("BCM-1")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /ICU/ }));
    expect(screen.getByText("BCM-1")).toBeInTheDocument();
    expect(screen.getByText("BCM-2")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: "รับ (1)" }));
    expect(screen.getByText(/Night/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /ICU/ }));
    expect(screen.getByText("BCM-R1")).toBeInTheDocument();
    expect(screen.getByText("ชำรุด")).toHaveClass("bg-red-600");
  });

  it("sends the equipment category (ชนิดเครื่อง) to the server (Owner 2026-12-14)", async () => {
    fetchMonitorEvents.mockImplementation(async (p: { category?: string }) => {
      const all = [
        ev("1", { equipment: { id: "e1", bcm_code: "BCM-1", name: "Pump", category: "Infusion Pump" } }),
        ev("2", { equipment: { id: "e2", bcm_code: "BCM-2", name: "Vent", category: "Ventilator" } }),
      ];
      const items = p.category ? all.filter((i) => i.equipment.category === p.category) : all;
      return { items, next_cursor: null, total: items.length };
    });
    listWards.mockResolvedValue([]);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter><MonitorPage /></MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByRole("option", { name: "Ventilator" });
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "ชนิดเครื่อง" }), "Ventilator");
    await waitFor(() =>
      expect(fetchMonitorEvents).toHaveBeenCalledWith(expect.objectContaining({ category: "Ventilator" })),
    );
    await userEvent.click(await screen.findByRole("button", { name: /ICU/ }));
    expect(screen.getByText("BCM-2")).toBeInTheDocument();
    expect(screen.queryByText("BCM-1")).not.toBeInTheDocument();
  });

  it("filters by ward via type-ahead chip", async () => {
    setup();
    await waitFor(() => expect(screen.getByRole("tab", { name: "จ่าย (3)" })).toBeInTheDocument());
    await userEvent.type(screen.getByLabelText("ค้นหาหอผู้ป่วย"), "IC");
    await userEvent.click(await screen.findByRole("button", { name: "ICU" }));
    await waitFor(() =>
      expect(fetchMonitorEvents).toHaveBeenCalledWith(expect.objectContaining({ kind: "dispatch", ward_id: "w1" })),
    );
    await waitFor(() => expect(screen.getByRole("tab", { name: "จ่าย (1)" })).toBeInTheDocument());
  });

  it("shows partial notice and loads more via next_cursor when truncated", async () => {
    fetchMonitorEvents.mockImplementation(async ({ cursor, limit }: { cursor?: string; limit?: number }) => {
      if (limit === 1) return { items: [], next_cursor: null, total: 0 };
      if (!cursor) return { items: [ev("1"), ev("2")], next_cursor: "c1", total: 3 };
      return { items: [ev("3", { ward: { id: "w2", name: "ER" } })], next_cursor: null, total: 3 };
    });
    listWards.mockResolvedValue([]);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter><MonitorPage /></MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("monitor-shown")).toHaveTextContent("แสดง 2 จาก 3 รายการ"));
    expect(screen.getByText(/ยังไม่ครบ/)).toBeInTheDocument();
    expect(fetchMonitorEvents).toHaveBeenCalledWith(
      expect.objectContaining({ business_date_from: expect.any(String), business_date_to: expect.any(String) }),
    );
    await userEvent.click(screen.getByRole("button", { name: "โหลดเพิ่ม" }));
    await waitFor(() => expect(screen.queryByTestId("monitor-shown")).not.toBeInTheDocument());
    expect(screen.queryByText(/ยังไม่ครบ/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "โหลดเพิ่ม" })).not.toBeInTheDocument();
  });

  it("shows 🔒HN with a mask (never the value) for an event whose transaction has an HN", async () => {
    fetchMonitorEvents.mockImplementation(async ({ kind }: { kind: string }) => {
      const items = kind === "dispatch" ? [ev("1", { has_hn: true }), ev("2")] : [];
      return { items, next_cursor: null, total: items.length };
    });
    listWards.mockResolvedValue([]);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter><MonitorPage /></MemoryRouter>
      </QueryClientProvider>,
    );
    await userEvent.click(await screen.findByRole("button", { name: /ICU/ }));
    expect(screen.getAllByText("🔒HN")).toHaveLength(1); // only the transaction that has an HN
    expect(screen.getByTestId("hn-masked")).toHaveTextContent("●●●");
    expect(screen.getByRole("button", { name: "แสดง HN" })).toBeInTheDocument();
  });

  it("renders the last-updated label and never renders HN", async () => {
    setup();
    await waitFor(() => expect(screen.getByTestId("monitor-updated").textContent).toMatch(/อัปเดตล่าสุด \d{2}:\d{2}:\d{2}/));
    expect(screen.queryByText(/HN/)).not.toBeInTheDocument();
  });

  it("shows the ward contact name (ผู้รับ/ผู้ส่ง) and a Cuff ค้าง indicator in group rows", async () => {
    fetchMonitorEvents.mockImplementation(async ({ kind }: { kind: string }) => {
      if (kind === "receipt") {
        const items = [ev("R1", { kind: "receipt", receipt_outcome: "usable", ward_contact_name: "คุณมาลี" })];
        return { items, next_cursor: null, total: 1 };
      }
      const items = [
        ev("1", { ward_contact_name: "คุณสมศรี", cuffs_outstanding: { back_hip_rib: 0, knee: 1, shoulder: 0, ankle: 0 } }),
        ev("2", { ward_contact_name: "คุณสมศรี" }),
      ];
      return { items, next_cursor: null, total: 2 };
    });
    listWards.mockResolvedValue([]);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter><MonitorPage /></MemoryRouter>
      </QueryClientProvider>,
    );
    const row = await screen.findByRole("button", { name: /ICU/ });
    expect(row).toHaveTextContent("ผู้รับ: คุณสมศรี");
    expect(row).toHaveTextContent("Cuff ค้าง");
    await userEvent.click(row);
    expect(screen.getByText("Cuff ค้าง (Knee 1)")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: /^รับ \(/ }));
    expect(await screen.findByRole("button", { name: /ผู้ส่งคืน: คุณมาลี/ })).toBeInTheDocument();
  });

  it("lists outstanding cuffs by ward in the Cuff ค้าง tab", async () => {
    setup();
    await userEvent.click(await screen.findByRole("tab", { name: "Cuff ค้าง" }));
    expect(await screen.findByRole("heading", { name: /ICU/ })).toHaveTextContent("Knee 1");
    expect(screen.getByText("BCM-C1")).toBeInTheDocument();
  });
});

describe("MonitorPage expanded slip details", () => {
  const renderPage = () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <MemoryRouter><MonitorPage /></MemoryRouter>
      </QueryClientProvider>,
    );
  };

  it("shows contact, keyer and per-device check results, and '-' for legacy rows", async () => {
    listWards.mockResolvedValue([]);
    fetchMonitorEvents.mockResolvedValue({
      items: [
        ev("1", {
          ward_contact_name: "Nurse A",
          checklist_kind: "standard",
          checks: { kind: "standard", screen_ok: true, charger_ok: false, clamp_ok: true },
        }),
        ev("2", {
          ward: { id: "w2", name: "ER" },
          ward_contact_name: null,
          checks: null,
        }),
        ev("3", {
          ward: { id: "w3", name: "OR" },
          checklist_kind: "cryo_cuff",
          checks: {
            kind: "cryo_cuff", body_ok: true, charger_ok: true, lid_with_charger_ok: false,
            lid_without_charger_ok: true, hose_oring_ok: true, cuff_ok: true,
            cuffs: { back_hip_rib: 0, knee: 2, shoulder: 0, ankle: 0 },
          },
        }),
      ],
      next_cursor: null,
      total: 3,
    });
    renderPage();
    const user = userEvent.setup();
    const slips = await screen.findAllByRole("button", { expanded: false });
    for (const b of slips.filter((x) => /ICU|ER|OR/.test(x.textContent ?? ""))) await user.click(b);
    // Names are highlighted in their own spans (Owner 2026-12-14).
    const headers = screen
      .getAllByText("Somchai")
      .map((el) => el.parentElement)
      .filter((p) => /ผู้รับ: Nurse A · ผู้คีย์: Somchai/.test(p?.textContent ?? ""));
    expect(headers.length).toBe(1);
    expect(
      screen
        .getAllByText("Somchai")
        .filter((el) => /ผู้รับ: - · ผู้คีย์: Somchai/.test(el.parentElement?.textContent ?? "")).length,
    ).toBe(2);
    expect(screen.getByTestId("checks-standard")).toHaveTextContent("✓✗✓");
    expect(screen.getByTestId("checks-standard")).not.toHaveTextContent("หน้าจอ");
    expect(
      screen.getByRole("img", {
        name: "ผลการตรวจ: หน้าจอไม่แตกร้าว ✓, สายชาร์จไม่ขาด ✗, Pole Clamp ไม่แตกหัก ✓",
      }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("ไม่มีผลการตรวจ")).toBeInTheDocument();
    expect(screen.getByTestId("checks-cryo")).toHaveTextContent("✓✓✗✓✓✓");
    expect(screen.getByTestId("checks-cryo")).toHaveTextContent("Cuff");
  });
});

describe("Monitor row actions", () => {
  async function expandFirst() {
    setup();
    const user = userEvent.setup();
    const toggles = await screen.findAllByRole("button", { expanded: false });
    await user.click(toggles[0]);
    return user;
  }

  it("links each device row to its equipment detail route", async () => {
    await expandFirst();
    const link = await screen.findByRole("link", { name: "BCM-1" });
    expect(link).toHaveAttribute("href", "/equipment/e1");
  });

  it("opens the correction menu and refreshes operational data after a void", async () => {
    getTransaction.mockResolvedValue({
      id: "1", transaction_no: "TX-1",
      equipment: { id: "e1", asset_number: null, equipment_name: "Pump", status: "issued_to_ward" },
      quantity: 1, borrowed_at: "2026-07-28T03:00:10Z", returned_at: null, borrower_name: null, ward_id: "w1",
      dispatch_type: null, routine_round: null, phone_number: null, receipt_outcome: null,
      legacy_condition_on_return: null, status: "open", notes: null,
    });
    voidTransaction.mockResolvedValue({ message: "ยกเลิกแล้ว" });
    const user = await expandFirst();
    await user.click(within(document.getElementById("monitor-tx-1")!).getByRole("button", { name: "แก้ไข" }));
    expect(getTransaction).toHaveBeenCalledWith("1");
    await user.click(await screen.findByRole("menuitem", { name: "ยกเลิกรายการ" }));
    await screen.findByRole("dialog");
    await user.click(screen.getByRole("button", { name: "คีย์ผิด" }));
    const confirm = screen.getAllByRole("button").find((b) => /ยืนยัน/.test(b.textContent ?? ""));
    expect(confirm).toBeDefined();
    await user.click(confirm!);
    await waitFor(() => expect(voidTransaction).toHaveBeenCalled());
    await waitFor(() => expect(invalidateOperationalData).toHaveBeenCalled());
  });

  it("shows a voided row struck through with ยกเลิกแล้ว and no correction menu, not counted", async () => {
    fetchMonitorEvents.mockResolvedValue({
      items: [ev("V", { voided: true, void_reason: "คีย์ผิด" })],
      next_cursor: null,
      total: 0,
    });
    listWards.mockResolvedValue([]);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <MonitorPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await userEvent.click(await screen.findByRole("button", { name: /ICU/ }));
    expect(screen.getByTestId("voided-badge")).toHaveTextContent("ยกเลิกแล้ว");
    expect(screen.getByRole("link", { name: "BCM-V" }).parentElement).toHaveClass("line-through");
    expect(screen.queryByRole("button", { name: "แก้ไข" })).not.toBeInTheDocument();
    expect(fetchMonitorEvents).toHaveBeenCalledWith(expect.objectContaining({ kind: "dispatch", include_voided: true }));
  });

  it("switch action flips to the other tab and highlights the resulting transaction", async () => {
    getTransaction.mockResolvedValue({
      id: "1", transaction_no: "TX-1",
      equipment: { id: "e1", asset_number: null, equipment_name: "Pump", status: "issued_to_ward" },
      quantity: 1, borrowed_at: "2026-07-28T03:00:10Z", returned_at: null, borrower_name: null, ward_id: "w1",
      dispatch_type: null, routine_round: null, phone_number: null, receipt_outcome: null,
      legacy_condition_on_return: null, status: "open", notes: null,
    });
    switchTransactionAction.mockResolvedValue({ transaction: {}, new_transaction: { id: "R1" } });
    const user = await expandFirst();
    await user.click(within(document.getElementById("monitor-tx-1")!).getByRole("button", { name: "แก้ไข" }));
    await user.click(await screen.findByRole("menuitem", { name: "สลับงาน" }));
    await screen.findByRole("dialog");
    await user.click(screen.getByRole("button", { name: "ผิดเครื่อง" }));
    await user.click(screen.getByRole("button", { name: "ยืนยัน" }));
    await waitFor(() => expect(switchTransactionAction).toHaveBeenCalledWith("1", { reason: "ผิดเครื่อง", outcome: "usable" }));
    await waitFor(() => expect(screen.getByRole("tab", { name: /^รับ/ })).toHaveAttribute("aria-selected", "true"));
    await waitFor(() => expect(document.getElementById("monitor-tx-R1")).toHaveAttribute("data-highlight", "true"));
    expect(invalidateOperationalData).toHaveBeenCalled();
  });
});

describe("correction display helpers", () => {
  it("renders change-device links in both directions and switch-action text", () => {
    const link = { type: "change_device" as const, transaction_id: "t2", equipment_id: "e9", bcm_code: "BCM9", kind: "dispatch" as const };
    const { rerender } = render(
      <MemoryRouter>
        <CorrectionNotes e={ev("1", { voided: true, corrected_to: link })} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("corrected-to")).toHaveTextContent("เปลี่ยนเป็น BCM9");
    expect(screen.getByRole("link", { name: "BCM9" })).toHaveAttribute("href", "/equipment/e9");
    rerender(
      <MemoryRouter>
        <CorrectionNotes e={ev("2", { corrected_from: { ...link, bcm_code: "BCM8", equipment_id: "e8" } })} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("corrected-from")).toHaveTextContent("เปลี่ยนจาก BCM8");
    rerender(
      <MemoryRouter>
        <CorrectionNotes e={ev("3", { voided: true, corrected_to: { ...link, type: "switch_action", kind: "receipt" } })} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("corrected-to")).toHaveTextContent("สลับเป็นรับคืน");
  });

  it("correctionFocus: switch flips the tab, change keeps it, void has none", () => {
    const res = { transaction: {}, new_transaction: { id: "n" } } as never;
    expect(correctionFocus("switch", "dispatch", res)).toEqual({ id: "n", kind: "receipt" });
    expect(correctionFocus("switch", "receipt", res)).toEqual({ id: "n", kind: "dispatch" });
    expect(correctionFocus("change", "dispatch", res)).toEqual({ id: "n", kind: "dispatch" });
    expect(correctionFocus("void", "dispatch", res)).toBeNull();
  });

  it("range chips: 2 วัน is the default; picking 7 วัน refetches a wider window and is remembered", async () => {
    setup();
    expect(screen.getByRole("button", { name: "2 วัน" })).toHaveAttribute("aria-pressed", "true");
    const first = fetchMonitorEvents.mock.calls[0][0] as { business_date_from: string; business_date_to: string };
    await userEvent.click(screen.getByRole("button", { name: "7 วัน" }));
    await waitFor(() => {
      const calls = fetchMonitorEvents.mock.calls.map((c) => c[0] as { business_date_from: string; business_date_to: string });
      const wide = calls.find((c) => c.business_date_to === first.business_date_to && c.business_date_from < first.business_date_from);
      expect(wide).toBeTruthy();
    });
    expect(screen.getByRole("button", { name: "7 วัน" })).toHaveAttribute("aria-pressed", "true");
    expect(window.sessionStorage.getItem("monitor-range")).toContain('"7d"');
  });

  it("custom range: an over-long range shows a message and keeps the last valid window", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: "กำหนดเอง" }));
    const from = screen.getByLabelText("วันที่เริ่มต้น");
    await userEvent.clear(from);
    await userEvent.type(from, "2020-01-01");
    expect(await screen.findByTestId("range-error")).toHaveTextContent("92");
    const calls = fetchMonitorEvents.mock.calls.map((c) => c[0] as { business_date_from: string });
    expect(calls.some((c) => c.business_date_from === "2020-01-01")).toBe(false);
  });

  it("the other tab's count is a count-only request and keying is looked up only for expanded rows", async () => {
    setup();
    await waitFor(() => expect(screen.getByRole("tab", { name: "รับ (1)" })).toBeInTheDocument());
    expect(fetchMonitorEvents).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "receipt", count_only: true, limit: 1 }),
    );
    expect(getKeyingStatus).not.toHaveBeenCalled(); // nothing expanded yet
    await userEvent.click(screen.getByRole("button", { name: /ICU/ }));
    await waitFor(() => expect(getKeyingStatus).toHaveBeenCalled());
  });

  it("type filter lists every category, not only those loaded (Owner 2026-12-14)", async () => {
    setup();
    expect(await screen.findByRole("option", { name: "CRYOTHERAPY SYSTEMS" })).toBeInTheDocument();
  });
});
