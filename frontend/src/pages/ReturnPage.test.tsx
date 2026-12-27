import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import { useAuthStore } from "@/store/authStore";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ReturnPage } from "@/pages/ReturnPage";
import { useUiStore } from "@/store/uiStore";
import type { Equipment, TransactionOut, Ward } from "@/types";

// Roadmap PR27/PR28 ward-first receipt screen (docs/api/ward-first-entry.md).
function equipment(id: string, bcm: string, name: string): Equipment {
  return {
    id, asset_number: null, serial_number: null, equipment_name: name, category_id: null, brand: null, model: null,
    department_owner_id: null, current_location_id: null, status: "issued_to_ward", bcm_code: bcm,
    pm_due_date: null, cal_due_date: null, created_at: "", updated_at: "",
  };
}
const EQ: Record<string, Equipment> = {
  BCM001: equipment("e1", "BCM001", "Infusion Pump"),
  BCM002: equipment("e2", "BCM002", "Ventilator"),
  CRYO1: equipment("c1", "CRYO1", "Cryo-Cuff"),
  FREE1: equipment("f1", "FREE1", "Free Pump"),
};

function tx(id: string, eq: Equipment, ward = "ward-1", extra: Partial<TransactionOut> = {}): TransactionOut {
  return {
    id, transaction_no: `TX-${id}`,
    equipment: { id: eq.id, asset_number: null, bcm_code: eq.bcm_code, equipment_name: eq.equipment_name, status: "issued_to_ward" },
    quantity: 1, borrowed_at: "2026-11-25T01:00:00Z", returned_at: null, borrower_name: null, ward_id: ward,
    dispatch_type: null, routine_round: null, phone_number: null, receipt_outcome: null, legacy_condition_on_return: null,
    status: "open", notes: null, ...extra,
  };
}
const ISSUED = { back_hip_rib: 0, knee: 2, shoulder: 0, ankle: 1 };
let active: TransactionOut[] = [];

const wards: Ward[] = [
  { id: "ward-1", code: "W1", name: "Ward A", department_id: null },
  { id: "ward-2", code: "W2", name: "Ward B", department_id: null },
];

const getEquipment = vi.fn();
const resolveEquipmentByQr = vi.fn();
const searchBcmSuggestions = vi.fn();
const getDispatchCheck = vi.fn();
const listActiveBorrows = vi.fn();
const receiptBatch = vi.fn();
const dispatchBatch = vi.fn();
const undoTransaction = vi.fn();

vi.mock("@/hooks/useWardSuggestions", () => ({ useWardSuggestions: () => [] }));
vi.mock("@/hooks/useLatestJob", () => ({ useLatestJob: () => null }));
vi.mock("@/services/equipment", () => ({
  getEquipment: (...a: unknown[]) => getEquipment(...a),
  resolveEquipmentByQr: (...a: unknown[]) => resolveEquipmentByQr(...a),
  searchBcmSuggestions: (...a: unknown[]) => searchBcmSuggestions(...a),
  getDispatchCheck: (...a: unknown[]) => getDispatchCheck(...a),
}));
vi.mock("@/services/borrow", () => ({
  listActiveBorrows: (...a: unknown[]) => listActiveBorrows(...a),
  receiptBatch: (...a: unknown[]) => receiptBatch(...a),
  dispatchBatch: (...a: unknown[]) => dispatchBatch(...a),
  undoTransaction: (...a: unknown[]) => undoTransaction(...a),
}));
vi.mock("@/services/masterData", () => ({
  listWards: () => Promise.resolve(wards),
  listDepartments: () => Promise.resolve([]),
}));
vi.mock("@/services/cuffs", () => ({
  getOutstandingCuffs: () => Promise.resolve({ total_outstanding: 0, items: [] }),
  receiveCuffs: vi.fn(),
}));
vi.mock("@/components/QRScanner", () => ({ QRScanner: () => null }));

beforeEach(() => {
  active = [
    tx("t1", EQ.BCM001, "ward-1"),
    tx("t2", EQ.BCM002, "ward-2"),
    tx("tc", EQ.CRYO1, "ward-1", { checklist_kind: "cryo_cuff", dispatch_checks: { kind: "cryo_cuff", body_ok: true, charger_ok: true, lid_with_charger_ok: true, lid_without_charger_ok: true, hose_oring_ok: true, cuff_ok: true, cuffs: ISSUED } }),
  ];
  listActiveBorrows.mockImplementation(async () => active);
  getEquipment.mockImplementation(async (id: string) => Object.values(EQ).find((e) => e.id === id));
  searchBcmSuggestions.mockImplementation(async (q: string) =>
    Object.values(EQ).filter((e) => e.bcm_code!.toLowerCase().includes(q.toLowerCase())).map((e) => ({ id: e.id, bcm_code: e.bcm_code! })),
  );
  getDispatchCheck.mockResolvedValue({ checklist_kind: "standard" });
  receiptBatch.mockImplementation(async (p: { items: unknown[] }) => ({
    total: p.items.length, succeeded: p.items.length, failed: 0,
    results: p.items.map((_, index) => ({ index, ok: true, equipment_id: null, transaction_id: "x", transaction_no: `RX-${index + 1}`, cuffs_outstanding: null, error: null })),
  }));
  useUiStore.setState({ lastWard: null, wardUsage: {} });
});
afterEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
});


