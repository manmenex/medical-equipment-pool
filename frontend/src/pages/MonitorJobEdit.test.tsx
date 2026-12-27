import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MonitorPage } from "@/pages/MonitorPage";
import type { MonitorEvent } from "@/services/monitor";

const fetchMonitorEvents = vi.fn();
const getTransaction = vi.fn();
const voidTransaction = vi.fn();
const switchTransactionAction = vi.fn();
const changeTransactionDevice = vi.fn();
const moveJobWard = vi.fn();
let role = "administrator";
let client: QueryClient; // a save really refreshes the list, as in the app
vi.mock("@/services/borrow", () => ({
  getTransaction: (...a: unknown[]) => getTransaction(...a),
  voidTransaction: (...a: unknown[]) => voidTransaction(...a),
  changeTransactionDevice: (...a: unknown[]) => changeTransactionDevice(...a),
  moveJobWard: (...a: unknown[]) => moveJobWard(...a),
  addDeviceToJob: vi.fn(),
  switchTransactionAction: (...a: unknown[]) => switchTransactionAction(...a),
  WARD_CORRECTION_REASON_MAX_LENGTH: 500,
  addHn: vi.fn(),
  revealHn: vi.fn(),
}));
vi.mock("@/lib/invalidateOperationalData", () => ({ invalidateOperationalData: () => client.invalidateQueries() }));
vi.mock("@/hooks/useAuth", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/useAuth")>("@/hooks/useAuth");
  return {
    ...actual,
    useAuth: () => ({
      user: { id: "u", employee_code: "U", full_name: "T", email: "t@t", role, permissions: {}, must_change_password: false },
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
    is_open: true,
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
  client = qc;
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <MonitorPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => vi.clearAllMocks());

type User = ReturnType<typeof userEvent.setup>;

async function openEdit(user: User) {
  await user.click(await screen.findByRole("button", { name: "แก้ไข" }));
  return screen.findByRole("dialog", { name: "แก้ไขงาน" });
}
async function openAction(user: User, label: string) {
  const dlg = await openEdit(user);
  await user.click(within(dlg).getByRole("button", { name: label }));
  return dlg;
}

describe("one edit button per card (Owner 2026-12-27)", () => {
  it("has no second edit button on the devices, and one menu with every correction", async () => {
    setup([ev("1"), ev("2")]);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /ICU/ }));
    expect(screen.getAllByRole("button", { name: /^แก้ไข/ })).toHaveLength(1);
    const dlg = await openEdit(user);
    expect(within(dlg).getAllByRole("listitem").map((x) => x.textContent)).toEqual([
      "แก้ไขเครื่องมือเสริม", "เปลี่ยนเครื่อง", "ย้ายไปหอผู้ป่วยอื่น", "เพิ่มเครื่องเข้าชุด", "สลับเป็นรับคืน", "ยกเลิกรายการ",
    ]);
  });

  it("a receipt job offers no ward move and no added device", async () => {
    setup([ev("1", { kind: "receipt", is_open: false })]);
    const dlg = await openEdit(userEvent.setup());
    expect(within(dlg).getAllByRole("listitem").map((x) => x.textContent)).toEqual([
      "แก้ไขเครื่องมือเสริม", "เปลี่ยนเครื่อง", "สลับเป็นเบิกจ่าย", "ยกเลิกรายการ",
    ]);
  });

  it("is not offered to a view-only user", async () => {
    role = "read_only";
    try {
      setup([ev("1")]);
      await screen.findByRole("button", { name: /ICU/ });
      expect(screen.queryByRole("button", { name: "แก้ไข" })).not.toBeInTheDocument();
    } finally {
      role = "administrator";
    }
  });

  it("the accessory item opens the accessory editor", async () => {
    setup([ev("1")]);
    await openAction(userEvent.setup(), "แก้ไขเครื่องมือเสริม");
    expect(await screen.findByRole("dialog", { name: "แก้ไขเครื่องมือเสริม" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "แก้ไขงาน" })).not.toBeInTheDocument();
  });
});

