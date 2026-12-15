import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MonitorPage } from "@/pages/MonitorPage";
import type { MonitorEvent } from "@/services/monitor";

const fetchMonitorEvents = vi.fn();
const getTransaction = vi.fn();
const voidTransaction = vi.fn();
const switchTransactionAction = vi.fn();
vi.mock("@/services/borrow", () => ({
  getTransaction: (...a: unknown[]) => getTransaction(...a),
  voidTransaction: (...a: unknown[]) => voidTransaction(...a),
  changeTransactionDevice: vi.fn(),
  switchTransactionAction: (...a: unknown[]) => switchTransactionAction(...a),
  WARD_CORRECTION_REASON_MAX_LENGTH: 500,
  addHn: vi.fn(),
  revealHn: vi.fn(),
}));
vi.mock("@/lib/invalidateOperationalData", () => ({ invalidateOperationalData: () => Promise.resolve([]) }));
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
vi.mock("@/hooks/useQuickPresets", () => ({ useQuickPresets: () => ({ wardIds: [], reasons: ["เสีย", "มีปัญหา", "ผิดเครื่อง", "คีย์ผิด"], canEdit: false }) }));
vi.mock("@/services/monitor", () => ({ fetchMonitorEvents: (...a: unknown[]) => fetchMonitorEvents(...a) }));
vi.mock("@/services/masterData", () => ({
  listWards: async () => [{ id: "w1", code: "W1", name: "ICU", department_id: null }],
  listCategories: async () => [],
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

function setup(items: MonitorEvent[]) {
  fetchMonitorEvents.mockResolvedValue({ items, next_cursor: null, total: items.length });
  getTransaction.mockImplementation(async (id: string) => ({
    id, transaction_no: `TX-${id}`,
    equipment: { id: `e${id}`, asset_number: null, equipment_name: "Pump", status: "issued_to_ward" },
    quantity: 1, borrowed_at: "2026-07-28T03:00:10Z", returned_at: null, borrower_name: null, ward_id: "w1",
    dispatch_type: null, routine_round: null, phone_number: null, receipt_outcome: null,
    legacy_condition_on_return: null, status: "open", notes: null,
  }));
  voidTransaction.mockResolvedValue({});
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <MonitorPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => vi.clearAllMocks());

/** The device-row edit button (the job header one is the first "แก้ไข"). */
const deviceEdit = () => screen.getAllByRole("button", { name: "แก้ไข" })[1];

describe("Monitor row correction trigger", () => {
  it("one click opens the options directly with a single trigger; collapse/expand leaves no duplicates", async () => {
    setup([ev("1")]);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /ICU/ }));
    await user.click(deviceEdit());
    expect(await screen.findByRole("menuitem", { name: "ยกเลิกรายการ" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "แก้ไข" })).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "ปิด" }));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "แก้ไข" })).toHaveLength(2);
    // collapse and re-expand the card
    await user.click(screen.getByRole("button", { name: /ICU/ }));
    await user.click(screen.getByRole("button", { name: /ICU/ }));
    expect(screen.getAllByRole("button", { name: "แก้ไข" })).toHaveLength(2);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    // re-opening uses the cached transaction
    await user.click(deviceEdit());
    expect(await screen.findByRole("menu")).toBeInTheDocument();
    expect(getTransaction).toHaveBeenCalledTimes(1);
  });
});

async function openJob(user: ReturnType<typeof userEvent.setup>) {
  await user.click((await screen.findAllByRole("button", { name: "แก้ไข" }))[0]);
  const dialog = await screen.findByRole("dialog", { name: "แก้ไขงานนี้" });
  // The whole-job actions are folded by default (Owner 2026-12-15).
  await user.click(screen.getByRole("button", { name: /ยกเลิก \/ สลับทั้งงาน/ }));
  return dialog;
}

it("whole-job void/switch is folded until the bar is opened", async () => {
  setup([ev("1")]);
  const user = userEvent.setup();
  await user.click((await screen.findAllByRole("button", { name: "แก้ไข" }))[0]);
  await screen.findByRole("dialog", { name: "แก้ไขงานนี้" });
  expect(screen.queryByRole("button", { name: "ยกเลิกทั้งงาน" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: /ยกเลิก \/ สลับทั้งงาน/ }));
  expect(screen.getByRole("button", { name: "ยกเลิกทั้งงาน" })).toBeInTheDocument();
});