function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="loc">{loc.pathname + loc.search}</div>;
}

function renderPage(entry = "/return") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[entry]}>
        <LocationProbe />
        <ReturnPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const addBcm = (user: ReturnType<typeof userEvent.setup>, bcm: string) => user.type(screen.getByLabelText("รหัส BCM"), `${bcm}{Enter}`);

async function pickWard(user: ReturnType<typeof userEvent.setup>, query: string) {
  await user.type(await screen.findByLabelText("ค้นหาหอผู้ป่วย"), query);
  await user.click(within(await screen.findByRole("listbox")).getByRole("button"));
}

/** D65: fill the returning ward and the sender's name when the test has not done so. */
async function completeReceiptForm(user: ReturnType<typeof userEvent.setup>) {
  const ward = (await screen.findByLabelText("ค้นหาหอผู้ป่วย")) as HTMLInputElement;
  if (!ward.value) await pickWard(user, "Ward A");
  const sender = screen.getByLabelText("ชื่อผู้ส่งคืน") as HTMLInputElement;
  if (!sender.value) await user.type(sender, "คุณมาลี");
}

describe("receipt screen", () => {
  it("has the green page colour identity on title, card and confirm button", async () => {
    renderPage();
    expect(screen.getByTestId("page-title")).toHaveAttribute("data-accent", "return");
    expect(screen.getByTestId("page-title").className).toMatch(/green/);
    expect(screen.getByTestId("scan-card").className).toMatch(/green/);
    expect(screen.getByTestId("confirm-button").className).toMatch(/green/);
  });

  it("uses the receipt wording, and adds a compact row from a BCM scan", async () => {
    const user = userEvent.setup();
    renderPage();
    expect(screen.getByRole("heading", { name: "หอผู้ป่วยที่ส่งคืน" })).toBeInTheDocument();
    expect(screen.getByLabelText("ชื่อผู้ส่งคืน")).toBeInTheDocument();
    await addBcm(user, "BCM001");
    expect(await screen.findByRole("button", { name: "แก้ไข BCM001" })).toHaveTextContent("✓✓✓");
    expect(screen.getByRole("heading", { name: "สแกนเครื่อง (1 เครื่อง)" })).toBeInTheDocument();
  });

  it("does not add a device whose BCM Code no longer matches the scanned text (stale cache / reassigned code)", async () => {
    getEquipment.mockImplementation(async (id: string) => ({ ...Object.values(EQ).find((e) => e.id === id)!, bcm_code: "BCM777" }));
    const user = userEvent.setup();
    renderPage();
    await addBcm(user, "BCM001");
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("⛔ ไม่พบเครื่อง BCM001 ไม่ถูกเพิ่ม"));
    expect(screen.getByRole("heading", { name: "สแกนเครื่อง (0 เครื่อง)" })).toBeInTheDocument();
  });

  it("shows a red notice and adds nothing for equipment that was never dispatched", async () => {
    const user = userEvent.setup();
    renderPage();
    await addBcm(user, "FREE1");
    expect(await screen.findByRole("alert")).toHaveTextContent("⛔ FREE1 ไม่ได้ถูกจ่ายออกไป ไม่ถูกเพิ่ม");
    expect(screen.getByRole("heading", { name: "สแกนเครื่อง (0 เครื่อง)" })).toBeInTheDocument();
  });

  it("refetches the open-transaction list ONCE before saying a scanned device was not dispatched", async () => {
    // First answer is stale (no FREE1 yet); the forced refetch sees the new dispatch.
    listActiveBorrows.mockImplementationOnce(async () => active);
    const withFree = [...active, tx("tf", EQ.FREE1, "ward-1")];
    listActiveBorrows.mockImplementationOnce(async () => withFree);
    const user = userEvent.setup();
    renderPage();
    await addBcm(user, "FREE1");
    expect(await screen.findByRole("button", { name: "แก้ไข FREE1" })).toBeInTheDocument();
    expect(listActiveBorrows).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("still reports 'not dispatched' after exactly one forced refetch", async () => {
    const user = userEvent.setup();
    renderPage();
    await addBcm(user, "FREE1");
    expect(await screen.findByRole("alert")).toHaveTextContent("ไม่ได้ถูกจ่ายออกไป");
    expect(listActiveBorrows).toHaveBeenCalledTimes(2);
  });

  it("receives from ANY ward without a warning and sends the default usable payload", async () => {
    const user = userEvent.setup();
    renderPage();
    await pickWard(user, "Ward A");
    await user.type(screen.getByLabelText("ชื่อผู้ส่งคืน"), "คุณมาลี");
    await addBcm(user, "BCM002"); // dispatched to Ward B, returned by Ward A
    await screen.findByRole("button", { name: "แก้ไข BCM002" });
    expect(screen.queryByText(/ค้าง Ward|ต่างหอ|ไม่ใช่หอ/)).not.toBeInTheDocument();

    await completeReceiptForm(user);
    await user.click(screen.getByRole("button", { name: "ยืนยันการรับคืน (1 เครื่อง)" }));
    await waitFor(() => expect(receiptBatch).toHaveBeenCalled());
    expect(receiptBatch.mock.calls[0][0]).toEqual({
      ward_id: "ward-1",
      ward_contact_name: "คุณมาลี",
      note: null,
      items: [{
        transaction_id: "t2", receipt_outcome: "usable",
        checks: { kind: "standard", screen_ok: true, charger_ok: true, clamp_ok: true }, cuffs_returned: null,
      }],
    });
    expect(await screen.findByText("✓ BCM002 (RX-1)")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "สแกนเครื่อง (0 เครื่อง)" })).toBeInTheDocument();
  });

  it("prompts (without auto-changing) when a check is unchecked while the outcome is usable", async () => {
    const user = userEvent.setup();
    renderPage();
    await addBcm(user, "BCM001");
    await user.click(await screen.findByRole("button", { name: "แก้ไข BCM001" }));
    const panel = screen.getByRole("group", { name: "แก้ไข BCM001" });
    expect(within(panel).getByRole("button", { name: "ใช้งานได้" })).toHaveAttribute("aria-pressed", "true");
    expect(within(panel).queryByText(/มีรายการไม่ปกติ/)).not.toBeInTheDocument();

    await user.click(within(panel).getByLabelText("Pole Clamp ไม่แตกหัก"));
    expect(within(panel).getByRole("status")).toHaveTextContent("มีรายการไม่ปกติ ถ้าเครื่องเสียให้กด เสีย");
    // The hint replaces the label and marks the existing button: nothing is added that pushes the page down.
    expect(within(panel).queryByRole("alert")).not.toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "เสีย" }).className).toMatch(/!border-status-repair/);
    expect(within(panel).getByRole("button", { name: "ใช้งานได้" })).toHaveAttribute("aria-pressed", "true"); // not auto-changed

    await user.click(within(panel).getByRole("button", { name: "เสีย" }));
    expect(within(panel).getByRole("button", { name: "เสีย" })).toHaveAttribute("aria-pressed", "true");
    expect(within(panel).queryByText(/มีรายการไม่ปกติ/)).not.toBeInTheDocument();
    await user.click(within(panel).getByRole("button", { name: "เสร็จ" }));
    expect(screen.getByRole("button", { name: "แก้ไข BCM001" })).toHaveTextContent("เสีย");
  });

  it("D41: a defective item needs a reason before anything is sent, then carries it", async () => {
    const user = userEvent.setup();
    renderPage();
    await addBcm(user, "BCM001");
    await user.click(await screen.findByRole("button", { name: "แก้ไข BCM001" }));
    const panel = screen.getByRole("group", { name: "แก้ไข BCM001" });
    expect(within(panel).queryByTestId("defect-reason-field")).not.toBeInTheDocument();
    await user.click(within(panel).getByRole("button", { name: "เสีย" }));
    expect(within(panel).getByText("ห้ามใส่ HN/ชื่อผู้ป่วย")).toBeInTheDocument();
    await user.click(within(panel).getByRole("button", { name: "เสร็จ" }));

    await completeReceiptForm(user);
    await user.click(screen.getByRole("button", { name: /ยืนยันการรับคืน/ }));
    expect(receiptBatch).not.toHaveBeenCalled();
    expect(await screen.findByText("ยังไม่ได้บันทึกทั้ง 1 เครื่อง: กรุณาระบุเหตุผลที่เสียของ BCM001")).toBeInTheDocument();
    const goneAfterReason = () => expect(screen.queryByText(/ยังไม่ได้บันทึกทั้ง/)).not.toBeInTheDocument();

    // The panel of the offending item reopens so the reason can be entered.
    const again = screen.getByRole("group", { name: "แก้ไข BCM001" });
    await user.click(within(again).getByRole("button", { name: "Pole Clamp หัก" }));
    await user.type(within(again).getByRole("textbox", { name: /เหตุผลที่เสีย/ }), "; ตกพื้น");
    await user.click(within(again).getByRole("button", { name: "เสร็จ" }));
    goneAfterReason();
    await completeReceiptForm(user);
    await user.click(screen.getByRole("button", { name: /ยืนยันการรับคืน/ }));
    await waitFor(() => expect(receiptBatch).toHaveBeenCalledTimes(1));
    expect(receiptBatch.mock.calls[0][0].items[0]).toMatchObject({
      transaction_id: "t1",
      receipt_outcome: "defective",
      defect_reason: "Pole Clamp หัก; ตกพื้น",
    });
  });

  it("D41: a usable item sends no defect_reason", async () => {
    const user = userEvent.setup();
    renderPage();
    await addBcm(user, "BCM001");
    await completeReceiptForm(user);
    await user.click(await screen.findByRole("button", { name: /ยืนยันการรับคืน/ }));
    await waitFor(() => expect(receiptBatch).toHaveBeenCalledTimes(1));
    expect(receiptBatch.mock.calls[0][0].items[0]).not.toHaveProperty("defect_reason");
  });

  it("Cryo-Cuff: cuffs returned default to the issued counts and a reduced count is sent as a partial return", async () => {
    const user = userEvent.setup();
    renderPage();
    await addBcm(user, "CRYO1");
    await user.click(await screen.findByRole("button", { name: "แก้ไข CRYO1" }));
    const panel = screen.getByRole("group", { name: "แก้ไข CRYO1" });
    expect(within(panel).getAllByRole("listitem")).toHaveLength(6);
    expect(within(panel).getByLabelText("จำนวน Knee")).toHaveValue(2);
    expect(within(panel).getByLabelText("จำนวน Ankle")).toHaveValue(1);
    expect(within(panel).getByLabelText("จำนวน Shoulder")).toBeDisabled(); // none issued

    await user.clear(within(panel).getByLabelText("จำนวน Knee"));
    await user.type(within(panel).getByLabelText("จำนวน Knee"), "1");
    await user.click(within(panel).getByRole("button", { name: "เสร็จ" }));
    expect(screen.getByRole("button", { name: "แก้ไข CRYO1" })).toHaveTextContent("Cuff 2/3");

    await completeReceiptForm(user);
    await user.click(screen.getByRole("button", { name: "ยืนยันการรับคืน (1 เครื่อง)" }));
    await waitFor(() => expect(receiptBatch).toHaveBeenCalled());
    const item = receiptBatch.mock.calls[0][0].items[0];
    expect(item.transaction_id).toBe("tc");
    expect(item.cuffs_returned).toEqual({ back_hip_rib: 0, knee: 1, shoulder: 0, ankle: 1 });
    expect(item.checks).toMatchObject({ kind: "cryo_cuff", cuffs: { knee: 1, ankle: 1 } });
  });

  it("caps the returned count at the issued count and supports a device-only receipt (all zero)", async () => {
    const user = userEvent.setup();
    renderPage();
    await addBcm(user, "CRYO1");
    await user.click(await screen.findByRole("button", { name: "แก้ไข CRYO1" }));
    const panel = screen.getByRole("group", { name: "แก้ไข CRYO1" });
    await user.clear(within(panel).getByLabelText("จำนวน Knee"));
    await user.type(within(panel).getByLabelText("จำนวน Knee"), "9");
    expect(within(panel).getByLabelText("จำนวน Knee")).toHaveValue(2);
    await user.click(within(panel).getByLabelText("Knee"));
    await user.click(within(panel).getByLabelText("Ankle"));
    await user.click(within(panel).getByRole("button", { name: "เสร็จ" }));
    await completeReceiptForm(user);
    await user.click(screen.getByRole("button", { name: "ยืนยันการรับคืน (1 เครื่อง)" }));
    await waitFor(() => expect(receiptBatch).toHaveBeenCalled());
    expect(receiptBatch.mock.calls[0][0].items[0].cuffs_returned).toEqual({ back_hip_rib: 0, knee: 0, shoulder: 0, ankle: 0 });
  });

  it("keeps failed items with a Thai message and clears succeeded ones", async () => {
    receiptBatch.mockResolvedValueOnce({
      total: 2, succeeded: 1, failed: 1,
      results: [
        { index: 0, ok: true, equipment_id: "e1", transaction_id: "t1", transaction_no: "RX-9", cuffs_outstanding: null, error: null },
        { index: 1, ok: false, equipment_id: "c1", transaction_id: null, transaction_no: null, cuffs_outstanding: null,
          error: { code: "CUFF_RETURN_EXCEEDS_OUTSTANDING", message: "m", status: 409 } },
      ],
    });
    const user = userEvent.setup();
    renderPage();
    await addBcm(user, "BCM001");
    await addBcm(user, "CRYO1");
    await screen.findByRole("button", { name: "แก้ไข CRYO1" });
    await completeReceiptForm(user);
    await user.click(screen.getByRole("button", { name: "ยืนยันการรับคืน (2 เครื่อง)" }));
    expect(await screen.findByText("✓ BCM001 (RX-9)")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "แก้ไข BCM001" })).not.toBeInTheDocument();
    expect(screen.getByText(/CRYO1: จำนวน Cuff ที่รับคืนมากกว่า/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "แก้ไข CRYO1" })).toBeInTheDocument();
  });

  it("lists the selected ward's open transactions in an expandable section; tapping adds the item", async () => {
    const user = userEvent.setup();
    renderPage();
    await pickWard(user, "Ward A");
    const toggle = await screen.findByRole("button", { name: /เครื่องที่ค้างอยู่ Ward A \(2\)/ });
    await user.click(toggle);
    expect(screen.queryByText("Ventilator")).not.toBeInTheDocument(); // Ward B's
    // Owner 2026-12-06: each outstanding row names the BCM Code, not just the equipment type.
    expect(screen.getAllByTestId("outstanding-bcm").map((e) => e.textContent)).toContain("BCM001");
    await user.click(screen.getByRole("button", { name: "เพิ่ม Infusion Pump" }));
    expect(await screen.findByRole("button", { name: "แก้ไข BCM001" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /เครื่องที่ค้างอยู่ Ward A \(1\)/ })).toBeInTheDocument();
  });

  it("offers the outstanding-cuffs tab", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("tab", { name: "รับ Cuff ค้าง" }));
    expect(await screen.findByText("ไม่มี Cuff ค้าง")).toBeInTheDocument();
  });
});

