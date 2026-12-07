import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StandbySummaryPage } from "@/pages/StandbySummaryPage";
import type { StandbyCutoff, StandbyField, StandbySummary } from "@/services/standbySummary";

const fetchStandbySummary = vi.fn();
const fetchStandbyText = vi.fn();
const saveStandbyOverride = vi.fn();
const saveStandbyBaseline = vi.fn();
const fetchStandbyLineWards = vi.fn();
const saveStandbyLineWards = vi.fn();
const downloadDailySummary = vi.fn();
let mockRole = "equipment_pool_staff";
let lineByCutoff: Record<StandbyCutoff, string[]> = { night: [], day: [] };

vi.mock("@/hooks/useAuth", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/useAuth")>("@/hooks/useAuth");
  return {
    ...actual,
    useAuth: () => ({ user: { id: "u", role: mockRole }, isAuthenticated: true, isLoading: false }),
  };
});
vi.mock("@/services/standbySummary", () => ({
  fetchStandbySummary: (...a: unknown[]) => fetchStandbySummary(...a),
  fetchStandbyText: (...a: unknown[]) => fetchStandbyText(...a),
  saveStandbyOverride: (...a: unknown[]) => saveStandbyOverride(...a),
  saveStandbyBaseline: (...a: unknown[]) => saveStandbyBaseline(...a),
  fetchStandbyLineWards: (...a: unknown[]) => fetchStandbyLineWards(...a),
  saveStandbyLineWards: (...a: unknown[]) => saveStandbyLineWards(...a),
}));
vi.mock("@/services/dailyReport", () => ({
  DEFAULT_GRACE_MINUTES: 60,
  downloadDailySummary: (...a: unknown[]) => downloadDailySummary(...a),
}));

const field = (key: string, label: string, system: number | null, override: number | null = null): StandbyField => ({
  key,
  label,
  system_value: system,
  override_value: override,
  effective_value: override ?? system,
});

let nsmartState: { used: boolean; reported_at: string | null; stale_reported_at: string | null; source_text: string } = {
  used: true,
  reported_at: "2026-07-28T13:10:00Z",
  stale_reported_at: null,
  source_text: "",
};

function summary(cutoff: StandbyCutoff, over: Partial<Record<string, number | null>> = {}): StandbySummary {
  const w5a = cutoff === "night" ? 2 : 1;
  return {
    date: "2026-07-28",
    cutoff,
    cutoff_at: "2026-07-28T01:00:00Z",
    business_day_start: "2026-07-27T13:00:00Z",
    infusion: {
      categories: ["Infusion Pump"],
      wards: [field("ward:W5A", "W5A", w5a, over["ward:W5A"] ?? null), field("ward:W5B", "W5B", 0)],
      bme_devices: field("bme_devices", "BME", 3),
      chargers: field("chargers", "สายชาร์จ", 8),
      clamps: field("clamps", "Clamp", 4),
      ready: field("ready", "พร้อมใช้งาน", 3),
      baseline: { chargers: 10, clamps: 8, set_at: "2026-07-27T01:00:00Z" },
    },
    pneumatic: {
      categories: ["Pneumatic Pump"],
      in_use: field("pneumatic_in_use", "เครื่องที่ใช้งานอยู่", 1),
      returned: field("pneumatic_returned", "รับคืนเครื่องวันนี้", 1),
    },
    loans: [{ type: "Bed Alarms", value: 33, from_nsmart: true }],
    nsmart: nsmartState,
    approximations: ["ค่าประมาณ"],
  };
}

function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <StandbySummaryPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  nsmartState = { used: true, reported_at: "2026-07-28T13:10:00Z", stale_reported_at: null, source_text: "" };
  mockRole = "equipment_pool_staff";
  lineByCutoff = { night: [], day: [] };
  fetchStandbyLineWards.mockImplementation(async (c: StandbyCutoff) => lineByCutoff[c]);
  saveStandbyLineWards.mockImplementation(async (c: StandbyCutoff, ids: string[]) => {
    lineByCutoff[c] = ids;
    return ids;
  });
  fetchStandbySummary.mockImplementation(async (_d: string, c: StandbyCutoff) => summary(c));
  fetchStandbyText.mockImplementation(async (_d: string, c: StandbyCutoff) =>
    ["Infusion pump standby", "28/07/2026", ...["W5A = 2 เครื่อง", "W5B = -"].filter((l) => !lineByCutoff[c].includes(`ward:${l.slice(0, 3)}`))].join("\n"),
  );
});
afterEach(() => vi.clearAllMocks());