describe("one device", () => {
  it("voids it without asking which device", async () => {
    setup([ev("1")]);
    const user = userEvent.setup();
    const dlg = await openAction(user, "ยกเลิกรายการ");
    expect(within(dlg).queryByRole("checkbox")).not.toBeInTheDocument();
    const confirm = within(dlg).getByRole("button", { name: "ยืนยันยกเลิก (1 เครื่อง)" });
    expect(confirm).toBeDisabled(); // a reason is required
    await user.click(within(dlg).getByRole("button", { name: "คีย์ผิด" }));
    await user.click(confirm);
    expect(await within(dlg).findByRole("status")).toHaveTextContent("ยกเลิกแล้ว 1 เครื่อง");
    expect(voidTransaction.mock.calls).toEqual([["1", "คีย์ผิด", "dispatch"]]);
  });

  it("goes straight to the device change", async () => {
    setup([ev("1")]);
    await openAction(userEvent.setup(), "เปลี่ยนเครื่อง");
    expect(await screen.findByRole("dialog", { name: "เปลี่ยนเครื่อง" })).toBeInTheDocument();
    expect(getTransaction).toHaveBeenCalledWith("1");
  });
});

describe("several devices", () => {
  it("nothing is preselected; only the ticked device is voided", async () => {
    setup([ev("1"), ev("2"), ev("3")]);
    const user = userEvent.setup();
    const dlg = await openAction(user, "ยกเลิกรายการ");
    await user.click(within(dlg).getByRole("button", { name: "คีย์ผิด" }));
    expect(within(dlg).getByRole("button", { name: "ยืนยันยกเลิก (0 เครื่อง)" })).toBeDisabled();
    await user.click(within(dlg).getByRole("checkbox", { name: /BCM-2/ }));
    await user.click(within(dlg).getByRole("button", { name: "ยืนยันยกเลิก (1 เครื่อง)" }));
    await within(dlg).findByRole("status");
    expect(voidTransaction.mock.calls).toEqual([["2", "คีย์ผิด", "dispatch"]]);
  });

  it("the whole job: one call per device, voided ones skipped", async () => {
    setup([ev("1"), ev("2"), ev("3", { voided: true, void_reason: "x" })]);
    const user = userEvent.setup();
    const dlg = await openAction(user, "ยกเลิกรายการ");
    await user.click(within(dlg).getByRole("checkbox", { name: /ทั้งงาน/ }));
    await user.click(within(dlg).getByRole("button", { name: "มีปัญหา" }));
    await user.click(within(dlg).getByRole("button", { name: "ยืนยันยกเลิก (2 เครื่อง)" }));
    await within(dlg).findByRole("status");
    expect(voidTransaction.mock.calls.map((c) => c[0])).toEqual(["1", "2"]);
  });

  it("choosing another action clears the ticked devices", async () => {
    setup([ev("1"), ev("2")]);
    const user = userEvent.setup();
    const dlg = await openAction(user, "ย้ายไปหอผู้ป่วยอื่น");
    await user.click(within(dlg).getByRole("checkbox", { name: /ทั้งงาน/ }));
    await user.click(within(dlg).getByRole("button", { name: /กลับ/ }));
    await user.click(within(dlg).getByRole("button", { name: "ยกเลิกรายการ" }));
    for (const box of within(dlg).getAllByRole("checkbox")) expect(box).not.toBeChecked();
  });

  it("warns about N Smart; แก้ไขแทน returns to the menu and voids nothing", async () => {
    setup([ev("1"), ev("2")]);
    const user = userEvent.setup();
    const dlg = await openAction(user, "ยกเลิกรายการ");
    expect(within(dlg).getByText(/อาจถูกคีย์เข้า N Smart ไปแล้ว/)).toBeInTheDocument();
    await user.click(within(dlg).getByRole("button", { name: "แก้ไขแทน" }));
    expect(within(dlg).getByRole("button", { name: "เปลี่ยนเครื่อง" })).toBeInTheDocument();
    expect(voidTransaction).not.toHaveBeenCalled();
  });

  it("reports a failure on its device; a double click or a retry never resends a succeeded one", async () => {
    setup([ev("1"), ev("2")]);
    voidTransaction.mockImplementation(async (id: string) => {
      await new Promise((r) => setTimeout(r, 20));
      if (id === "2") throw { isAxiosError: true, response: { data: { detail: "สถานะเปลี่ยนแล้ว" } } };
      return {};
    });
    const user = userEvent.setup();
    const dlg = await openAction(user, "ยกเลิกรายการ");
    await user.click(within(dlg).getByRole("checkbox", { name: /ทั้งงาน/ }));
    await user.click(within(dlg).getByRole("button", { name: "คีย์ผิด" }));
    await user.dblClick(within(dlg).getByRole("button", { name: "ยืนยันยกเลิก (2 เครื่อง)" }));
    expect(await within(dlg).findByText(/สำเร็จ 1 จาก 2 เครื่อง · ไม่สำเร็จ 1/)).toBeInTheDocument();
    expect(within(screen.getByTestId("job-item-2")).getByRole("alert")).toHaveTextContent("สถานะเปลี่ยนแล้ว");
    expect(within(screen.getByTestId("job-item-1")).getByText("สำเร็จ")).toBeInTheDocument();
    expect(voidTransaction).toHaveBeenCalledTimes(2);
    await user.click(within(dlg).getByRole("button", { name: "ยืนยันยกเลิก (1 เครื่อง)" }));
    await waitFor(() => expect(voidTransaction.mock.calls.map((c) => c[0])).toEqual(["1", "2", "2"]));
  });

  it("switch needs an explicit outcome and a defect reason, and sends them for the ticked device", async () => {
    setup([ev("1"), ev("2")]);
    switchTransactionAction.mockResolvedValue({ transaction: {}, new_transaction: null });
    const user = userEvent.setup();
    const dlg = await openAction(user, "สลับเป็นรับคืน");
    await user.click(within(dlg).getByRole("checkbox", { name: /BCM-1/ }));
    await user.click(within(dlg).getByRole("button", { name: "คีย์ผิด" }));
    const confirm = within(dlg).getByRole("button", { name: "ยืนยันสลับ (1 เครื่อง)" });
    expect(confirm).toBeDisabled();
    await user.click(within(dlg).getByRole("button", { name: "ชำรุด" }));
    expect(confirm).toBeDisabled(); // D41
    await user.click(within(dlg).getByRole("button", { name: "เปิดไม่ติด/แบตเสีย" }));
    await user.click(confirm);
    await waitFor(() => expect(switchTransactionAction.mock.calls).toEqual([
      ["1", { reason: "คีย์ผิด", event: "dispatch", outcome: "defective", defect_reason: "เปิดไม่ติด/แบตเสีย" }],
    ]));
  });

  it("moves the ticked devices to another ward in one call", async () => {
    setup([ev("1"), ev("2")]);
    moveJobWard.mockResolvedValue([]);
    const user = userEvent.setup();
    const dlg = await openAction(user, "ย้ายไปหอผู้ป่วยอื่น");
    await user.click(within(dlg).getByRole("checkbox", { name: /BCM-1/ }));
    await user.click(within(dlg).getByRole("button", { name: "คีย์ผิด" }));
    expect(within(dlg).getByRole("button", { name: "ยืนยันย้าย (1 เครื่อง)" })).toBeDisabled();
    await user.selectOptions(within(dlg).getByLabelText("หอผู้ป่วยใหม่"), "w1");
    await user.click(within(dlg).getByRole("button", { name: "ยืนยันย้าย (1 เครื่อง)" }));
    await waitFor(() => expect(moveJobWard.mock.calls).toEqual([[["1"], "w1", "คีย์ผิด"]]));
  });

  it("change asks which device, then opens that device's change", async () => {
    setup([ev("1"), ev("2")]);
    const user = userEvent.setup();
    const dlg = await openAction(user, "เปลี่ยนเครื่อง");
    await user.click(within(dlg).getByRole("button", { name: "BCM-2" }));
    expect(await screen.findByRole("dialog", { name: "เปลี่ยนเครื่อง" })).toBeInTheDocument();
    expect(getTransaction).toHaveBeenCalledWith("2");
  });
});

