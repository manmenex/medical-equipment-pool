import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TransactionCorrectionMenu } from "@/components/TransactionCorrectionMenu";
import { fetchQuickPresets, saveQuickPresets } from "@/services/quickPresets";
import type { TransactionOut, UserProfile } from "@/types";

const voidTransaction = vi.fn();
const changeTransactionDevice = vi.fn();
const switchTransactionAction = vi.fn();
vi.mock("@/services/borrow", () => ({
  voidTransaction: (...a: unknown[]) => voidTransaction(...a),
  changeTransactionDevice: (...a: unknown[]) => changeTransactionDevice(...a),
  switchTransactionAction: (...a: unknown[]) => switchTransactionAction(...a),
  WARD_CORRECTION_REASON_MAX_LENGTH: 500,
}));
vi.mock("@/services/equipment", () => ({
  getEquipment: async (id: string) => ({ id, bcm_code: "BCM777", asset_number: null, equipment_name: "Pump" }),
  resolveEquipmentByQr: vi.fn(),
  searchBcmSuggestions: async () => [{ id: "e-new", bcm_code: "BCM777" }],
}));
vi.mock("@/services/masterData", () => ({
  listWards: async () => [{ id: "w1", code: "W1", name: "Ward A", department_id: null }],
}));
vi.mock("@/components/QRScanner", () => ({ QRScanner: () => null }));

let role: UserProfile["role"] = "administrator";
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

function tx(over: Partial<TransactionOut>): TransactionOut {
  return {
    id: "tx1", transaction_no: "TX-1",
    equipment: { id: "e1", asset_number: null, equipment_name: "Pump", status: "issued_to_ward" },
    quantity: 1, borrowed_at: "2026-11-27T01:00:00Z", returned_at: null, borrower_name: null, ward_id: "w1",
    dispatch_type: null, routine_round: null, phone_number: null, receipt_outcome: null,
    legacy_condition_on_return: null, status: "open", notes: null, ...over,
  };
}

const onCorrected = vi.fn();
function renderMenu(t: TransactionOut) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TransactionCorrectionMenu transaction={t} onCorrected={onCorrected} />
    </QueryClientProvider>,
  );
}
async function open(user: ReturnType<typeof userEvent.setup>, item: string) {
  await user.click(screen.getByRole("button", { name: "แก้ไขรายการ" }));
  await user.click(screen.getByRole("menuitem", { name: item }));
}

beforeEach(() => {
  role = "administrator";
  voidTransaction.mockResolvedValue({});
  changeTransactionDevice.mockResolvedValue({});
  switchTransactionAction.mockResolvedValue({});
});
afterEach(() => vi.clearAllMocks());

