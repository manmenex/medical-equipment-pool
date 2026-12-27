import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getTransaction = vi.fn();
const correctTransactionWard = vi.fn();
const changeTransactionDevice = vi.fn();
vi.mock("@/services/borrow", () => ({
  WARD_CORRECTION_REASON_MAX_LENGTH: 500,
  getTransaction: (...a: unknown[]) => getTransaction(...a),
  correctTransactionWard: (...a: unknown[]) => correctTransactionWard(...a),
  changeTransactionDevice: (...a: unknown[]) => changeTransactionDevice(...a),
  undoTransaction: vi.fn(),
  voidTransaction: vi.fn(),
  switchTransactionAction: vi.fn(),
}));
vi.mock("@/services/masterData", () => ({
  listWards: async () => [
    { id: "w1", code: "W1", name: "Ward A", department_id: null },
    { id: "w2", code: "W2", name: "Ward B", department_id: null },
  ],
}));
vi.mock("@/hooks/useQuickPresets", () => ({ useQuickPresets: () => ({ wardIds: [], reasons: ["ผิดเครื่อง", "ผิด Ward"], canEdit: false }) }));
vi.mock("@/components/entry/ScanBar", () => ({
  ScanBar: ({ onBcm }: { onBcm: (t: string) => unknown }) => <button onClick={() => void onBcm("BCM-NEW")}>mock-scan</button>,
}));
vi.mock("@/components/entry/lookup", () => ({ resolveBcmText: async () => ({ id: "eq-new", bcm_code: "BCM-NEW" }) }));
vi.mock("@/services/equipment", () => ({
  getEquipment: async () => ({ id: "eq-new", bcm_code: "BCM-NEW", asset_number: null, equipment_name: "Pump" }),
  resolveEquipmentByQr: vi.fn(),
}));

import { UndoEditActions } from "@/components/entry/UndoEditActions";
import { useAuthStore } from "@/store/authStore";

const tx = (id: string) => ({
  id,
  transaction_no: `TX-${id}`,
  equipment: { id: `eq-${id}`, asset_number: null, equipment_name: "Pump", status: "issued_to_ward" },
  quantity: 1,
  borrowed_at: "2026-12-06T01:00:00Z",
  returned_at: null,
  borrower_name: null,
  ward_id: "w1",
  status: "open",
});

function setup(ids: string[], labels?: string[], kind: "dispatch" | "receipt" = "dispatch") {
  const onEdited = vi.fn();
  const qc = new QueryClient();
  render(
    <QueryClientProvider client={qc}>
      <UndoEditActions ids={ids} labels={labels} kind={kind} onEdited={onEdited} />
    </QueryClientProvider>,
  );
  return onEdited;
}

beforeEach(() => {
  useAuthStore.setState({ user: { id: "u", username: "u", full_name: "U", role: "equipment_pool_staff" } as never });
  getTransaction.mockImplementation(async (id: string) => tx(id));
});
afterEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({ user: null });
});

describe("UndoEditActions", () => {
  it("renders nothing for a role that cannot correct", () => {
    useAuthStore.setState({ user: { id: "u", username: "u", full_name: "U", role: "viewer" } as never });
    setup(["a"]);
    expect(screen.queryByRole("button", { name: "แก้ Ward" })).toBeNull();
  });

  it("แก้ Ward opens the existing ward correction dialog and calls the correction service", async () => {
    correctTransactionWard.mockResolvedValue({ ...tx("a"), ward_id: "w2" });
    const user = userEvent.setup();
    const onEdited = setup(["a"]);
    await user.click(screen.getByRole("button", { name: "แก้ Ward" }));
    await user.selectOptions(await screen.findByLabelText("แผนกที่ถูกต้อง *"), "w2");
    await user.type(screen.getByLabelText(/เหตุผลในการแก้ไข/), "เลือก Ward ผิด");
    await user.click(screen.getByRole("button", { name: /ยืนยัน/ }));
    await waitFor(() => expect(correctTransactionWard).toHaveBeenCalledWith("a", { ward_id: "w2", reason: "เลือก Ward ผิด" }));
    await waitFor(() => expect(onEdited).toHaveBeenCalled());
  });

  it("เปลี่ยนเครื่อง opens the D28 change-device dialog and calls the service", async () => {
    changeTransactionDevice.mockResolvedValue({});
    const user = userEvent.setup();
    const onEdited = setup(["a"]);
    await user.click(screen.getByRole("button", { name: "เปลี่ยนเครื่อง" }));
    await user.click(await screen.findByRole("button", { name: "mock-scan" }));
    await screen.findByText("BCM-NEW");
    await user.click(screen.getByRole("button", { name: "ผิดเครื่อง" }));
    await user.click(screen.getByRole("button", { name: "ยืนยัน" }));
    await waitFor(() => expect(changeTransactionDevice).toHaveBeenCalledWith("a", { reason: "ผิดเครื่อง", event: "dispatch", equipment_id: "eq-new" }));
    await waitFor(() => expect(onEdited).toHaveBeenCalledWith("เปลี่ยนเครื่องแล้ว"));
  });

  it("asks which device first when several were saved", async () => {
    const user = userEvent.setup();
    setup(["a", "b"], ["BCM-A", "BCM-B"]);
    await user.click(screen.getByRole("button", { name: "เปลี่ยนเครื่อง" }));
    expect(getTransaction).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "BCM-B" }));
    await waitFor(() => expect(getTransaction).toHaveBeenCalledWith("b"));
  });
});

describe("UndoEditActions kind", () => {
  it("hides แก้ Ward for a receipt but keeps เปลี่ยนเครื่อง", () => {
    setup(["a"], undefined, "receipt");
    expect(screen.queryByRole("button", { name: "แก้ Ward" })).toBeNull();
    expect(screen.getByRole("button", { name: "เปลี่ยนเครื่อง" })).toBeInTheDocument();
  });
});
