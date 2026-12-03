import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DeviceFontSettings } from "@/components/DeviceFontSettings";
import { STORAGE_KEY, STYLE_ID, allowedWeights, buildCss, loadDeviceFont } from "@/lib/deviceFont";

const saveFont = vi.hoisted(() => vi.fn());
vi.mock("@/services/preferences", () => ({ saveFontPreference: saveFont }));
const style = () => document.getElementById(STYLE_ID)?.textContent ?? "";
const pick = (label: string, v: string) => fireEvent.change(screen.getByLabelText(label), { target: { value: v } });

beforeEach(() => {
  saveFont.mockReset();
  saveFont.mockResolvedValue(undefined);
  localStorage.clear();
  window.localStorage.setItem("settings.openSections", JSON.stringify(["device-font"])); // sections start collapsed
  document.getElementById(STYLE_ID)?.remove();
});

describe("DeviceFontSettings", () => {
  it("previews, then persists on save", async () => {
    const { unmount } = render(<DeviceFontSettings />);
    pick("ฟอนต์ภาษาไทย", "Sarabun");
    pick("ฟอนต์ภาษาอังกฤษ", "Prompt");
    pick("น้ำหนักตัวอักษร", "500");
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull(); // preview only until saved
    fireEvent.click(screen.getByRole("button", { name: "บันทึก" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("บันทึกแล้ว"));
    expect(saveFont).toHaveBeenCalledWith({ thai: "Sarabun", latin: "Prompt", weight: 500 });
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!)).toEqual({ thai: "Sarabun", latin: "Prompt", weight: 500 });
    expect(style()).toContain('font-family:"MEP Latin", "MEP Thai"');
    expect(style()).toContain("font-weight:500");
    unmount();
    document.getElementById(STYLE_ID)?.remove();
    render(<DeviceFontSettings />);
    expect((screen.getByLabelText("ฟอนต์ภาษาไทย") as HTMLSelectElement).value).toBe("Sarabun");
    expect(style()).toContain('"MEP Thai"');
  });

  it("declares the Thai alias with the Thai unicode-range and font-display swap", () => {
    const css = buildCss({ thai: "Kanit", latin: "Prompt", weight: 400 });
    expect(css).toMatch(/font-family:"MEP Thai"[^}]*font-display:swap[^}]*unicode-range:U\+0E00-0E7F/);
    expect(css).not.toMatch(/MEP Latin[^}]*unicode-range:U\+0E00-0E7F;/);
    expect(css).toContain("@media screen");
  });

  it("limits weights per family and clamps on change", () => {
    expect(allowedWeights("Itim", null)).toEqual([400]);
    expect(allowedWeights("Srisakdi", null)).toEqual([400, 700]);
    expect(allowedWeights("Kanit", null)).toHaveLength(9);
    expect(allowedWeights("Kanit", "Thasadith")).toEqual([400, 700]);
    render(<DeviceFontSettings />);
    pick("ฟอนต์ภาษาไทย", "Kanit");
    expect(screen.getByLabelText("น้ำหนักตัวอักษร").querySelectorAll("option")).toHaveLength(9);
    pick("น้ำหนักตัวอักษร", "300");
    pick("ฟอนต์ภาษาไทย", "Itim");
    expect(screen.getByLabelText("น้ำหนักตัวอักษร").querySelectorAll("option")).toHaveLength(1);
    expect(loadDeviceFont().weight).toBe(400);
  });

  it("resets to defaults", async () => {
    render(<DeviceFontSettings />);
    pick("ฟอนต์ภาษาไทย", "Mitr");
    expect(style()).not.toBe("");
    fireEvent.click(screen.getByRole("button", { name: "รีเซ็ต" }));
    await waitFor(() => expect(saveFont).toHaveBeenCalledWith(null));
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(style()).toBe("");
    expect((screen.getByLabelText("ฟอนต์ภาษาไทย") as HTMLSelectElement).value).toBe("");
  });

  it("still saves locally when the server is unreachable", async () => {
    saveFont.mockRejectedValue(new Error("offline"));
    render(<DeviceFontSettings />);
    pick("ฟอนต์ภาษาไทย", "Mali");
    fireEvent.click(screen.getByRole("button", { name: "บันทึก" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("ในเครื่องนี้"));
    expect(loadDeviceFont().thai).toBe("Mali");
  });

  it("falls back to defaults when storage throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(loadDeviceFont()).toEqual({ thai: null, latin: null, weight: 400 });
    render(<DeviceFontSettings />);
    expect(() => pick("ฟอนต์ภาษาไทย", "Mali")).not.toThrow();
    vi.restoreAllMocks();
  });

  it("keeps the optional fonts out of the PWA precache", () => {
    const cfg = readFileSync(resolve(__dirname, "../../vite.config.ts"), "utf8");
    const m = cfg.match(/globPatterns:\s*\[([^\]]*)\]/);
    expect(m).toBeTruthy();
    expect(m![1]).not.toMatch(/woff2?|ttf|fonts/);
    expect(cfg).not.toMatch(/additionalManifestEntries|runtimeCaching/);
  });
});
