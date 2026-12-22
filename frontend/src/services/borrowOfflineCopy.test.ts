import { beforeEach, expect, it, vi } from "vitest";

import { noteSavedMovements } from "@/offline/snapshot";
import { api } from "@/services/api";
import { addDeviceToJob, dispatchBatch, receiptBatch, undoTransaction } from "@/services/borrow";

vi.mock("@/services/api", () => ({ api: { post: vi.fn(), get: vi.fn() } }));
vi.mock("@/offline/snapshot", () => ({ noteSavedMovements: vi.fn(async () => undefined) }));

const answer = (data: unknown) => vi.mocked(api.post).mockResolvedValue({ data });
const noted = () => vi.mocked(noteSavedMovements).mock.calls.flatMap((c) => c[0]);

beforeEach(() => {
  vi.clearAllMocks();
});

it("a dispatch batch notes only the devices the server accepted", async () => {
  answer({ results: [{ index: 0, ok: false }, { index: 1, ok: true, transaction_id: "t2" }] });
  await dispatchBatch({ ward_id: "w1", items: [{ equipment_id: "e1", checks: null }, { equipment_id: "e2", checks: null }] });
  expect(noted()).toMatchObject([{ type: "dispatch", transaction_id: "t2", equipment_id: "e2", ward_id: "w1" }]);
});

it("a receipt batch notes the accepted transactions with their outcome", async () => {
  answer({ results: [{ index: 0, ok: true }, { index: 1, ok: false }] });
  await receiptBatch({
    items: [
      { transaction_id: "t1", receipt_outcome: "defective", checks: null },
      { transaction_id: "t2", receipt_outcome: "usable", checks: null },
    ],
  });
  expect(noted()).toEqual([{ type: "receipt", transaction_id: "t1", outcome: "defective" }]);
});

it("a device added to a job, and an undone receipt or dispatch, are noted too", async () => {
  const tx = { id: "t3", ward_id: "w1", borrowed_at: "b", equipment: { id: "e3", status: "issued_to_ward" }, status: "open" };
  answer(tx);
  await addDeviceToJob("ref", "e3");
  answer({ transaction: tx, new_transaction: null });
  await undoTransaction("t3"); // receipt undone: out again
  answer({ transaction: { ...tx, status: "voided", equipment: { id: "e3", status: "available_at_pool" } }, new_transaction: null });
  await undoTransaction("t3"); // dispatch undone
  expect(noted()).toMatchObject([
    { type: "dispatch", transaction_id: "t3" },
    { type: "dispatch", transaction_id: "t3" },
    { type: "state", equipment_id: "e3", status: "available_at_pool", closed_transaction_id: "t3" },
  ]);
});
