import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/QRScanner", () => ({ QRScanner: () => null }));
vi.mock("@/lib/imageCodeDecoder", () => ({ decodeImageFile: async () => [] }));
const searchBcmSuggestions = vi.fn();
const searchCachedBcm = vi.fn();
vi.mock("@/services/equipment", () => ({ searchBcmSuggestions: (...a: unknown[]) => searchBcmSuggestions(...a) }));
vi.mock("@/offline/localOps", () => ({ searchCachedBcm: (...a: unknown[]) => searchCachedBcm(...a) }));

import { ScanBar } from "@/components/entry/ScanBar";

describe("ScanBar typed partial code (Owner 2026-12-15, demo/loan serials)", () => {
  beforeEach(() => {
    searchBcmSuggestions.mockReset();
    searchCachedBcm.mockReset();
  });
  it("lists matching devices when the typed text is not an exact code, and adds the one tapped", async () => {
    searchBcmSuggestions.mockResolvedValue([
      { id: "a", bcm_code: "SN-AB12345" },
      { id: "b", bcm_code: "SN-ZZ12345" },
    ]);
    const onBcm = vi.fn(async (t: string) => (t === "12345" ? "⛔ ไม่พบเครื่อง 12345 ไม่ถูกเพิ่ม" : undefined));
    const user = userEvent.setup();
    render(<ScanBar onBcm={onBcm} onQr={vi.fn()} />);
    await user.type(screen.getByLabelText("รหัส BCM"), "12345{Enter}");
    const pick = await screen.findByRole("button", { name: "SN-ZZ12345" });
    expect(screen.getByRole("button", { name: "SN-AB12345" })).toBeInTheDocument();
    // never auto-picked: only the typed text was looked up so far
    expect(onBcm).toHaveBeenCalledTimes(1);
    await user.click(pick);
    expect(onBcm).toHaveBeenLastCalledWith("SN-ZZ12345");
    await waitFor(() => expect(screen.queryByRole("button", { name: "SN-AB12345" })).toBeNull());
  });

  it("shows no list when the typed code was found", async () => {
    const onBcm = vi.fn(async () => undefined);
    const user = userEvent.setup();
    render(<ScanBar onBcm={onBcm} onQr={vi.fn()} />);
    await user.type(screen.getByLabelText("รหัส BCM"), "BCM03206{Enter}");
    await waitFor(() => expect(onBcm).toHaveBeenCalled());
    expect(searchBcmSuggestions).not.toHaveBeenCalled();
  });

  it("shows no list for a duplicate scan", async () => {
    const user = userEvent.setup();
    render(<ScanBar onBcm={vi.fn(async () => "⛔ สแกนซ้ำ")} onQr={vi.fn()} />);
    await user.type(screen.getByLabelText("รหัส BCM"), "BCM1{Enter}");
    await waitFor(() => expect(screen.getByTestId("scan-status")).toBeInTheDocument());
    expect(searchBcmSuggestions).not.toHaveBeenCalled();
  });

  it("uses the on-device list when offline", async () => {
    searchCachedBcm.mockResolvedValue([{ id: "c", bcm_code: "BKN-777" }]);
    const user = userEvent.setup();
    render(<ScanBar onBcm={vi.fn(async () => "⛔ ไม่พบ")} onQr={vi.fn()} offline />);
    await user.type(screen.getByLabelText("รหัส BCM"), "777{Enter}");
    expect(await screen.findByRole("button", { name: "BKN-777" })).toBeInTheDocument();
  });
});