describe("TransactionCorrectionMenu (D28 layer 3)", () => {
  it("is hidden for read-only users and for a row closed by re-dispatch", () => {
    role = "read_only";
    const { unmount } = renderMenu(tx({}));
    expect(screen.queryByRole("button", { name: "แก้ไขรายการ" })).not.toBeInTheDocument();
    unmount();
    role = "administrator";
    renderMenu(tx({ status: "closed", returned_at: null }));
    expect(screen.queryByRole("button", { name: "แก้ไขรายการ" })).not.toBeInTheDocument();
  });

  it("is offered to pool staff (the server enforces own-entry/shift with 403)", () => {
    role = "equipment_pool_staff";
    renderMenu(tx({}));
    expect(screen.getByRole("button", { name: "แก้ไขรายการ" })).toBeInTheDocument();
  });

  it("void requires a reason, then calls the endpoint and reports success", async () => {
    const user = userEvent.setup();
    renderMenu(tx({}));
    await open(user, "ยกเลิกรายการ");
    expect(screen.getByRole("button", { name: "ยืนยัน" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "คีย์ผิด" }));
    await user.click(screen.getByRole("button", { name: "ยืนยัน" }));
    await waitFor(() => expect(voidTransaction).toHaveBeenCalledWith("tx1", "คีย์ผิด", "dispatch"));
    expect(onCorrected).toHaveBeenCalledWith("ยกเลิกรายการแล้ว", expect.objectContaining({ mode: "void" }));
  });

  it("void warns about N Smart and แก้ไขแทน opens change-device without voiding", async () => {
    const user = userEvent.setup();
    renderMenu(tx({}));
    await open(user, "ยกเลิกรายการ");
    expect(screen.getByText(/อาจถูกคีย์เข้า N Smart ไปแล้ว/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "แก้ไขแทน" }));
    expect(screen.getByRole("dialog", { name: "เปลี่ยนเครื่อง" })).toBeInTheDocument();
    expect(screen.queryByText(/อาจถูกคีย์เข้า N Smart/)).not.toBeInTheDocument();
    expect(voidTransaction).not.toHaveBeenCalled();
  });

  it("shows the server message when the correction is refused", async () => {
    voidTransaction.mockRejectedValue({ isAxiosError: true, response: { data: { detail: "ไม่มีสิทธิ์แก้ไขรายการนี้" } } });
    const user = userEvent.setup();
    renderMenu(tx({}));
    await open(user, "ยกเลิกรายการ");
    await user.click(screen.getByRole("button", { name: "เสีย" }));
    await user.click(screen.getByRole("button", { name: "ยืนยัน" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("ไม่มีสิทธิ์แก้ไขรายการนี้");
    expect(onCorrected).not.toHaveBeenCalled();
  });

  it("change device needs a device and a reason", async () => {
    const user = userEvent.setup();
    renderMenu(tx({}));
    await open(user, "เปลี่ยนเครื่อง");
    await user.type(screen.getByLabelText("อื่นๆ (ระบุ)"), "สแกนผิด");
    expect(screen.getByRole("button", { name: "ยืนยัน" })).toBeDisabled();
    await user.type(screen.getByLabelText("รหัส BCM"), "BCM777{Enter}");
    await screen.findByText("BCM777");
    await user.click(screen.getByRole("button", { name: "ยืนยัน" }));
    await waitFor(() =>
      expect(changeTransactionDevice).toHaveBeenCalledWith("tx1", { reason: "สแกนผิด", event: "dispatch", equipment_id: "e-new" }),
    );
  });

  it("switch dispatch to receipt defaults to usable and can pick defective", async () => {
    const user = userEvent.setup();
    renderMenu(tx({}));
    await open(user, "สลับงาน");
    expect(screen.getByRole("button", { name: "ใช้งานได้" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getAllByRole("button", { name: "เสีย" })[0]);
    await user.type(screen.getByLabelText("อื่นๆ (ระบุ)"), "ที่จริงคือรับคืน");
    // D41: a defective receipt needs its own reason; confirm stays disabled until given.
    expect(screen.getByRole("button", { name: "ยืนยัน" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Alarm/Error" }));
    await user.click(screen.getByRole("button", { name: "ยืนยัน" }));
    await waitFor(() =>
      expect(switchTransactionAction).toHaveBeenCalledWith("tx1", {
        reason: "ที่จริงคือรับคืน", event: "dispatch",
        outcome: "defective",
        defect_reason: "Alarm/Error",
      }),
    );
  });

  it("switch receipt to dispatch requires a ward", async () => {
    const user = userEvent.setup();
    renderMenu(tx({ status: "closed", returned_at: "2026-11-27T02:00:00Z", receipt_outcome: "usable" }));
    await open(user, "สลับงาน");
    await user.type(screen.getByLabelText("อื่นๆ (ระบุ)"), "ที่จริงคือเบิก");
    expect(screen.getByRole("button", { name: "ยืนยัน" })).toBeDisabled();
    await user.selectOptions(await screen.findByLabelText(/หอผู้ป่วย/), "w1");
    await user.click(screen.getByRole("button", { name: "ยืนยัน" }));
    await waitFor(() =>
      expect(switchTransactionAction).toHaveBeenCalledWith("tx1", { reason: "ที่จริงคือเบิก", event: "receipt", ward_id: "w1" }),
    );
  });

  it("reason is a chip label plus optional text; a chip or text is required", async () => {
    const user = userEvent.setup();
    renderMenu(tx({}));
    await open(user, "ยกเลิกรายการ");
    const confirm = screen.getByRole("button", { name: "ยืนยัน" });
    expect(confirm).toBeDisabled();
    expect(screen.queryByRole("textbox", { name: "เหตุผล *" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "ผิดเครื่อง" }));
    expect(confirm).toBeEnabled();
    await user.type(screen.getByLabelText("อื่นๆ (ระบุ)"), "ลงผิดตัว");
    await user.click(confirm);
    await waitFor(() => expect(voidTransaction).toHaveBeenCalledWith("tx1", "ผิดเครื่อง ลงผิดตัว", "dispatch"));
  });

  it("passes the correction result to onCorrected", async () => {
    voidTransaction.mockResolvedValue({ transaction: { id: "tx1" }, new_transaction: null });
    const user = userEvent.setup();
    renderMenu(tx({}));
    await open(user, "ยกเลิกรายการ");
    await user.click(screen.getByRole("button", { name: "มีปัญหา" }));
    await user.click(screen.getByRole("button", { name: "ยืนยัน" }));
    await waitFor(() =>
      expect(onCorrected).toHaveBeenCalledWith("ยกเลิกรายการแล้ว", expect.objectContaining({ mode: "void" })),
    );
  });

  it("shows the four default reasons, then the server-configured list", async () => {
    const user = userEvent.setup();
    const { unmount } = renderMenu(tx({}));
    await open(user, "ยกเลิกรายการ");
    for (const r of ["เสีย", "มีปัญหา", "ผิดเครื่อง", "คีย์ผิด"]) expect(screen.getByRole("button", { name: r })).toBeInTheDocument();
    unmount();
    vi.mocked(fetchQuickPresets).mockResolvedValue({ ward_ids: [], correction_reasons: ["ชำรุด", "ส่งซ่อม"] });
    renderMenu(tx({}));
    await open(user, "ยกเลิกรายการ");
    expect(await screen.findByRole("button", { name: "ชำรุด" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "คีย์ผิด" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "ส่งซ่อม" }));
    await user.click(screen.getByRole("button", { name: "ยืนยัน" }));
    await waitFor(() => expect(voidTransaction).toHaveBeenCalledWith("tx1", "ส่งซ่อม", "dispatch"));
  });

  it("admin + edits reasons; non-admin has no +", async () => {
    vi.mocked(fetchQuickPresets).mockResolvedValue({ ward_ids: [], correction_reasons: ["เสีย", "มีปัญหา", "ผิดเครื่อง", "คีย์ผิด"] });
    const user = userEvent.setup();
    const { unmount } = renderMenu(tx({}));
    await open(user, "ยกเลิกรายการ");
    await user.click(screen.getByRole("button", { name: "จัดการเหตุผล" }));
    await user.type(screen.getByLabelText("เพิ่มเหตุผล"), "ใหม่");
    await user.click(screen.getByRole("button", { name: "เพิ่ม" }));
    await user.click(screen.getByRole("button", { name: "ลบ เสีย" }));
    await user.click(screen.getByRole("button", { name: "บันทึก" }));
    await waitFor(() =>
      expect(saveQuickPresets).toHaveBeenCalledWith({ correction_reasons: ["มีปัญหา", "ผิดเครื่อง", "คีย์ผิด", "ใหม่"] }),
    );
    unmount();
    role = "equipment_pool_staff";
    renderMenu(tx({}));
    await open(user, "ยกเลิกรายการ");
    expect(screen.queryByRole("button", { name: "จัดการเหตุผล" })).not.toBeInTheDocument();
  });
});
