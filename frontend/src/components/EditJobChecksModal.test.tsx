import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { EditJobChecksModal, type EditableJob } from "@/components/EditJobChecksModal";
import { editTransactionChecks } from "@/services/borrow";
import type { MonitorEvent } from "@/services/monitor";

vi.mock("@/hooks/useQuickPresets", () => ({ useQuickPresets: () => ({ wardIds: [], reasons: ["ติ๊กผิด"], canEdit: false }) }));
vi.mock("@/services/borrow", () => ({
  WARD_CORRECTION_REASON_MAX_LENGTH: 500,
  editTransactionChecks: vi.fn(),
}));

const ev = (id: string, bcm: string, extra: Partial<MonitorEvent> = {}) =>
  ({
    is_open: true,
    id, kind: "dispatch", event_at: "2026-07-28T03:00:10Z", business_date: "2026-07-28", shift: "day",
    ward: { id: "w1", name: "ICU" }, operator: { id: "u1", full_name: "S" },
    equipment: { id: `e${id}`, bcm_code: bcm, name: "Pump", category: null },
    receipt_outcome: null, close_reason: null, checklist_kind: "standard",
    checks: { kind: "standard", screen_ok: true, charger_ok: true, clamp_ok: true },
    ...extra,
  }) as MonitorEvent;

const cryo = ev("3", "BCM-C", {
  checklist_kind: "cryo_cuff",
  checks: { kind: "cryo_cuff", body_ok: true, charger_ok: true, lid_with_charger_ok: true, lid_without_charger_ok: true, hose_oring_ok: true, cuff_ok: true, cuffs: { back_hip_rib: 0, knee: 2, shoulder: 0, ankle: 0 } },
});
const jobs: EditableJob[] = [
  { key: "j1", label: "ICU · 10:00", events: [ev("1", "BCM-1"), ev("2", "BCM-2")] },
  { key: "j2", label: "ER · 11:00", events: [cryo] },
];

function setup(initialJobKey = "j1", initialEventId?: string) {
  const onSaved = vi.fn();
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <EditJobChecksModal jobs={jobs} initialJobKey={initialJobKey} initialEventId={initialEventId} onClose={onClose} onSaved={onSaved} />
    </QueryClientProvider>,
  );
  return { onSaved, onClose };
}

describe("EditJobChecksModal", () => {
  beforeEach(() => {
    vi.mocked(editTransactionChecks).mockReset();
  });

  it("offers only the latest event of each transaction (open dispatch or receipt)", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <EditJobChecksModal
          jobs={[{ key: "j", label: "J", events: [ev("1", "BCM-OPEN"), ev("2", "BCM-RETURNED", { is_open: false })] }]}
          initialJobKey="j"
          onClose={() => {}}
          onSaved={() => {}}
        />
      </QueryClientProvider>,
    );
    expect(screen.getByRole("button", { name: "BCM-OPEN" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "BCM-RETURNED" })).toBeNull();
  });

  it("opens as a modal dialog on the chosen device", () => {
    setup("j1", "2");
    expect(screen.getByRole("dialog", { name: "แก้ไขเครื่องมือเสริม" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "BCM-2" })).toHaveAttribute("aria-pressed", "true");
  });

  it("edits ticks of two devices in a job and saves each through the edit-checks service", async () => {
    vi.mocked(editTransactionChecks).mockResolvedValue({} as never);
    const { onSaved } = setup();
    const save = screen.getByRole("button", { name: /^บันทึก/ });
    expect(save).toBeDisabled();
    fireEvent.click(within(screen.getByRole("region", { name: "รายการตรวจ BCM-1" })).getByLabelText("หน้าจอไม่แตกร้าว"));
    fireEvent.click(screen.getByRole("button", { name: "BCM-2" }));
    fireEvent.click(within(screen.getByRole("region", { name: "รายการตรวจ BCM-2" })).getByLabelText("สายชาร์จไม่ขาด"));
    fireEvent.click(screen.getByRole("button", { name: "ติ๊กผิด" }));
    expect(screen.getByRole("button", { name: "บันทึก (2 เครื่อง)" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "บันทึก (2 เครื่อง)" }));
    await waitFor(() => expect(editTransactionChecks).toHaveBeenCalledTimes(2));
    expect(editTransactionChecks).toHaveBeenCalledWith("1", "ติ๊กผิด", { kind: "standard", screen_ok: false, charger_ok: true, clamp_ok: true }, "dispatch");
    expect(editTransactionChecks).toHaveBeenCalledWith("2", "ติ๊กผิด", { kind: "standard", screen_ok: true, charger_ok: false, clamp_ok: true }, "dispatch");
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it("switches job and edits Cryo-Cuff ticks and cuff counts", async () => {
    vi.mocked(editTransactionChecks).mockResolvedValue({} as never);
    setup();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "j2" } });
    expect(screen.getByRole("button", { name: "BCM-C" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: /Cuff ไม่ปกติ/ }));
    fireEvent.click(screen.getByRole("button", { name: "ติ๊กผิด" }));
    fireEvent.click(screen.getByRole("button", { name: "บันทึก (1 เครื่อง)" }));
    await waitFor(() => expect(editTransactionChecks).toHaveBeenCalledTimes(1));
    const sent = vi.mocked(editTransactionChecks).mock.calls[0][2] as { cuff_ok: boolean; cuffs: { knee: number } };
    expect(sent.cuff_ok).toBe(false);
    expect(sent.cuffs.knee).toBe(2);
  });

  it("shows a failure on its device and keeps the dialog open", async () => {
    vi.mocked(editTransactionChecks).mockRejectedValue(new Error("boom"));
    const { onSaved } = setup();
    fireEvent.click(screen.getByLabelText("Pole Clamp ไม่แตกหัก"));
    fireEvent.click(screen.getByRole("button", { name: "ติ๊กผิด" }));
    fireEvent.click(screen.getByRole("button", { name: "บันทึก (1 เครื่อง)" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("BCM-1");
    expect(onSaved).not.toHaveBeenCalled();
  });
});
