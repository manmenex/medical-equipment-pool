import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ReportsPage } from "@/pages/ReportsPage";
import { useAuthStore } from "@/store/authStore";

const get = vi.hoisted(() => vi.fn());
const downloadDailySummary = vi.hoisted(() => vi.fn());
const printDailyForm = vi.hoisted(() => vi.fn());
vi.mock("@/services/api", () => ({ api: { get } }));
vi.mock("@/services/dashboard", () => ({ fetchBorrowTrend: () => Promise.resolve([]) }));
vi.mock("@/services/dailyReport", () => ({
  DEFAULT_GRACE_MINUTES: 60,
  MAX_GRACE_MINUTES: 240,
  downloadDailySummary,
  printDailyForm,
}));
vi.mock("recharts", () => ({
  BarChart: () => null,
  Bar: () => null,
  CartesianGrid: () => null,
  ResponsiveContainer: () => null,
  Tooltip: () => null,
  XAxis: () => null,
  YAxis: () => null,
}));

afterEach(() => vi.clearAllMocks());

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ReportsPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe("ReportsPage defective link", () => {
  afterEach(() => useAuthStore.setState({ user: null }));

  it("shows the เครื่องชำรุด link for pool staff only", () => {
    const { unmount } = renderPage();
    expect(screen.queryByRole("link", { name: /เครื่องชำรุด/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /ไม่ตรงกับ N Smart/ })).not.toBeInTheDocument();
    unmount();
    useAuthStore.setState({ user: { role: "equipment_pool_staff" } as never });
    renderPage();
    expect(screen.getByRole("link", { name: /เครื่องชำรุด/ })).toHaveAttribute("href", "/reports/defective");
    expect(screen.getByRole("link", { name: /ไม่ตรงกับ N Smart/ })).toHaveAttribute("href", "/reports/nsmart-mismatches");
  });
});

describe("ReportsPage layout", () => {
  it("renders every common-task card with its description", () => {
    renderPage();
    expect(screen.getByRole("heading", { name: "งานที่ใช้บ่อย" })).toBeInTheDocument();
    const cards: [string, string][] = [
      ["พิมพ์ฟอร์มประจำกะ", "ใบส่ง/ใบรับเครื่องหน้าตาเหมือนฟอร์มกระดาษเดิม"],
      ["รายงานประจำวัน (Excel)", "ตารางส่ง-รับ และ Stand By ต่อ Ward ของ 2 กะ"],
      ["เครื่องค้างนาน", "เครื่องที่อยู่ Ward นานเกินกำหนด"],
      ["ส่งออกข้อมูลดิบ", "รายการเบิก/รับทั้งหมดในช่วงเวลา สำหรับวิเคราะห์ต่อ"],
    ];
    for (const [title, desc] of cards) {
      expect(screen.getByText(title)).toBeInTheDocument();
      expect(screen.getByText(desc)).toBeInTheDocument();
    }
    expect(screen.getByRole("link", { name: /เครื่องค้างนาน/ })).toHaveAttribute("href", "/reports/outstanding");
  });

  it("keeps the other reports and the chart under ดูข้อมูลย้อนหลัง with the same links", () => {
    renderPage();
    expect(screen.getByRole("heading", { name: "ดูข้อมูลย้อนหลัง" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /รายงานการรับคืน/ })).toHaveAttribute("href", "/reports/receive");
    expect(screen.getByRole("link", { name: /รายงานการเบิก/ })).toHaveAttribute("href", "/reports/issue");
    expect(screen.getByRole("link", { name: /รายการตรวจสอบเครื่องมือ/ })).toHaveAttribute(
      "href",
      "/reports/equipment-verify-checklist"
    );
    expect(screen.getByText("ความถี่การเบิก")).toBeInTheDocument();
  });

  it("collapses ตัวเลือกขั้นสูง by default, with the 60-minute default", () => {
    renderPage();
    const details = screen.getByText("ตัวเลือกขั้นสูง").closest("details");
    expect(details).not.toBeNull();
    expect(details).not.toHaveAttribute("open");
    expect(screen.getByLabelText(/เผื่อเวลา/)).toHaveValue(60);
  });
});

