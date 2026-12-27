import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MonitorJobDialog } from "@/components/MonitorJobDialog";
import { addDeviceToJob, moveJobWard } from "@/services/borrow";
import type { MonitorEvent } from "@/services/monitor";

vi.mock("@/hooks/useQuickPresets", () => ({ useQuickPresets: () => ({ wardIds: [], reasons: ["ผิดหอ"], canEdit: false }) }));
vi.mock("@/services/masterData", () => ({
  listWards: async () => [
    { id: "w1", name: "ICU" },
    { id: "w2", name: "CCU" },
  ],
}));
vi.mock("@/components/EquipmentAutocomplete", () => ({
  EquipmentAutocomplete: ({ onChange }: { onChange: (e: unknown) => void }) => (
    <button type="button" onClick={() => onChange({ id: "e9", equipment_name: "Pump", bcm_code: "BCM-9" })}>
      เลือกเครื่อง
    </button>
  ),
}));
vi.mock("@/services/borrow", () => ({
  WARD_CORRECTION_REASON_MAX_LENGTH: 500,
  voidTransaction: vi.fn(),
  switchTransactionAction: vi.fn(),
  getTransaction: vi.fn(),
  addDeviceToJob: vi.fn(),
  moveJobWard: vi.fn(),
}));

function ev(id: string, over: Partial<MonitorEvent> = {}): MonitorEvent {
  return {
    id, kind: "dispatch", event_at: "2026-07-28T03:00:10Z", business_date: "2026-07-28", shift: "day",
    ward: { id: "w1", name: "ICU" }, operator: { id: "u1", full_name: "S" },
    equipment: { id: `e-${id}`, bcm_code: `BCM-${id}`, name: "Pump", category: null },
    receipt_outcome: null, close_reason: null, is_open: true,
    ...over,
  } as MonitorEvent;
}

function mount(events: MonitorEvent[], action?: string, onFinished = vi.fn(async () => true)) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MonitorJobDialog events={events} title="ICU" onClose={() => {}} onEditChecks={() => {}} onFinished={onFinished} />
    </QueryClientProvider>,
  );
  if (action) fireEvent.click(screen.getByRole("button", { name: action }));
  return onFinished;
}

describe("MonitorJobDialog: add device / move ward", () => {
  beforeEach(() => vi.clearAllMocks());

  it("adds a device to the job using an open item as the reference", async () => {
    vi.mocked(addDeviceToJob).mockResolvedValue({} as never);
    const done = mount([ev("t1"), ev("t2")], "เพิ่มเครื่องเข้าชุด");
    const btn = screen.getByRole("button", { name: "เพิ่มเข้าชุด" });
    expect(btn).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "เลือกเครื่อง" }));
    fireEvent.click(btn);
    await waitFor(() => expect(addDeviceToJob).toHaveBeenCalledWith("t1", "e9"));
    await waitFor(() => expect(done).toHaveBeenCalledWith(null));
    expect(await screen.findByRole("status")).toHaveTextContent("เพิ่ม BCM-9 เข้าชุดแล้ว");
  });

  it("shows the server error when the device is not available", async () => {
    vi.mocked(addDeviceToJob).mockRejectedValue({ response: { data: { error: { message: "Equipment is currently in status 'issued_to_ward'" } } } });
    mount([ev("t1")], "เพิ่มเครื่องเข้าชุด");
    fireEvent.click(screen.getByRole("button", { name: "เลือกเครื่อง" }));
    fireEvent.click(screen.getByRole("button", { name: "เพิ่มเข้าชุด" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("moves only the open items, needs a ward and a reason", async () => {
    vi.mocked(moveJobWard).mockResolvedValue([] as never);
    mount([ev("t1"), ev("t2", { is_open: false }), ev("t3", { voided: true })], "ย้ายไปหอผู้ป่วยอื่น");
    fireEvent.click(screen.getByRole("checkbox", { name: /ทั้งงาน/ }));
    const move = screen.getByRole("button", { name: "ยืนยันย้าย (1 เครื่อง)" });
    expect(move).toBeDisabled();
    await screen.findByRole("option", { name: "CCU" });
    fireEvent.change(screen.getByLabelText("หอผู้ป่วยใหม่"), { target: { value: "w2" } });
    expect(move).toBeDisabled(); // reason still missing
    fireEvent.click(screen.getByRole("button", { name: "ผิดหอ" }));
    expect(move).toBeEnabled();
    fireEvent.click(move);
    await waitFor(() => expect(moveJobWard).toHaveBeenCalledWith(["t1"], "w2", "ผิดหอ"));
  });

  it("reports a failed move as changing nothing", async () => {
    vi.mocked(moveJobWard).mockRejectedValue(new Error("boom"));
    mount([ev("t1")], "ย้ายไปหอผู้ป่วยอื่น");
    await screen.findByRole("option", { name: "CCU" });
    fireEvent.change(screen.getByLabelText("หอผู้ป่วยใหม่"), { target: { value: "w2" } });
    fireEvent.click(screen.getByRole("button", { name: "ผิดหอ" }));
    fireEvent.click(screen.getByRole("button", { name: /ยืนยันย้าย/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("ไม่มีรายการใดถูกเปลี่ยน");
  });

  it("hides both actions for a receipt job", () => {
    mount([ev("r1", { kind: "receipt", is_open: false })]);
    expect(screen.queryByRole("button", { name: "เพิ่มเครื่องเข้าชุด" })).toBeNull();
    expect(screen.queryByRole("button", { name: "ย้ายไปหอผู้ป่วยอื่น" })).toBeNull();
  });
});
