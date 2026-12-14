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

  it("never searches on empty input (Enter, button, empty scan)", async () => {
    const onBcm = vi.fn();
    const user = userEvent.setup();
    render(<ScanBar onBcm={onBcm} onQr={vi.fn()} />);
    await user.type(screen.getByLabelText("รหัส BCM"), "   {Enter}");
    expect(onBcm).not.toHaveBeenCalled();
    expect(screen.queryByTestId("scan-status")).toBeNull();
  });

  it("names the code being searched, so the status is never shown without something to search", async () => {
    const onBcm = vi.fn(() => new Promise<string | undefined>(() => {}));
    const user = userEvent.setup();
    render(<ScanBar onBcm={onBcm} onQr={vi.fn()} />);
    await user.type(screen.getByLabelText("รหัส BCM"), "BCM-9{Enter}");
    expect(screen.getByTestId("scan-status")).toHaveTextContent("กำลังค้นหา BCM-9...");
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

  it("uses a rich outcome for the status line and returns the legacy reason", async () => {
    const onBcm = vi
      .fn()
      .mockResolvedValueOnce({ code: "BCM-1", detail: "ไม่พร้อมใช้งาน" })
      .mockResolvedValueOnce({ code: "BCM-2", problem: "สแกนซ้ำ", message: "long reason" })
      .mockResolvedValueOnce({ code: "", problem: "ไม่พบ" });
    const user = userEvent.setup();
    render(<ScanBar onBcm={onBcm} onQr={vi.fn()} />);
    await user.type(screen.getByLabelText("รหัส BCM"), "a{Enter}");
    await waitFor(() => expect(screen.getByTestId("scan-status")).toHaveTextContent("✓พบเครื่อง BCM-1 · ไม่พร้อมใช้งาน"));
    await user.type(screen.getByLabelText("รหัส BCM"), "b{Enter}");
    await waitFor(() => expect(screen.getByTestId("scan-status")).toHaveTextContent("✗BCM-2 สแกนซ้ำ"));
    expect(screen.getByTestId("scan-status")).toHaveAttribute("data-status", "problem");
    // No code known: generic label.
    await user.type(screen.getByLabelText("รหัส BCM"), "c{Enter}");
    await waitFor(() => expect(screen.getByTestId("scan-status")).toHaveTextContent("ไม่พบ / มีปัญหา"));
  });

  it("renders the found detail red unless the device is available", async () => {
    const onBcm = vi
      .fn()
      .mockResolvedValueOnce({ code: "A", detail: "พร้อมใช้งาน", detailBad: false })
      .mockResolvedValueOnce({ code: "B", detail: "ไม่พร้อมใช้งาน", detailBad: true });
    const user = userEvent.setup();
    render(<ScanBar onBcm={onBcm} onQr={vi.fn()} />);
    await user.type(screen.getByLabelText("รหัส BCM"), "a{Enter}");
    await waitFor(() => expect(screen.getByTestId("scan-status-detail")).toHaveTextContent("พร้อมใช้งาน"));
    expect(screen.getByTestId("scan-status-detail").className).not.toMatch(/red/);
    expect(screen.getByTestId("scan-status").className).toMatch(/green/);
    await user.type(screen.getByLabelText("รหัส BCM"), "b{Enter}");
    await waitFor(() => expect(screen.getByTestId("scan-status-detail")).toHaveTextContent("ไม่พร้อมใช้งาน"));
    expect(screen.getByTestId("scan-status-detail").className).toMatch(/red/);
    expect(screen.getByTestId("scan-status")).toHaveTextContent("✓พบเครื่อง B · ไม่พร้อมใช้งาน");
  });

  it("reports the camera opening and closing", async () => {
    const onScanningChange = vi.fn();
    const user = userEvent.setup();
    render(<ScanBar onBcm={vi.fn()} onQr={vi.fn()} onScanningChange={onScanningChange} />);
    await user.click(screen.getByRole("button", { name: "สแกน QR" }));
    expect(onScanningChange).toHaveBeenLastCalledWith(true);
    await user.click(screen.getByRole("button", { name: "ปิดกล้อง" }));
    expect(onScanningChange).toHaveBeenLastCalledWith(false);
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