describe("review fixes", () => {
  it("hides the phone field (the receipt API takes no phone)", async () => {
    renderPage();
    expect(await screen.findByLabelText("ชื่อผู้ส่งคืน")).toBeInTheDocument();
    expect(screen.queryByLabelText("เบอร์โทร")).not.toBeInTheDocument();
  });

  it("fetches the open-transaction list once for several scans (cached query data)", async () => {
    const user = userEvent.setup();
    renderPage();
    await addBcm(user, "BCM001");
    await screen.findByRole("button", { name: "แก้ไข BCM001" });
    await addBcm(user, "BCM002");
    await screen.findByRole("button", { name: "แก้ไข BCM002" });
    expect(listActiveBorrows).toHaveBeenCalledTimes(1);
  });

  it("ignores a second confirm while a submit is in flight (ref guard)", async () => {
    let release: (v: unknown) => void = () => undefined;
    receiptBatch.mockImplementationOnce(
      () =>
        new Promise((res) => {
          release = res;
        }),
    );
    const user = userEvent.setup();
    renderPage();
    await addBcm(user, "BCM001");
    await screen.findByRole("button", { name: "แก้ไข BCM001" });
    await completeReceiptForm(user);
    await user.dblClick(screen.getByRole("button", { name: "ยืนยันการรับคืน (1 เครื่อง)" }));
    expect(receiptBatch).toHaveBeenCalledTimes(1);
    release({ total: 1, succeeded: 1, failed: 0, results: [{ index: 0, ok: true, equipment_id: "e1", transaction_id: "t1", transaction_no: "RX-1", cuffs_outstanding: null, error: null }] });
    expect(await screen.findByText("✓ BCM001 (RX-1)")).toBeInTheDocument();
  });
});

