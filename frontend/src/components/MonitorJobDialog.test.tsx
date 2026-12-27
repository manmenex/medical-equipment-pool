import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { useRef } from "react";
import { describe, expect, it, vi } from "vitest";

import { ModalBackdrop, useModalPanel } from "@/components/ModalBackdrop";
import { MonitorJobDialog } from "@/components/MonitorJobDialog";
import type { MonitorEvent } from "@/services/monitor";

vi.mock("@/hooks/useQuickPresets", () => ({ useQuickPresets: () => ({ wardIds: [], reasons: ["เสีย", "ผิดเครื่อง"], canEdit: false }) }));
vi.mock("@/services/masterData", () => ({ listWards: async () => [] }));
vi.mock("@/services/borrow", () => ({
  WARD_CORRECTION_REASON_MAX_LENGTH: 500,
  voidTransaction: vi.fn(),
  switchTransactionAction: vi.fn(),
}));

const event = {
  id: "1", kind: "dispatch", event_at: "2026-07-28T03:00:10Z", business_date: "2026-07-28", shift: "day",
  ward: { id: "w1", name: "ICU" }, operator: { id: "u1", full_name: "S" },
  equipment: { id: "e1", bcm_code: "BCM-1", name: "Pump", category: null },
  receipt_outcome: null, close_reason: null, is_open: true,
} as MonitorEvent;

describe("MonitorJobDialog on open", () => {
  it("shows its top: panel focused (not a bottom control), scrollTop 0, page scroll locked, above the nav", () => {
    const qc = new QueryClient();
    const { unmount } = render(
      <QueryClientProvider client={qc}>
        <MonitorJobDialog events={[event]} title="ICU" onClose={() => {}} onEditChecks={() => {}} onFinished={async () => true} />
      </QueryClientProvider>,
    );
    const panel = screen.getByRole("dialog", { name: "แก้ไขงาน" });
    expect(screen.getByRole("heading", { name: "แก้ไข" })).toBeInTheDocument();
    expect(document.activeElement).toBe(panel);
    expect(panel.scrollTop).toBe(0);
    expect(panel.className).toMatch(/overflow-y-auto/);
    expect(panel.className).toMatch(/max-h-\[calc\(100dvh/);
    expect(document.body.style.overflow).toBe("hidden");
    const backdrop = panel.parentElement!;
    expect(backdrop.parentElement).toBe(document.body); // portal: not trapped under the nav
    expect(backdrop.className).toMatch(/z-\[60\]/);
    unmount();
    expect(document.body.style.overflow).not.toBe("hidden");
  });

  it("nested modals unmounted together restore the original body overflow and the opener focus", () => {
    function M() {
      const r = useRef<HTMLDivElement>(null);
      useModalPanel(r);
      return (
        <ModalBackdrop>
          <div ref={r} tabIndex={-1} />
        </ModalBackdrop>
      );
    }
    document.body.style.overflow = "auto";
    const btn = document.createElement("button");
    document.body.appendChild(btn);
    btn.focus();
    const { unmount } = render(
      <>
        <M />
        <M />
      </>,
    );
    expect(document.body.style.overflow).toBe("hidden");
    unmount();
    expect(document.body.style.overflow).toBe("auto");
    expect(document.activeElement).toBe(btn);
    btn.remove();
    document.body.style.overflow = "";
  });
});
