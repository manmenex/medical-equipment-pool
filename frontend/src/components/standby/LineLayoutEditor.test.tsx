import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LineLayoutEditor } from "@/components/standby/LineLayoutEditor";
import type { LineLayout } from "@/services/standbyLineLayout";

const fetchLineLayout = vi.fn();
const saveLineLayout = vi.fn();
const resetLineLayout = vi.fn();
const previewLineLayout = vi.fn();
vi.mock("@/services/standbyLineLayout", async () => {
  const actual = await vi.importActual<typeof import("@/services/standbyLineLayout")>("@/services/standbyLineLayout");
  return {
    ...actual,
    fetchLineLayout: (...a: unknown[]) => fetchLineLayout(...a),
    saveLineLayout: (...a: unknown[]) => saveLineLayout(...a),
    resetLineLayout: (...a: unknown[]) => resetLineLayout(...a),
    previewLineLayout: (...a: unknown[]) => previewLineLayout(...a),
  };
});
vi.mock("@/services/masterData", () => ({
  listCategories: () => Promise.resolve([{ id: "c1", name: "Monitor" }]),
}));

const layout: LineLayout = {
  cutoff: "night",
  is_default: true,
  layout: [
    { type: "builtin", key: "header", label: null, visible: true, default_label: "Infusion pump standby" },
    { type: "ward", ward_key: "ward:Ward 5", ward_id: null, label: null, visible: true, default_label: "W5" },
    { type: "text", text: "", visible: true },
  ],
};

function mount(onClose = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <LineLayoutEditor
        date="2026-07-28"
        cutoff="night"
        wards={[{ key: "ward:Ward 5", label: "Ward 5", ward_id: "w1", system_value: 1, override_value: null, effective_value: 1 }]}
        onClose={onClose}
      />
    </QueryClientProvider>,
  );
  return onClose;
}

describe("LineLayoutEditor", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchLineLayout.mockResolvedValue(layout);
    previewLineLayout.mockResolvedValue("preview text");
    saveLineLayout.mockResolvedValue({ ...layout, is_default: false });
    resetLineLayout.mockResolvedValue(layout);
  });

  it("lists lines, reorders, hides, adds text and a device-type line, and saves", async () => {
    const user = userEvent.setup();
    const onClose = mount();
    const rows = await screen.findAllByTestId("layout-row");
    expect(rows).toHaveLength(3);
    await waitFor(() => expect(screen.getByTestId("layout-preview")).toHaveTextContent("preview text"));

    await user.click(within(rows[0]).getByRole("button", { name: "เลื่อนลง" }));
    expect(within(screen.getAllByTestId("layout-row")[1]).getByText("Infusion pump standby")).toBeInTheDocument();

    await user.click(within(screen.getAllByTestId("layout-row")[0]).getByLabelText("แสดงบรรทัดนี้"));
    await user.click(screen.getByRole("button", { name: "+ เพิ่มข้อความ/บรรทัดว่าง" }));
    await user.selectOptions(screen.getByLabelText("ประเภทเครื่อง"), "c1");
    await user.selectOptions(screen.getByLabelText("นับอะไร"), "out");
    await user.click(screen.getByRole("button", { name: "+ เพิ่มบรรทัดนับเครื่อง" }));
    expect(screen.getAllByTestId("layout-row")).toHaveLength(5);

    await user.click(screen.getByRole("button", { name: "บันทึก" }));
    await waitFor(() => expect(saveLineLayout).toHaveBeenCalled());
    const sent = saveLineLayout.mock.calls[0][1];
    expect(sent[0].type).toBe("ward");
    expect(sent[0].visible).toBe(false);
    expect(sent[sent.length - 1]).toMatchObject({ type: "category", category_id: "c1", measure: "out" });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("re-renders the preview from the edited layout and resets to default", async () => {
    const user = userEvent.setup();
    const onClose = mount();
    await screen.findAllByTestId("layout-row");
    await user.type(screen.getByLabelText("ชื่อบรรทัด หอ: Ward 5"), "หอ5");
    await waitFor(() => {
      const last = previewLineLayout.mock.calls[previewLineLayout.mock.calls.length - 1];
      expect(last?.[2][1]).toMatchObject({ type: "ward", label: "หอ5" });
    });
    await user.click(screen.getByRole("button", { name: "คืนค่าเริ่มต้น" }));
    await waitFor(() => expect(resetLineLayout).toHaveBeenCalledWith("night"));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});