describe("D28 prevention and undo (receipt)", () => {
  it("flags an at-pool device with a warning and no switch-to-dispatch suggestion", async () => {
    getEquipment.mockImplementation(async (id: string) => {
      const e = Object.values(EQ).find((x) => x.id === id)!;
      return id === "f1" ? { ...e, status: "available_at_pool" } : e;
    });
    const user = userEvent.setup();
    renderPage();
    await addBcm(user, "FREE1");
    expect(await screen.findByText("⚠ อยู่ในคลัง")).toBeInTheDocument();
    expect(screen.queryByText(/จ่ายแทน/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "จ่ายแทน" })).not.toBeInTheDocument();
    // Shown as a warning row (BCM + name) with a cancel, not as a receipt row.
    expect(screen.getByText("FREE1")).toBeInTheDocument();
    expect(screen.getByText("Free Pump")).toBeInTheDocument();
    expect(screen.getByText("⚠ อยู่ในคลัง")).toBeInTheDocument();
    // Same card as the Borrow device row: warn tone, truncated name, "›" affordance, cancel inside.
    const row = screen.getByText("FREE1").closest("div")!;
    expect(row.className).toContain("border-amber-500/60");
    expect(row).toHaveTextContent("›");
    expect(within(row).getByRole("button", { name: "ยกเลิก FREE1" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "สแกนเครื่อง (0 เครื่อง)" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "แก้ไข FREE1" })).not.toBeInTheDocument();
    expect(screen.getByTestId("loc")).toHaveTextContent("/return");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("cancels a pool row and never submits it as a receipt", async () => {
    getEquipment.mockImplementation(async (id: string) => {
      const e = Object.values(EQ).find((x) => x.id === id)!;
      return id === "f1" ? { ...e, status: "available_at_pool" } : e;
    });
    const user = userEvent.setup();
    renderPage();
    await addBcm(user, "BCM001");
    await screen.findByRole("button", { name: "แก้ไข BCM001" });
    await addBcm(user, "FREE1");
    await screen.findByText("⚠ อยู่ในคลัง");
    await completeReceiptForm(user);
    await user.click(screen.getByRole("button", { name: "ยืนยันการรับคืน (1 เครื่อง)" }));
    await waitFor(() => expect(receiptBatch).toHaveBeenCalledTimes(1));
    expect(JSON.stringify(receiptBatch.mock.calls[0][0])).not.toContain("f1");
    await user.click(screen.getByRole("button", { name: "ยกเลิก FREE1" }));
    expect(screen.queryByText("⚠ อยู่ในคลัง")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "จ่ายแทน" })).not.toBeInTheDocument();
  });
;

  it("flags a device scanned twice and does not add it twice", async () => {
    const user = userEvent.setup();
    renderPage();
    await addBcm(user, "BCM001");
    await screen.findByRole("button", { name: "แก้ไข BCM001" });
    await addBcm(user, "BCM001");
    expect(await screen.findByRole("alert")).toHaveTextContent("BCM001 สแกนซ้ำ");
    expect(screen.getByRole("heading", { name: "สแกนเครื่อง (1 เครื่อง)" })).toBeInTheDocument();
  });

  it("undo bar after a receipt offers เปลี่ยนเครื่อง but never แก้ Ward", async () => {
    useAuthStore.setState({ user: { id: "u", username: "u", full_name: "U", role: "equipment_pool_staff" } as never });
    const user = userEvent.setup();
    renderPage();
    await addBcm(user, "BCM001");
    await screen.findByRole("button", { name: "แก้ไข BCM001" });
    await completeReceiptForm(user);
    await user.click(screen.getByRole("button", { name: "ยืนยันการรับคืน (1 เครื่อง)" }));
    await screen.findByRole("button", { name: "บันทึกแล้ว · เลิกทำ (0:30)" });
    expect(screen.getByRole("button", { name: "เปลี่ยนเครื่อง" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "แก้ Ward" })).toBeNull();
    useAuthStore.setState({ user: null });
  });

  it("shows a 0:30 undo toast, reports a failed undo with the server message", async () => {
    undoTransaction.mockRejectedValue({ isAxiosError: true, response: { data: { detail: "หมดเวลาเลิกทำ" } } });
    const user = userEvent.setup();
    renderPage();
    await addBcm(user, "BCM001");
    await screen.findByRole("button", { name: "แก้ไข BCM001" });
    await completeReceiptForm(user);
    await user.click(screen.getByRole("button", { name: "ยืนยันการรับคืน (1 เครื่อง)" }));
    await user.click(await screen.findByRole("button", { name: "บันทึกแล้ว · เลิกทำ (0:30)" }));
    await waitFor(() => expect(undoTransaction).toHaveBeenCalledWith("x"));
    expect(await screen.findByText("✗ BCM001: หมดเวลาเลิกทำ")).toBeInTheDocument();
  });
});

