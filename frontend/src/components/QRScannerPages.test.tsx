import { readFileSync } from "node:fs";

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/cameraFrameDecoder", () => ({
  createFrameDecoder: () => ({ decode: async () => [], dispose: () => undefined }),
}));
vi.mock("@/lib/imageCodeDecoder", () => ({ decodeImageFile: async () => [] }));
vi.mock("@/services/equipment", () => ({ resolveEquipmentByQr: vi.fn() }));
vi.mock("@/components/BcmSearchInput", () => ({ BcmSearchInput: () => null }));

import { ScanBar } from "@/components/entry/ScanBar";
import { ScanPage } from "@/pages/ScanPage";

function mockCamera(torch: boolean) {
  const track = { stop: vi.fn(), getCapabilities: () => (torch ? { torch: true } : {}), applyConstraints: vi.fn() };
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: vi.fn(async () => stream) },
  });
  HTMLMediaElement.prototype.play = vi.fn(async () => undefined);
}

beforeEach(() => vi.clearAllMocks());

describe("every camera page uses the shared QRScanner", () => {
  it("ScanPage shows the aiming frame and the torch button when supported", async () => {
    mockCamera(true);
    render(
      <MemoryRouter>
        <ScanPage />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("scan-aim-frame")).toBeTruthy();
    expect(await screen.findByRole("button", { name: "เปิดไฟฉาย" })).toBeTruthy();
  });

  it("ScanBar (Borrow, Return, Cuffs, correction menu) shows the same overlay and torch", async () => {
    mockCamera(true);
    render(<ScanBar onBcm={vi.fn()} onQr={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "สแกน QR" }));
    expect(screen.getByTestId("scan-aim-frame")).toBeTruthy();
    expect(await screen.findByRole("button", { name: "เปิดไฟฉาย" })).toBeTruthy();
  });

  it("hides (does not disable) the torch button when unsupported", async () => {
    mockCamera(false);
    render(<ScanBar onBcm={vi.fn()} onQr={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "สแกน QR" }));
    expect(screen.getByTestId("scan-aim-frame")).toBeTruthy();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("button", { name: /ไฟฉาย/ })).toBeNull();
  });

  it.each([
    "src/pages/BorrowPage.tsx",
    "src/pages/ReturnPage.tsx",
    "src/components/CuffsOutstandingPanel.tsx",
    "src/components/TransactionCorrectionMenu.tsx",
  ])("%s renders the shared ScanBar", (file) => {
    expect(readFileSync(file, "utf8")).toContain("<ScanBar");
  });

  it("only the shared component touches the camera", () => {
    for (const f of ["src/pages/ScanPage.tsx", "src/components/entry/ScanBar.tsx"]) {
      expect(readFileSync(f, "utf8")).not.toContain("getUserMedia");
    }
  });
});