describe("Monitor job dialog (แก้ไขงานนี้)", () => {
  it("voids every transaction in the slip with N calls and one reason", async () => {
    setup([ev("1"), ev("2"), ev("3")]);
    const user = userEvent.setup();
    const dlg = await openJob(user);
    expect(within(dlg).getByRole("button", { name: "ยกเลิกทั้งงาน" })).toBeDisabled();
    await user.click(within(dlg).getByRole("button", { name: "คีย์ผิด" }));
    await user.click(within(dlg).getByRole("button", { name: "ยกเลิกทั้งงาน" }));
    await waitFor(() => expect(voidTransaction).toHaveBeenCalledTimes(3));
    expect(voidTransaction.mock.calls.map((c) => c[0])).toEqual(["1", "2", "3"]);
    expect(voidTransaction.mock.calls.every((c) => c[1] === "คีย์ผิด")).toBe(true);
    expect(await within(dlg).findByRole("status")).toHaveTextContent("สำเร็จ 3 จาก 3");
  });

  it("warns about N Smart; แก้ไขแทน leaves the void path and does not call the void API", async () => {
    setup([ev("1"), ev("2")]);
    const user = userEvent.setup();
    const dlg = await openJob(user);
    expect(within(dlg).getByText(/อาจถูกคีย์เข้า N Smart ไปแล้ว/)).toBeInTheDocument();
    await user.click(within(dlg).getByRole("button", { name: "แก้ไขแทน" }));
    expect(within(dlg).queryByRole("button", { name: "ยกเลิกทั้งงาน" })).not.toBeInTheDocument();
    expect(within(dlg).getAllByRole("button", { name: "แก้ไขรายการ" }).length).toBeGreaterThan(0);
    expect(voidTransaction).not.toHaveBeenCalled();
    await user.click(within(dlg).getByRole("button", { name: "กลับไปยกเลิกทั้งงาน" }));
    expect(within(dlg).getByRole("button", { name: "ยกเลิกทั้งงาน" })).toBeInTheDocument();
  });

  it("reports a partial failure per item and leaves the others as they are", async () => {
    voidTransaction.mockReset();
    setup([ev("1"), ev("2")]);
    voidTransaction.mockImplementation(async (id: string) => {
      if (id === "2") throw { isAxiosError: true, response: { data: { detail: "สถานะเปลี่ยนแล้ว" } } };
      return {};
    });
    const user = userEvent.setup();
    const dlg = await openJob(user);
    await user.click(within(dlg).getByRole("button", { name: "มีปัญหา" }));
    await user.click(within(dlg).getByRole("button", { name: "ยกเลิกทั้งงาน" }));
    expect(await within(dlg).findByRole("alert")).toHaveTextContent("สถานะเปลี่ยนแล้ว");
    expect(within(screen.getByTestId("job-item-2")).getByRole("alert")).toBeInTheDocument();
    expect(within(screen.getByTestId("job-item-1")).getByText("สำเร็จ")).toBeInTheDocument();
    expect(within(dlg).getByRole("status")).toHaveTextContent("สำเร็จ 1 จาก 2");
    expect(within(dlg).getByRole("status")).toHaveTextContent("ไม่สำเร็จ 1");
  });

  it("skips voided items", async () => {
    setup([ev("1"), ev("2", { voided: true, void_reason: "x" })]);
    const user = userEvent.setup();
    const dlg = await openJob(user);
    await user.click(within(dlg).getByRole("button", { name: "คีย์ผิด" }));
    await user.click(within(dlg).getByRole("button", { name: "ยกเลิกทั้งงาน" }));
    await waitFor(() => expect(voidTransaction).toHaveBeenCalledTimes(1));
    expect(voidTransaction).toHaveBeenCalledWith("1", "คีย์ผิด");
  });

  it("switch needs an explicit outcome (none preselected) and sends the chosen one", async () => {
    setup([ev("1"), ev("2")]);
    switchTransactionAction.mockImplementation(async (id: string) => ({ transaction: {}, new_transaction: { id: `R${id}` } }));
    const user = userEvent.setup();
    const dlg = await openJob(user);
    await user.click(within(dlg).getByRole("button", { name: "คีย์ผิด" }));
    const sw = within(dlg).getByRole("button", { name: "สลับทั้งงานเป็นรับคืน" });
    expect(within(dlg).getByRole("button", { name: "ใช้งานได้" })).toHaveAttribute("aria-pressed", "false");
    expect(within(dlg).getByRole("button", { name: "ชำรุด" })).toHaveAttribute("aria-pressed", "false");
    expect(sw).toBeDisabled();
    expect(within(dlg).getByText(/ใช้กับทุกเครื่อง/)).toBeInTheDocument();
    await user.click(within(dlg).getByRole("button", { name: "ชำรุด" }));
    // D41: one reason applies to every device received as defective in the job.
    expect(sw).toBeDisabled();
    await user.click(within(dlg).getByRole("button", { name: "เปิดไม่ติด/แบตเสีย" }));
    expect(sw).toBeEnabled();
    await user.click(sw);
    await waitFor(() => expect(switchTransactionAction).toHaveBeenCalledTimes(2));
    expect(switchTransactionAction).toHaveBeenCalledWith("1", { reason: "คีย์ผิด", outcome: "defective", defect_reason: "เปิดไม่ติด/แบตเสีย" });
    expect(switchTransactionAction).toHaveBeenCalledWith("2", { reason: "คีย์ผิด", outcome: "defective", defect_reason: "เปิดไม่ติด/แบตเสีย" });
  });

  it("a double click runs one loop, and a re-run never resends succeeded items", async () => {
    setup([ev("1"), ev("2")]);
    voidTransaction.mockImplementation(async (id: string) => {
      await new Promise((r) => setTimeout(r, 20));
      if (id === "2") throw new Error("boom");
      return {};
    });
    const user = userEvent.setup();
    const dlg = await openJob(user);
    await user.click(within(dlg).getByRole("button", { name: "คีย์ผิด" }));
    const btn = within(dlg).getByRole("button", { name: "ยกเลิกทั้งงาน" });
    await user.dblClick(btn);
    await waitFor(() => expect(within(dlg).getByRole("status")).toBeInTheDocument());
    expect(voidTransaction).toHaveBeenCalledTimes(2); // one loop over two items
    // locked until the events refresh: no resend of item 1 (or anything)
    expect(btn).toBeDisabled();
    await user.click(btn);
    expect(voidTransaction).toHaveBeenCalledTimes(2);
  });
});