describe("D28 partial undo (receipt)", () => {
  it("keeps the failed item listed when only some undos succeed", async () => {
    receiptBatch.mockImplementation(async () => ({
      total: 2, succeeded: 2, failed: 0,
      results: [
        { index: 0, ok: true, equipment_id: null, transaction_id: "t1", transaction_no: "RX-1", cuffs_outstanding: null, error: null },
        { index: 1, ok: true, equipment_id: null, transaction_id: "t2", transaction_no: "RX-2", cuffs_outstanding: null, error: null },
      ],
    }));
    undoTransaction
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce({ isAxiosError: true, response: { data: { detail: "หมดเวลาเลิกทำ" } } });
    const user = userEvent.setup();
    renderPage();
    await addBcm(user, "BCM001");
    await screen.findByRole("button", { name: "แก้ไข BCM001" });
    await addBcm(user, "BCM002");
    await screen.findByRole("button", { name: "แก้ไข BCM002" });
    await completeReceiptForm(user);
    await user.click(screen.getByRole("button", { name: "ยืนยันการรับคืน (2 เครื่อง)" }));
    await user.click(await screen.findByRole("button", { name: /บันทึกแล้ว · เลิกทำ/ }));
    expect(await screen.findByText("✗ BCM002: หมดเวลาเลิกทำ")).toBeInTheDocument();
    expect(screen.getByText("✓ BCM002 (RX-2)")).toBeInTheDocument();
    expect(screen.queryByText("✓ BCM001 (RX-1)")).not.toBeInTheDocument();
  });

  it("does not offer the dispatch switch when the fresh status says issued", async () => {
    const user = userEvent.setup();
    renderPage();
    await addBcm(user, "FREE1"); // fixture status issued_to_ward, no open tx
    expect(await screen.findByRole("alert")).toHaveTextContent("⛔ FREE1 ไม่ได้ถูกจ่ายออกไป ไม่ถูกเพิ่ม");
    expect(screen.queryByRole("button", { name: "จ่ายแทน" })).not.toBeInTheDocument();
  });
});

