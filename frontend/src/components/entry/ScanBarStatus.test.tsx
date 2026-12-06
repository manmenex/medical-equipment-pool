import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/QRScanner", () => ({ QRScanner: () => null }));
vi.mock("@/lib/imageCodeDecoder", () => ({ decodeImageFile: async () => [] }));

import { ScanBar, ScanStatusIndicator, isScanProblem } from "@/components/entry/ScanBar";

describe("ScanBar status light", () => {
  it("classifies handler results", () => {
    expect(isScanProblem("⛔ ไม่พบ")).toBe(true);
    expect(isScanProblem(false)).toBe(true);
    expect(isScanProblem(undefined)).toBe(false);
  });

  it("shows nothing until a lookup starts", () => {
    render(<ScanBar onBcm={vi.fn()} onQr={vi.fn()} />);
    expect(screen.queryByTestId("scan-status")).toBeNull();
  });

  it("is orange 'searching' while pending, then green 'found' with a text label", async () => {
    let finish: (v?: string) => void = () => {};
    const onBcm = vi.fn(() => new Promise<string | undefined>((r) => (finish = r)));
    const user = userEvent.setup();
    render(<ScanBar onBcm={onBcm} onQr={vi.fn()} />);
    await user.type(screen.getByLabelText("รหัส BCM"), "BCM-1{Enter}");
    const s = screen.getByTestId("scan-status");
    expect(s).toHaveAttribute("data-status", "searching");
    expect(s).toHaveTextContent("กำลังค้นหา");
    expect(s.className).toMatch(/orange/);
    await act(async () => finish(undefined));
    await waitFor(() => expect(screen.getByTestId("scan-status")).toHaveAttribute("data-status", "found"));
    expect(screen.getByTestId("scan-status")).toHaveTextContent("พบเครื่อง");
    expect(screen.getByTestId("scan-status").className).toMatch(/green/);
  });

  it("is red 'problem' with a text label when the handler returns a reason or throws", async () => {
    const onBcm = vi.fn().mockResolvedValueOnce("⛔ ไม่พบเครื่อง X").mockRejectedValueOnce(new Error("boom"));
    const user = userEvent.setup();
    render(<ScanBar onBcm={onBcm} onQr={vi.fn()} />);
    await user.type(screen.getByLabelText("รหัส BCM"), "X{Enter}");
    await waitFor(() => expect(screen.getByTestId("scan-status")).toHaveAttribute("data-status", "problem"));
    expect(screen.getByTestId("scan-status")).toHaveTextContent("ไม่พบ");
    expect(screen.getByTestId("scan-status").className).toMatch(/red/);
    await user.type(screen.getByLabelText("รหัส BCM"), "Y{Enter}");
    await waitFor(() => expect(screen.getByTestId("scan-status")).toHaveAttribute("data-status", "problem"));
  });

  it("can be turned off", async () => {
    const user = userEvent.setup();
    render(<ScanBar onBcm={vi.fn()} onQr={vi.fn()} showStatus={false} />);
    await user.type(screen.getByLabelText("รหัส BCM"), "A{Enter}");
    expect(screen.queryByTestId("scan-status")).toBeNull();
  });

  it("indicator renders nothing when idle", () => {
    const { container } = render(<ScanStatusIndicator status="idle" />);
    expect(container).toBeEmptyDOMElement();
  });
});