describe("devices whose latest event is elsewhere", () => {
  it("a returned dispatch cannot be corrected here, so its receipt is never voided by mistake", async () => {
    setup([ev("1", { is_open: false }), ev("2", { is_open: false, close_reason: "redispatch" }), ev("3")]);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /ICU/ }));
    expect(screen.getAllByTestId("checks-locked").map((h) => h.textContent)).toEqual([
      "รับคืนแล้ว · แก้ไขได้ที่แท็บ รับ", "เบิกซ้ำแล้ว · แก้ไขได้ที่รายการล่าสุด",
    ]);
    const dlg = await openEdit(user);
    expect(within(dlg).getByText(/BCM-1: รับคืนแล้ว แก้ไขได้ที่แท็บ รับ/)).toBeInTheDocument();
    await user.click(within(dlg).getByRole("button", { name: "ยกเลิกรายการ" }));
    expect(within(dlg).getByRole("checkbox", { name: "ทั้งงาน (1 เครื่อง)" })).toBeInTheDocument();
    expect(within(dlg).queryByRole("checkbox", { name: /BCM-1/ })).not.toBeInTheDocument();
  });

  it("with no device left to correct, only the explanation is shown", async () => {
    setup([ev("1", { is_open: false })]);
    const dlg = await openEdit(userEvent.setup());
    expect(within(dlg).queryByRole("listitem")).not.toBeInTheDocument();
    expect(within(dlg).getByText(/แก้ไขได้ที่แท็บ รับ/)).toBeInTheDocument();
  });
});