describe("scan heading and compact ward card (Owner 2026-12-06)", () => {
  it("shows the count as a bold green pill and folds the ward card while the camera is open", async () => {
    const user = userEvent.setup();
    renderPage();
    const pill = await screen.findByTestId("scan-count");
    expect(pill).toHaveTextContent("0");
    expect(pill.className).toMatch(/font-bold/);
    expect(pill.className).toMatch(/green/);
    expect(screen.getByRole("heading", { name: "สแกนเครื่อง (0 เครื่อง)" })).toBeInTheDocument();

    // No ward yet: stays expanded.
    await user.click(screen.getByRole("button", { name: "สแกน QR" }));
    expect(screen.getByLabelText("ค้นหาหอผู้ป่วย")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "ปิดกล้อง" }));

    await pickWard(user, "Ward A");
    await user.type(screen.getByLabelText("ชื่อผู้ส่งคืน"), "คุณมาลี");
    await user.click(screen.getByRole("button", { name: "สแกน QR" }));
    expect(screen.queryByLabelText("ค้นหาหอผู้ป่วย")).not.toBeInTheDocument();
    expect(screen.getByTestId("ward-compact")).toHaveTextContent("Ward A · คุณมาลี");
    expect(screen.getByRole("button", { name: "ปิดกล้อง" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /แก้ไข/ }));
    expect(screen.getByLabelText("ชื่อผู้ส่งคืน")).toHaveValue("คุณมาลี");
  });
});