describe("Monitor accessory edit availability (D47)", () => {
  it("returned dispatch: no accessory button, and a hint points to the receipt tab", async () => {
    setup([ev("1", { is_open: false }), ev("2", { is_open: false, close_reason: "redispatch" })]);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /ICU/ }));
    expect(screen.queryByRole("button", { name: "แก้ไขเครื่องมือเสริม" })).not.toBeInTheDocument();
    const hints = screen.getAllByTestId("checks-locked").map((h) => h.textContent);
    expect(hints).toEqual([
      "รับคืนแล้ว · แก้ไขเครื่องมือเสริมได้ที่แท็บ รับ",
      "เบิกซ้ำแล้ว · แก้ไขเครื่องมือเสริมได้ที่รายการล่าสุด",
    ]);
  });

  it("open dispatch: one edit button per job and per device; accessory option only inside, no hint", async () => {
    setup([ev("1", { is_open: true })]);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /ICU/ }));
    expect(screen.getAllByRole("button", { name: "แก้ไข" })).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "แก้ไขเครื่องมือเสริม" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "แก้ไขงานนี้" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("checks-locked")).not.toBeInTheDocument();
    // device menu offers the accessory item
    await user.click(deviceEdit());
    expect(await screen.findByRole("menuitem", { name: "แก้ไขเครื่องมือเสริม" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "ปิด" }));
    // job dialog offers the accessory option
    const dlg = await openJob(user);
    expect(within(dlg).getByRole("button", { name: "แก้ไขเครื่องมือเสริม" })).toBeInTheDocument();
  });

  it("returned dispatch: accessory option absent from the job dialog and device menu", async () => {
    setup([ev("1", { is_open: false })]);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /ICU/ }));
    await user.click(deviceEdit());
    await screen.findByRole("menu");
    expect(screen.queryByRole("menuitem", { name: "แก้ไขเครื่องมือเสริม" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "ปิด" }));
    const dlg = await openJob(user);
    expect(within(dlg).queryByRole("button", { name: "แก้ไขเครื่องมือเสริม" })).not.toBeInTheDocument();
  });
});