describe("ReportsPage actions", () => {
  it("raw export sends the selected range as date_from/date_to for Excel and CSV", async () => {
    get.mockResolvedValue({ data: new Blob(["x"]) });
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: /ส่งออกข้อมูลดิบ/ }));
    await user.click(screen.getByRole("button", { name: "ส่งออก CSV" }));
    await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
    const [url, config] = get.mock.calls[0];
    expect(url).toBe("/reports/export");
    expect(config.params.format).toBe("csv");
    expect(config.params.date_from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(config.params.date_to).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(config.params.date_from < config.params.date_to).toBe(true);
    expect(screen.getByRole("button", { name: "ส่งออก CSV" }).parentElement?.className).toContain("flex-wrap");

    await user.click(screen.getByRole("button", { name: "ส่งออก Excel" }));
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(get.mock.calls[1][1].params.format).toBe("xlsx");
  });

  it("shift-form card defaults to day/60 and prints dispatch, receipt and summary", async () => {
    downloadDailySummary.mockResolvedValue(undefined);
    printDailyForm.mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: /พิมพ์ฟอร์มประจำกะ/ }));
    await user.click(screen.getByRole("button", { name: /^พิมพ์ใบส่ง/ }));
    expect(printDailyForm).toHaveBeenLastCalledWith(expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), "dispatch", 60, "day");
    await user.click(screen.getByRole("radio", { name: "กะกลางคืน" }));
    // The shift choice belongs to the single forms, and their buttons name it.
    const single = screen.getByRole("group", { name: /พิมพ์แยกใบ/ });
    expect(within(single).getAllByRole("radio")).toHaveLength(3);
    expect(within(single).getByRole("button", { name: "พิมพ์ใบส่ง กะกลางคืน" })).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: /สรุปจบกะ/ })).queryByRole("radio")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^พิมพ์ใบรับ/ }));
    expect(printDailyForm).toHaveBeenLastCalledWith(expect.any(String), "receipt", 60, "night");
    await user.click(screen.getByRole("radio", { name: "ทั้งสองกะ" }));
    await user.click(screen.getByRole("button", { name: /^พิมพ์ใบส่ง/ }));
    expect(printDailyForm).toHaveBeenLastCalledWith(expect.any(String), "dispatch", 60, "both");
    await user.click(screen.getByRole("button", { name: /^สรุปรวมยอด/ }));
    await waitFor(() => expect(printDailyForm).toHaveBeenLastCalledWith(expect.any(String), "both", 60, "day"));
    expect(downloadDailySummary).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: /^สรุปกะกลางคืน/ }));
    await waitFor(() => expect(printDailyForm).toHaveBeenLastCalledWith(expect.any(String), "both", 60, "night"));
    expect(downloadDailySummary).toHaveBeenCalledTimes(1);
    const summaryBtn = screen.getByRole("button", { name: /^สรุปรวมยอด/ });
    const nightBtn = screen.getByRole("button", { name: /^สรุปกะกลางคืน/ });
    const plain = screen.getByRole("button", { name: /^พิมพ์ใบส่ง/ });
    expect(summaryBtn.className).toContain("bg-status-borrowed");
    expect(nightBtn.className).toContain("bg-slate-700");
    expect(plain.className).not.toContain("bg-status");
    expect(summaryBtn.className).not.toContain("w-full");
  });

  it("daily Excel card downloads with the chosen grace, allows 0, blocks invalid grace", async () => {
    downloadDailySummary.mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: /รายงานประจำวัน \(Excel\)/ }));
    await user.click(screen.getByRole("button", { name: "ดาวน์โหลด" }));
    expect(downloadDailySummary).toHaveBeenLastCalledWith(expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), 60);

    const grace = screen.getByLabelText(/เผื่อเวลา/);
    await user.clear(grace);
    await user.type(grace, "0");
    await user.click(screen.getByRole("button", { name: "ดาวน์โหลด" }));
    expect(downloadDailySummary).toHaveBeenLastCalledWith(expect.any(String), 0);

    await user.clear(grace);
    await user.type(grace, "999");
    expect(screen.getByRole("alert")).toHaveTextContent("0-240");
    expect(screen.getByRole("button", { name: "ดาวน์โหลด" })).toBeDisabled();
  });

  it("defaults both date fields to the business date (03:00 -> previous day) and uses it for download and print", async () => {
    downloadDailySummary.mockResolvedValue(undefined);
    printDailyForm.mockResolvedValue(undefined);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 25, 3, 0));
    renderPage();
    const user = userEvent.setup();

    try {
      await user.click(screen.getByRole("button", { name: /รายงานประจำวัน \(Excel\)/ }));
      expect(screen.getByLabelText("วันที่ (รายงานประจำวัน)")).toHaveValue("2026-11-24");
      await user.click(screen.getByRole("button", { name: "ดาวน์โหลด" }));
      expect(downloadDailySummary).toHaveBeenLastCalledWith("2026-11-24", 60);

      await user.click(screen.getByRole("button", { name: /พิมพ์ฟอร์มประจำกะ/ }));
      expect(screen.getByLabelText("วันที่ (ฟอร์มประจำกะ)")).toHaveValue("2026-11-24");
      await user.click(screen.getByRole("button", { name: /^พิมพ์ใบส่ง/ }));
      expect(printDailyForm).toHaveBeenLastCalledWith("2026-11-24", "dispatch", 60, "day");
    } finally {
      vi.useRealTimers();
    }
  });

  it("grace 999 disables the Excel download and all shift-form buttons", async () => {
    const user = userEvent.setup();
    renderPage();
    const grace = screen.getByLabelText(/เผื่อเวลา/);
    await user.clear(grace);
    await user.type(grace, "999");

    await user.click(screen.getByRole("button", { name: /รายงานประจำวัน \(Excel\)/ }));
    expect(screen.getByRole("button", { name: "ดาวน์โหลด" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: /พิมพ์ฟอร์มประจำกะ/ }));
    for (const name of [/^พิมพ์ใบส่ง/, /^พิมพ์ใบรับ/, /^สรุปรวมยอด/, /^สรุปกะกลางคืน/]) {
      expect(screen.getByRole("button", { name })).toBeDisabled();
    }
  });

  it("shows an error when generation fails", async () => {
    downloadDailySummary.mockRejectedValue(new Error("boom"));
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: /รายงานประจำวัน \(Excel\)/ }));
    await user.click(screen.getByRole("button", { name: "ดาวน์โหลด" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("สร้างรายงานไม่สำเร็จ"));
  });
});