describe("scan status line names the device (Owner 2026-12-07)", () => {
  it("shows BCM and the issued status (not red) on success, and BCM + problem otherwise", async () => {
    const user = userEvent.setup();
    renderPage();
    await addBcm(user, "BCM001");
    await waitFor(() => expect(screen.getByTestId("scan-status")).toHaveTextContent("✓พบเครื่อง BCM001 · จ่ายให้ Ward แล้ว"));
    expect(screen.getByTestId("scan-status-detail").className).not.toMatch(/red/);

    await addBcm(user, "BCM001");
    await waitFor(() => expect(screen.getByTestId("scan-status")).toHaveTextContent("✗BCM001 สแกนซ้ำ"));
    expect(screen.getByTestId("scan-status").className).toMatch(/red/);

    await addBcm(user, "FREE1");
    await waitFor(() => expect(screen.getByTestId("scan-status")).toHaveTextContent("✗FREE1 ไม่ได้ถูกจ่ายออก"));

    await addBcm(user, "NOPE");
    await waitFor(() => expect(screen.getByTestId("scan-status")).toHaveTextContent("✗NOPE ไม่พบ"));
  });
});

describe("outdated data on this phone (Owner 2026-12-22)", () => {
  const refused = (code: string) => ({
    total: 1, succeeded: 0, failed: 1,
    results: [{ index: 0, ok: false, equipment_id: null, transaction_id: null, transaction_no: null, cuffs_outstanding: null, error: { code, message: code, status: 409 } }],
  });

  it("uses the device's present dispatch when the remembered list holds an older one", async () => {
    const user = userEvent.setup();
    renderPage();
    await pickWard(user, "Ward A");
    await waitFor(() => expect(listActiveBorrows).toHaveBeenCalledTimes(1));
    active = [tx("t1-new", EQ.BCM001, "ward-2")]; // received and dispatched again elsewhere
    getDispatchCheck.mockResolvedValue({ checklist_kind: "standard", open_transaction_id: "t1-new" });
    await addBcm(user, "BCM001");
    await completeReceiptForm(user);
    await user.click(await screen.findByRole("button", { name: "ยืนยันการรับคืน (1 เครื่อง)" }));
    await waitFor(() => expect(receiptBatch).toHaveBeenCalledTimes(1));
    expect(receiptBatch.mock.calls[0][0].items[0].transaction_id).toBe("t1-new");
  });

  it("removes a device someone else received meanwhile, and says so", async () => {
    const user = userEvent.setup();
    renderPage();
    await addBcm(user, "BCM001");
    await screen.findByRole("button", { name: "แก้ไข BCM001" });
    active = [];
    receiptBatch.mockResolvedValueOnce(refused("TRANSACTION_ALREADY_RETURNED"));
    await completeReceiptForm(user);
    await user.click(screen.getByRole("button", { name: "ยืนยันการรับคืน (1 เครื่อง)" }));
    expect(await screen.findByText(/BCM001 มีการรับคืนไปแล้ว ไม่ต้องรับซ้ำ/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "แก้ไข BCM001" })).not.toBeInTheDocument();
  });

  it("asks again before receiving a dispatch made after the scan", async () => {
    const user = userEvent.setup();
    renderPage();
    await addBcm(user, "BCM001");
    await screen.findByRole("button", { name: "แก้ไข BCM001" });
    active = [tx("t1-new", EQ.BCM001, "ward-2")];
    receiptBatch.mockResolvedValueOnce(refused("TRANSACTION_ALREADY_RETURNED"));
    await completeReceiptForm(user);
    await user.click(screen.getByRole("button", { name: "ยืนยันการรับคืน (1 เครื่อง)" }));
    expect(await screen.findByText(/จ่ายใหม่ไป Ward B/)).toBeInTheDocument();
    expect(receiptBatch).toHaveBeenCalledTimes(1);
    await completeReceiptForm(user);
    await user.click(screen.getByRole("button", { name: "ยืนยันการรับคืน (1 เครื่อง)" }));
    await waitFor(() => expect(receiptBatch).toHaveBeenCalledTimes(2));
    expect(receiptBatch.mock.calls[1][0].items[0].transaction_id).toBe("t1-new");
  });

  it("scanning a listed device again replaces a dispatch that is no longer open", async () => {
    const user = userEvent.setup();
    renderPage();
    await pickWard(user, "Ward A");
    await addBcm(user, "BCM001");
    await screen.findByRole("button", { name: "แก้ไข BCM001" });
    active = [tx("t1-new", EQ.BCM001, "ward-2")];
    getDispatchCheck.mockResolvedValue({ checklist_kind: "standard", open_transaction_id: "t1-new" });
    await addBcm(user, "BCM001");
    expect(await screen.findByText(/จ่ายใหม่ไป Ward B/)).toBeInTheDocument();
    await completeReceiptForm(user);
    await user.click(screen.getByRole("button", { name: "ยืนยันการรับคืน (1 เครื่อง)" }));
    await waitFor(() => expect(receiptBatch).toHaveBeenCalledTimes(1));
    expect(receiptBatch.mock.calls[0][0].items[0].transaction_id).toBe("t1-new");
  });

  it("looks a device up again after it was shown as at the pool", async () => {
    const user = userEvent.setup();
    getEquipment.mockImplementation(async () => ({ ...EQ.FREE1, status: "available_at_pool" }));
    renderPage();
    await addBcm(user, "FREE1");
    await screen.findByText("⚠ อยู่ในคลัง");
    active = [tx("tf", EQ.FREE1)]; // dispatched from another phone
    await addBcm(user, "FREE1");
    expect(await screen.findByRole("button", { name: "แก้ไข FREE1" })).toBeInTheDocument();
    expect(screen.queryByText("⚠ อยู่ในคลัง")).not.toBeInTheDocument();
  });
});