// The page renders both the md+ table and the <md list (CSS toggles them), so
// ward inputs exist twice in jsdom; desktop-oriented tests scope to the table.
const tableInput = (name: string) => within(screen.getByTestId("standby-table")).getByRole("spinbutton", { name });
const findTableInput = async (name: string) => {
  await screen.findByTestId("standby-table");
  return tableInput(name);
};

describe("StandbySummaryPage", () => {
  it("defaults to the Night (08:00) summary and the toggle switches the cut-off", async () => {
    const user = userEvent.setup();
    setup();
    expect(await findTableInput("Stand By W5A")).toHaveValue(2);
    expect(fetchStandbySummary).toHaveBeenLastCalledWith(expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), "night");
    expect(screen.getByRole("button", { name: "สรุปกะ Night (08:00)" })).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getByRole("button", { name: "สรุปกะ Day (20:00)" }));
    await waitFor(() => expect(tableInput("Stand By W5A")).toHaveValue(1));
    expect(fetchStandbySummary).toHaveBeenLastCalledWith(expect.any(String), "day");
    expect(fetchStandbyText).toHaveBeenLastCalledWith(expect.any(String), "day");
    expect(screen.getByRole("button", { name: "สรุปกะ Day (20:00)" })).toHaveAttribute("aria-pressed", "true");
  });

  it("shows only the แผนก and จำนวน columns, grouped by divider rows", async () => {
    setup();
    expect(await screen.findByText("แผนก")).toBeInTheDocument();
    expect(screen.getByText("จำนวน (เครื่อง)")).toBeInTheDocument();
    expect(screen.queryByText("รูปแบบการจ่ายเครื่อง")).toBeNull();
    expect(screen.queryByText("ประเภทการรักษา")).toBeNull();
  });

  it("shows all editable fields", async () => {
    setup();
    expect(await findTableInput("Stand By W5B")).toBeEnabled();
    for (const name of ["เครื่องใหม่ (เครื่อง)", "สายชาร์จ", "Clamp", "พร้อมใช้งาน (เครื่อง)", "เครื่องที่ใช้งานอยู่", "รับคืนเครื่องวันนี้"]) {
      expect(await screen.findByRole("spinbutton", { name })).toBeEnabled();
    }
  });

  it("tells staff that edits are saved per user and shift and persist across dates (D43)", async () => {
    setup();
    expect(await screen.findByTestId("standby-edits-note")).toHaveTextContent("เฉพาะบัญชีของคุณ");
    expect(screen.getByTestId("standby-edits-note")).toHaveTextContent("ข้ามวัน");
  });

  it("saves an edit as an override, shows the system value hint, and resets it", async () => {
    const user = userEvent.setup();
    saveStandbyOverride.mockResolvedValueOnce(summary("night", { "ward:W5A": 5 }));
    setup();
    const input = await findTableInput("Stand By W5A");
    expect(screen.queryByTestId("hint-ward:W5A")).toBeNull();

    await user.clear(input);
    await user.type(input, "5");
    await user.tab();
    await waitFor(() =>
      expect(saveStandbyOverride).toHaveBeenCalledWith(expect.any(String), "night", "ward:W5A", 5),
    );
    const hint = await screen.findByTestId("hint-ward:W5A");
    expect(hint).toHaveTextContent("ระบบ: 2");
    expect(tableInput("Stand By W5A")).toHaveValue(5);
    // Owner 2026-12-06: the hint + reset sit in their own column AFTER the LINE checkbox column, so the
    // count inputs stay in one aligned column (the input's cell holds nothing but the input).
    const row = hint.closest("tr") as HTMLElement;
    const cells = Array.from(row.querySelectorAll("th, td"));
    const inputCell = tableInput("Stand By W5A").closest("td");
    const lineCell = within(row).getByRole("checkbox", { name: /ในข้อความ LINE/ }).closest("td");
    const hintCell = hint.closest("td");
    expect(cells.indexOf(inputCell as Element)).toBeLessThan(cells.indexOf(lineCell as Element));
    expect(cells.indexOf(lineCell as Element)).toBeLessThan(cells.indexOf(hintCell as Element));
    expect(inputCell).not.toContainElement(hint);
    expect(within(inputCell as HTMLElement).queryByRole("button")).toBeNull();

    saveStandbyOverride.mockResolvedValueOnce(summary("night"));
    await user.click(within(screen.getByTestId("standby-table")).getByRole("button", { name: "คืนค่าระบบ Stand By W5A" }));
    await waitFor(() =>
      expect(saveStandbyOverride).toHaveBeenLastCalledWith(expect.any(String), "night", "ward:W5A", null),
    );
    await waitFor(() => expect(screen.queryByTestId("hint-ward:W5A")).toBeNull());
    expect(tableInput("Stand By W5A")).toHaveValue(2);
  });

  it("does not save an unchanged or invalid value", async () => {
    const user = userEvent.setup();
    setup();
    const input = await findTableInput("Stand By W5A");
    await user.click(input);
    await user.tab();
    await user.clear(input);
    await user.type(input, "-3");
    await user.tab();
    expect(saveStandbyOverride).not.toHaveBeenCalled();
    expect(input).toHaveValue(2);
  });

  it("previews the LINE text and copies it to the clipboard", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    setup();
    await waitFor(() => expect(screen.getByTestId("standby-text")).toHaveTextContent("W5A = 2 เครื่อง"));
    await user.click(screen.getByRole("button", { name: "คัดลอกข้อความ" }));
    expect(writeText).toHaveBeenCalledWith("Infusion pump standby\n28/07/2026\nW5A = 2 เครื่อง\nW5B = -");
    expect(await screen.findByText("คัดลอกแล้ว")).toBeInTheDocument();
  });

  it("reports a clipboard failure", async () => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
      configurable: true,
    });
    setup();
    await waitFor(() => expect(screen.getByTestId("standby-text")).toHaveTextContent("W5A"));
    await user.click(screen.getByRole("button", { name: "คัดลอกข้อความ" }));
    expect(await screen.findByText(/คัดลอกไม่สำเร็จ/)).toBeInTheDocument();
  });

  it("saves the charger/clamp baseline from the dialog", async () => {
    const user = userEvent.setup();
    saveStandbyBaseline.mockResolvedValue({ chargers: 12, clamps: 9, set_at: "2026-07-28T00:00:00Z" });
    setup();
    await user.click(await screen.findByRole("button", { name: "ตั้งค่าเริ่มต้น สายชาร์จ/Clamp" }));
    const dialog = screen.getByRole("dialog");
    const chargers = within(dialog).getByLabelText("สายชาร์จที่คลัง");
    const clamps = within(dialog).getByLabelText("Clamp ที่คลัง");
    expect(chargers).toHaveValue(10);
    await user.clear(chargers);
    await user.type(chargers, "12");
    await user.clear(clamps);
    await user.type(clamps, "9");
    await user.click(within(dialog).getByRole("button", { name: "บันทึกค่าเริ่มต้น" }));
    await waitFor(() => expect(saveStandbyBaseline).toHaveBeenCalledWith(12, 9));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("downloads the PR30 daily Excel for the chosen date", async () => {
    const user = userEvent.setup();
    downloadDailySummary.mockResolvedValue(undefined);
    setup();
    await findTableInput("Stand By W5A");
    await user.click(screen.getByRole("button", { name: "ดาวน์โหลด Excel" }));
    expect(downloadDailySummary).toHaveBeenCalledWith(expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), 60, "night");
    await user.click(screen.getByRole("button", { name: "สรุปกะ Day (20:00)" }));
    await user.click(screen.getByRole("button", { name: "ดาวน์โหลด Excel" }));
    expect(downloadDailySummary).toHaveBeenLastCalledWith(expect.any(String), 60, "day");
  });

  it("hint says edits reach both the LINE text and the Excel", async () => {
    setup();
    await findTableInput("Stand By W5A");
    expect(screen.getByText(/มีผลทั้งข้อความ LINE และ Excel/)).toBeInTheDocument();
    expect(screen.getByText(/ค่าระบบ/, { selector: "p" })).toBeInTheDocument();
  });

  it("shows the N Smart snapshot time, or says own counts are used when stale", async () => {
    setup();
    await findTableInput("Stand By W5A");
    expect(screen.getByTestId("nsmart-source")).toHaveTextContent("ตัวเลขจาก N Smart เวลา 20:10");
    expect(screen.getByTestId("nsmart-source")).toHaveTextContent("Bed Alarms 33");
  });

  it("falls back to the own-count hint when there is no fresh N Smart snapshot", async () => {
    nsmartState = { used: false, reported_at: null, stale_reported_at: null, source_text: "" };
    setup();
    await findTableInput("Stand By W5A");
    expect(screen.getByTestId("nsmart-source")).toHaveTextContent("ตัวเลขจากระบบเอง");
  });

  it("is not available to a read-only user and makes no request", () => {
    mockRole = "read_only";
    setup();
    expect(screen.getByText(/สำหรับเจ้าหน้าที่ศูนย์เครื่องมือ/)).toBeInTheDocument();
    expect(fetchStandbySummary).not.toHaveBeenCalled();
  });

  describe("mobile layout (CSS-only responsive)", () => {
    it("renders the md+ table and the <md grouped list with the right responsive classes", async () => {
      setup();
      const table = await screen.findByTestId("standby-table");
      expect(table.parentElement).toHaveClass("hidden", "md:block");
      expect(table).not.toHaveClass("w-full");
      const list = screen.getByTestId("standby-mobile-list");
      expect(list).toHaveClass("md:hidden");
      expect(within(list).queryByRole("table")).toBeNull();
    });

    it("shows one group header per mode/treatment with ward rows and 44px numeric inputs", async () => {
      setup();
      const list = await screen.findByTestId("standby-mobile-list");
      const groups = within(list).getAllByRole("group");
      expect(groups.length).toBeGreaterThan(0);
      for (const g of groups) expect(within(g).getAllByRole("heading", { level: 3 })).toHaveLength(1);
      const input = within(list).getByRole("spinbutton", { name: "Stand By W5A" });
      expect(input).toHaveAttribute("inputmode", "numeric");
      expect(input).toHaveClass("h-11", "w-[72px]");
      expect(within(list).getByText("W5B")).toBeInTheDocument();
    });

    it("marks an overridden ward as edited (แก้แล้ว) in the mobile list", async () => {
      fetchStandbySummary.mockImplementation((_d: string, c: StandbyCutoff) => Promise.resolve(summary(c, { "ward:W5A": 5 })));
      setup();
      const list = await screen.findByTestId("standby-mobile-list");
      expect(await within(list).findByTestId("m-edited-ward:W5A")).toHaveTextContent("แก้แล้ว");
      expect(within(list).getByTestId("m-hint-ward:W5A")).toHaveTextContent("ระบบ: 2");
    });
  });

  describe("desktop two-column layout", () => {
    it("puts settings on the left and a sticky, scrollable LINE panel on the right", async () => {
      setup();
      const layout = await screen.findByTestId("standby-layout");
      expect(layout).toHaveClass("flex-col", "lg:grid");
      const settings = screen.getByTestId("standby-settings");
      const panel = screen.getByTestId("standby-line-panel");
      expect(settings.parentElement).toBe(layout);
      expect(panel.parentElement).toBe(layout);
      expect(settings.contains(panel)).toBe(false);
      expect(settings.contains(await screen.findByTestId("standby-table"))).toBe(true);
      expect(settings.contains(await screen.findByRole("spinbutton", { name: "สายชาร์จ" }))).toBe(true);
      expect(panel).toContainElement(screen.getByTestId("standby-text"));
      expect(panel).toHaveClass("lg:sticky", "lg:top-0", "lg:overflow-y-auto");
      expect(panel.className).toMatch(/lg:max-h-/);
      expect(panel).not.toHaveClass("sticky");
      expect(layout.lastElementChild).toBe(panel);
    });

    it("renders each group label once as a divider row and keeps a compact right-aligned input", async () => {
      fetchStandbySummary.mockImplementation(async (_d: string, c: StandbyCutoff) => {
        const s = summary(c);
        s.infusion.wards = s.infusion.wards.map((w) => ({ ...w, mode: "Standby support", treatment: "IPD ตึก A" }));
        return s;
      });
      setup();
      const table = await screen.findByTestId("standby-table");
      expect(within(table).getAllByText("Standby support · IPD ตึก A")).toHaveLength(1);
      expect(within(table).getAllByTestId("standby-group-row")).toHaveLength(1);
      expect(within(table).getAllByRole("columnheader", { name: /แผนก|จำนวน/ })).toHaveLength(2);
      expect(within(table).getByRole("spinbutton", { name: "Stand By W5A" })).toHaveClass("w-16", "text-right");
    });

    it("still updates the LINE text after editing a number", async () => {
      const user = userEvent.setup();
      saveStandbyOverride.mockResolvedValueOnce(summary("night", { "ward:W5A": 5 }));
      fetchStandbyText
        .mockResolvedValueOnce("W5A = 2 เครื่อง")
        .mockResolvedValue("W5A = 5 เครื่อง");
      setup();
      const input = await findTableInput("Stand By W5A");
      await waitFor(() => expect(screen.getByTestId("standby-text")).toHaveTextContent("W5A = 2"));
      await user.clear(input);
      await user.type(input, "5{Enter}");
      await waitFor(() => expect(screen.getByTestId("standby-text")).toHaveTextContent("W5A = 5"));
    });
  });

  describe("LINE ward selection", () => {
    const lineBox = async (ward: string) => screen.findByRole("checkbox", { name: `แสดง ${ward} ในข้อความ LINE` });

    it("unchecking a ward (admin) removes it from the LINE text and persists the setting", async () => {
      mockRole = "administrator";
      const user = userEvent.setup();
      setup();
      const box = await lineBox("W5A");
      expect(box).toBeChecked();
      await waitFor(() => expect(screen.getByTestId("standby-text")).toHaveTextContent("W5A = 2 เครื่อง"));
      await user.click(box);
      await waitFor(() => expect(saveStandbyLineWards).toHaveBeenCalledWith("night", ["ward:W5A"]));
      await waitFor(() => expect(screen.getByTestId("standby-text")).not.toHaveTextContent("W5A"));
      expect(screen.getByTestId("standby-text")).toHaveTextContent("W5B = -");
      expect(await lineBox("W5A")).not.toBeChecked();
      await user.click(await lineBox("W5A"));
      await waitFor(() => expect(saveStandbyLineWards).toHaveBeenLastCalledWith("night", []));
      await waitFor(() => expect(screen.getByTestId("standby-text")).toHaveTextContent("W5A = 2 เครื่อง"));
    });

    it("loads the stored exclusions from the server", async () => {
      lineByCutoff.night = ["ward:W5B"];
      setup();
      expect(await lineBox("W5B")).not.toBeChecked();
      expect(await lineBox("W5A")).toBeChecked();
    });

    it("enables the checkboxes and select all / clear for pool staff", async () => {
      setup();
      expect(await lineBox("W5A")).toBeEnabled();
      expect(screen.getByRole("button", { name: "เลือกทั้งหมด" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "ล้าง" })).toBeEnabled();
    });

    it("shows no LINE controls and makes no request for read-only", () => {
      mockRole = "read_only";
      setup();
      expect(screen.queryByRole("checkbox", { name: /ในข้อความ LINE/ })).toBeNull();
      expect(screen.queryByRole("button", { name: "เลือกทั้งหมด" })).toBeNull();
      expect(fetchStandbyLineWards).not.toHaveBeenCalled();
      expect(saveStandbyLineWards).not.toHaveBeenCalled();
    });

    it("select all / clear sets every ward on or off", async () => {
      mockRole = "administrator";
      const user = userEvent.setup();
      lineByCutoff.night = ["ward:W5A"];
      setup();
      await lineBox("W5A");
      await user.click(screen.getByRole("button", { name: "ล้าง" }));
      await waitFor(() => expect(saveStandbyLineWards).toHaveBeenLastCalledWith("night", ["ward:W5A", "ward:W5B"]));
      await waitFor(() => expect(screen.getByTestId("standby-text")).not.toHaveTextContent("W5B"));
      await user.click(screen.getByRole("button", { name: "เลือกทั้งหมด" }));
      await waitFor(() => expect(saveStandbyLineWards).toHaveBeenLastCalledWith("night", []));
      await waitFor(() => expect(screen.getByTestId("standby-text")).toHaveTextContent("W5B = -"));
      expect(await lineBox("W5A")).toBeChecked();
    });

    it("keeps a separate selection for Night and Day (D40)", async () => {
      mockRole = "administrator";
      const user = userEvent.setup();
      lineByCutoff = { night: ["ward:W5A"], day: ["ward:W5B"] };
      setup();
      expect(await screen.findByTestId("standby-line-shift")).toHaveTextContent("LINE (Night)");
      expect(await lineBox("W5A")).not.toBeChecked();
      expect(await lineBox("W5B")).toBeChecked();
      await user.click(screen.getByRole("button", { name: /สรุปกะ Day/ }));
      await waitFor(() => expect(screen.getByTestId("standby-line-shift")).toHaveTextContent("LINE (Day)"));
      await waitFor(() => expect(fetchStandbyLineWards).toHaveBeenCalledWith("day"));
      await waitFor(async () => expect(await lineBox("W5B")).not.toBeChecked());
      expect(await lineBox("W5A")).toBeChecked();
      // Day's own select-all / clear writes the Day selection only; Night stays as it was.
      await user.click(screen.getByRole("button", { name: "ล้าง" }));
      await waitFor(() => expect(saveStandbyLineWards).toHaveBeenLastCalledWith("day", ["ward:W5A", "ward:W5B"]));
      expect(lineByCutoff.night).toEqual(["ward:W5A"]);
      await user.click(screen.getByRole("button", { name: /สรุปกะ Night/ }));
      await waitFor(() => expect(screen.getByTestId("standby-line-shift")).toHaveTextContent("LINE (Night)"));
      await waitFor(async () => expect(await lineBox("W5B")).toBeChecked());
      expect(await lineBox("W5A")).not.toBeChecked();
    });
  });
});