describe("the list refreshes while the window is open", () => {
  const listNow = (items: MonitorEvent[]) => {
    fetchMonitorEvents.mockResolvedValue({ items, next_cursor: null, total: items.length });
    return act(() => client.invalidateQueries());
  };
  const elsewhere = { ward: { id: "w9", name: "CCU" } };

  it("a ticked device moved to another ward stays the target; the other one never takes its place", async () => {
    setup([ev("1"), ev("2")]);
    const user = userEvent.setup();
    const dlg = await openAction(user, "ยกเลิกรายการ");
    await user.click(within(dlg).getByRole("checkbox", { name: /BCM-1/ }));
    await user.click(within(dlg).getByRole("button", { name: "คีย์ผิด" }));
    await listNow([ev("1", elsewhere), ev("2")]);
    expect(within(dlg).getByRole("checkbox", { name: /BCM-1/ })).toBeChecked();
    await user.click(within(dlg).getByRole("button", { name: "ยืนยันยกเลิก (1 เครื่อง)" }));
    await waitFor(() => expect(voidTransaction.mock.calls).toEqual([["1", "คีย์ผิด", "dispatch"]]));
  });

  it("a ticked device returned meanwhile is no longer a target", async () => {
    setup([ev("1"), ev("2")]);
    const user = userEvent.setup();
    const dlg = await openAction(user, "ยกเลิกรายการ");
    await user.click(within(dlg).getByRole("checkbox", { name: /BCM-1/ }));
    await user.click(within(dlg).getByRole("button", { name: "คีย์ผิด" }));
    await listNow([ev("1", { is_open: false }), ev("2")]);
    expect(await within(dlg).findByRole("button", { name: "ยืนยันยกเลิก (0 เครื่อง)" })).toBeDisabled();
  });

  it("one device: a failed save can be retried at once although the list did not change", async () => {
    setup([ev("1")]);
    voidTransaction.mockRejectedValueOnce(new Error("Network Error"));
    const user = userEvent.setup();
    const dlg = await openAction(user, "ยกเลิกรายการ");
    await user.click(within(dlg).getByRole("button", { name: "คีย์ผิด" }));
    await user.click(within(dlg).getByRole("button", { name: /ยืนยันยกเลิก/ }));
    expect((await within(dlg).findAllByRole("alert")).length).toBeGreaterThan(0);
    await user.click(within(dlg).getByRole("button", { name: /ยืนยันยกเลิก/ }));
    expect(await within(dlg).findByRole("status")).toHaveTextContent("ยกเลิกแล้ว 1 เครื่อง");
  });

  it("a partly failed switch shows the failure; the tab changes on closing and the window does not reopen", async () => {
    setup([ev("1"), ev("2")]);
    switchTransactionAction.mockImplementation(async (id: string) => {
      if (id === "2") throw new Error("x");
      return { transaction: {}, new_transaction: { id: "R1" } };
    });
    const user = userEvent.setup();
    const dlg = await openAction(user, "สลับเป็นรับคืน");
    await user.click(within(dlg).getByRole("checkbox", { name: /ทั้งงาน/ }));
    await user.click(within(dlg).getByRole("button", { name: "ใช้งานได้" }));
    await user.click(within(dlg).getByRole("button", { name: "คีย์ผิด" }));
    await user.click(within(dlg).getByRole("button", { name: /ยืนยันสลับ/ }));
    expect(await within(dlg).findByText(/ไม่สำเร็จ 1 เครื่อง/)).toBeInTheDocument();
    await user.click(within(dlg).getByRole("button", { name: "ปิด" }));
    expect(screen.getByRole("tab", { name: /^รับ/ })).toHaveAttribute("aria-selected", "true");
    await user.click(screen.getByRole("tab", { name: /^จ่าย/ }));
    await screen.findByRole("button", { name: "แก้ไข" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("the result of moving the whole job stays on screen after the list regroups", async () => {
    setup([ev("1")]);
    moveJobWard.mockImplementation(async () => {
      fetchMonitorEvents.mockResolvedValue({ items: [ev("1", elsewhere)], next_cursor: null, total: 1 });
      return [];
    });
    const user = userEvent.setup();
    const dlg = await openAction(user, "ย้ายไปหอผู้ป่วยอื่น");
    await user.selectOptions(within(dlg).getByLabelText("หอผู้ป่วยใหม่"), "w1");
    await user.click(within(dlg).getByRole("button", { name: "คีย์ผิด" }));
    await user.click(within(dlg).getByRole("button", { name: /ยืนยันย้าย/ }));
    await screen.findByRole("button", { name: /CCU/, hidden: true });
    expect(within(dlg).getByRole("status")).toHaveTextContent("ย้าย 1 เครื่องไปหอผู้ป่วยใหม่แล้ว");
  });

  it("keeps the focus inside the window on every step", async () => {
    setup([ev("1"), ev("2")]);
    const user = userEvent.setup();
    const dlg = await openAction(user, "ยกเลิกรายการ");
    expect(document.activeElement).toBe(dlg);
    await user.click(within(dlg).getByRole("button", { name: /กลับ/ }));
    expect(document.activeElement).toBe(dlg);
  });

  it("a receipt void whose answer was lost is never repeated on the dispatch below it", async () => {
    setup([ev("1", { kind: "receipt", is_open: false })]);
    voidTransaction.mockImplementation(async () => {
      fetchMonitorEvents.mockResolvedValue({ items: [], next_cursor: null, total: 0 }); // it was saved
      throw new Error("Network Error");
    });
    const user = userEvent.setup();
    const dlg = await openAction(user, "ยกเลิกรายการ");
    await user.click(within(dlg).getByRole("button", { name: "คีย์ผิด" }));
    await user.click(within(dlg).getByRole("button", { name: /ยืนยันยกเลิก/ }));
    expect(await within(dlg).findByRole("button", { name: "ยืนยันยกเลิก (0 เครื่อง)" })).toBeDisabled();
    await user.click(within(dlg).getByRole("button", { name: /กลับ/ }));
    expect(within(dlg).getByText("BCM-1: รายการเปลี่ยนไปแล้ว")).toBeInTheDocument();
    expect(voidTransaction).toHaveBeenCalledTimes(1);
  });

  it("after a failure nothing is sent until the list could be read again", async () => {
    setup([ev("1")]);
    voidTransaction.mockImplementation(async () => {
      fetchMonitorEvents.mockRejectedValue(new Error("Network Error"));
      throw new Error("Network Error");
    });
    const user = userEvent.setup();
    const dlg = await openAction(user, "ยกเลิกรายการ");
    await user.click(within(dlg).getByRole("button", { name: "คีย์ผิด" }));
    await user.click(within(dlg).getByRole("button", { name: /ยืนยันยกเลิก/ }));
    const reload = await within(dlg).findByRole("button", { name: "โหลดใหม่" });
    expect(within(dlg).getByRole("button", { name: /ยืนยันยกเลิก/ })).toBeDisabled();
    fetchMonitorEvents.mockResolvedValue({ items: [ev("1")], next_cursor: null, total: 1 });
    await user.click(reload);
    await waitFor(() => expect(within(dlg).getByRole("button", { name: /ยืนยันยกเลิก/ })).toBeEnabled());
  });

  it("a switch result waiting for closing is dropped when the accessory editor is opened instead", async () => {
    setup([ev("1"), ev("2")]);
    switchTransactionAction.mockImplementation(async (id: string) => {
      if (id === "2") throw new Error("x");
      return { transaction: {}, new_transaction: { id: "R1" } };
    });
    const user = userEvent.setup();
    const dlg = await openAction(user, "สลับเป็นรับคืน");
    await user.click(within(dlg).getByRole("checkbox", { name: /ทั้งงาน/ }));
    await user.click(within(dlg).getByRole("button", { name: "ใช้งานได้" }));
    await user.click(within(dlg).getByRole("button", { name: "คีย์ผิด" }));
    await user.click(within(dlg).getByRole("button", { name: /ยืนยันสลับ/ }));
    await within(dlg).findByText(/ไม่สำเร็จ 1 เครื่อง/);
    await user.click(within(dlg).getByRole("button", { name: /กลับ/ }));
    await waitFor(() => expect(within(dlg).getByRole("button", { name: "แก้ไขเครื่องมือเสริม" })).toBeEnabled());
    await user.click(within(dlg).getByRole("button", { name: "แก้ไขเครื่องมือเสริม" }));
    await user.click(within(await screen.findByRole("dialog", { name: "แก้ไขเครื่องมือเสริม" })).getByRole("button", { name: "ปิด" }));
    await openEdit(user);
    await user.click(screen.getByRole("button", { name: "ปิด" }));
    expect(screen.getByRole("tab", { name: /^จ่าย/ })).toHaveAttribute("aria-selected", "true");
  });
});