describe("D65: a receipt needs the returning ward and the sender's name", () => {
  it("saves nothing and says what is missing, then saves when both are filled in", async () => {
    const user = userEvent.setup();
    renderPage();
    await addBcm(user, "BCM001");
    const confirm = await screen.findByRole("button", { name: "ยืนยันการรับคืน (1 เครื่อง)" });
    await user.click(confirm);
    expect(screen.getByText("ยังไม่ได้บันทึก: กรุณาเลือกหอผู้ป่วยที่ส่งคืน และใส่ชื่อผู้ส่งคืน")).toBeInTheDocument();
    await pickWard(user, "Ward A");
    await user.type(screen.getByLabelText("ชื่อผู้ส่งคืน"), "   ");
    await user.click(confirm);
    expect(screen.getByText("ยังไม่ได้บันทึก: กรุณาใส่ชื่อผู้ส่งคืน")).toBeInTheDocument();
    expect(receiptBatch).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText("ชื่อผู้ส่งคืน"), "คุณมาลี");
    expect(screen.queryByText(/ยังไม่ได้บันทึก/)).not.toBeInTheDocument();
    await user.click(confirm);
    await waitFor(() => expect(receiptBatch).toHaveBeenCalledTimes(1));
  });

  it("changing the ward keeps the sender's name (Owner 2026-12-22)", async () => {
    const user = userEvent.setup();
    renderPage();
    await pickWard(user, "Ward A");
    await user.type(screen.getByLabelText("ชื่อผู้ส่งคืน"), "คุณมาลี");
    await user.clear(screen.getByLabelText("ค้นหาหอผู้ป่วย"));
    await pickWard(user, "Ward B");
    expect(screen.getByLabelText("ชื่อผู้ส่งคืน")).toHaveValue("คุณมาลี");
  });
});

describe("scanning while a save is running (2026-12-22)", () => {
  it("keeps the device that was scanned after confirm was pressed", async () => {
    let answer!: (v: unknown) => void;
    receiptBatch.mockReturnValueOnce(new Promise((r) => (answer = r)));
    const user = userEvent.setup();
    renderPage();
    await addBcm(user, "BCM001");
    await screen.findByRole("button", { name: "แก้ไข BCM001" });
    await completeReceiptForm(user);
    await user.click(screen.getByRole("button", { name: "ยืนยันการรับคืน (1 เครื่อง)" }));
    await waitFor(() => expect(receiptBatch).toHaveBeenCalledTimes(1));
    await addBcm(user, "BCM002");
    await screen.findByRole("button", { name: "แก้ไข BCM002" });
    answer({ total: 1, succeeded: 1, failed: 0, results: [{ index: 0, ok: true, equipment_id: "e1", transaction_id: "t9", transaction_no: "TX-9", cuffs_outstanding: null, error: null }] });
    await waitFor(() => expect(screen.queryByRole("button", { name: "แก้ไข BCM001" })).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "แก้ไข BCM002" })).toBeInTheDocument();
  });

  it("locks a device while it is being saved, not one scanned later, and unlocks it if the save fails", async () => {
    let refuse!: (e: unknown) => void;
    receiptBatch.mockReturnValueOnce(new Promise((_, reject) => (refuse = reject)));
    const user = userEvent.setup();
    renderPage();
    await addBcm(user, "BCM001");
    const row1 = await screen.findByRole("button", { name: "แก้ไข BCM001" });
    await completeReceiptForm(user);
    await user.click(row1);
    await user.click(screen.getByRole("button", { name: "ยืนยันการรับคืน (1 เครื่อง)" }));
    await waitFor(() => expect(receiptBatch).toHaveBeenCalledTimes(1));
    const panel1 = screen.getByRole("group", { name: "แก้ไข BCM001" });
    expect(within(panel1).getByRole("button", { name: "ลบออก" })).toBeDisabled();
    expect(within(panel1).getByRole("button", { name: "เสีย" })).toBeDisabled();
    expect(screen.getByLabelText("หมายเหตุ (ไม่บังคับ)")).toBeDisabled();
    await addBcm(user, "BCM002");
    await user.click(await screen.findByRole("button", { name: "แก้ไข BCM002" }));
    expect(within(screen.getByRole("group", { name: "แก้ไข BCM002" })).getByRole("button", { name: "ลบออก" })).toBeEnabled();
    refuse(new Error("x"));
    await waitFor(() => expect(screen.getByLabelText("หมายเหตุ (ไม่บังคับ)")).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "แก้ไข BCM001" }));
    expect(within(screen.getByRole("group", { name: "แก้ไข BCM001" })).getByRole("button", { name: "ลบออก" })).toBeEnabled();
  });
});
