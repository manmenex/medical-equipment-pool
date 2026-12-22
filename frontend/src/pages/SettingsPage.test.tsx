import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SettingsPage } from "@/pages/SettingsPage";
import type { UserProfile } from "@/types";

const fetchSyncConflicts = vi.fn();
vi.mock("@/services/syncReview", () => ({ fetchSyncConflicts: (...a: unknown[]) => fetchSyncConflicts(...a) }));

const listWards = vi.fn();
vi.mock("@/services/masterData", () => ({ listWards: () => listWards() }));

const fetchHealthAlerts = vi.fn();
const fetchPerf = vi.fn();
vi.mock("@/services/perf", async () => {
  const actual = await vi.importActual<typeof import("@/services/perf")>("@/services/perf");
  return { ...actual, fetchPerf: () => fetchPerf() };
});

vi.mock("@/services/system", () => ({
  fetchHealthAlerts: () => fetchHealthAlerts(),
  fetchServerVersion: () => Promise.resolve({ version: "dev", build_time: "" }),
}));

const revokeMySessions = vi.fn();
vi.mock("@/services/auth", () => ({ revokeMySessions: () => revokeMySessions() }));

let mockUser: UserProfile | null = null;
vi.mock("@/hooks/useAuth", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/useAuth")>("@/hooks/useAuth");
  return { ...actual, useAuth: () => ({ user: mockUser, isAuthenticated: true, isLoading: false }) };
});

function makeUser(role: UserProfile["role"]): UserProfile {
  return { id: "u1", employee_code: "U001", full_name: "Test User", email: "u@test.dev", role, permissions: {}, must_change_password: false };
}

async function expand(name: string | RegExp) {
  const btn = screen.getByRole("button", { name });
  if (btn.getAttribute("aria-expanded") !== "true") await userEvent.click(btn);
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("SettingsPage hub", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.location.hash = "";
    listWards.mockReset().mockResolvedValue([
      { id: "w1", name: "ICU" },
      { id: "w2", name: "ER" },
    ]);
    fetchSyncConflicts.mockReset().mockResolvedValue({ total: 4, limit: 1, offset: 0, items: [] });
    fetchHealthAlerts.mockReset().mockResolvedValue([]);
    fetchPerf.mockReset().mockResolvedValue({ window: 500, slow_threshold_ms: 1000, started_at: 0, routes: [] });
  });

  const DRILL_ALERT = {
    code: "restore_drill_failed",
    severity: "high",
    message_th: "ระบบทดสอบกู้คืนรายเดือนมีปัญหา: ไม่ผ่านครบ 5 ครั้ง (แจ้งเตือนจะหายเมื่อทดสอบผ่าน) ตรวจไฟล์ logs\\restore-drill",
    since: null,
  };

  it("shows the restore-drill alert banner to an administrator", async () => {
    mockUser = makeUser("administrator");
    fetchHealthAlerts.mockResolvedValue([DRILL_ALERT]);
    renderPage();
    expect(await screen.findByText(DRILL_ALERT.message_th)).toBeInTheDocument();
  });

  it("never fetches or shows the alert for a non-administrator", () => {
    mockUser = makeUser("equipment_pool_staff");
    fetchHealthAlerts.mockResolvedValue([DRILL_ALERT]);
    renderPage();
    expect(fetchHealthAlerts).not.toHaveBeenCalled();
    expect(screen.queryByText(DRILL_ALERT.message_th)).not.toBeInTheDocument();
  });

  it("keeps personal settings", async () => {
    mockUser = makeUser("read_only");
    renderPage();
    await expand("บัญชีผู้ใช้");
    await expand("ธีมของฉัน");
    expect(screen.getByRole("link", { name: "เปลี่ยนรหัสผ่าน" })).toHaveAttribute("href", "/change-password");
    expect(screen.getByRole("button", { name: "มืด" })).toBeInTheDocument();
  });

  it("shows every card with descriptions and the review count for an administrator", async () => {
    mockUser = makeUser("administrator");
    renderPage();
    await expand(/การจัดการข้อมูล/);
    await expand(/ขั้นสูง \/ การย้ายระบบ/);
    const hrefs: Record<string, string> = {
      "จัดการระบบ": "/admin",
      "นำเข้าข้อมูลเดิม": "/imports",
      "ตรวจสอบรายการออฟไลน์": "/sync-review",
      "ตรวจสอบข้อมูลย้อนหลัง": "/reconciliation",
      "ความพร้อมก่อนเปลี่ยนระบบ": "/cutover-readiness",
    };
    for (const [name, href] of Object.entries(hrefs)) {
      expect(screen.getByRole("link", { name: new RegExp(name) })).toHaveAttribute("href", href);
    }
    expect(screen.getByText("เทียบข้อมูลระบบเดิมกับระบบนี้")).toBeInTheDocument();
    expect(screen.getByText("เช็กลิสต์ก่อนเลิกใช้ระบบเดิม")).toBeInTheDocument();
    expect(await screen.findByLabelText("รอตรวจสอบ 4 รายการ")).toBeInTheDocument();
  });

  it("hides admin-only cards for equipment pool staff", async () => {
    mockUser = makeUser("equipment_pool_staff");
    renderPage();
    await expand(/การจัดการข้อมูล/);
    await expand(/ขั้นสูง \/ การย้ายระบบ/);
    expect(screen.queryByRole("link", { name: /จัดการระบบ/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /นำเข้าข้อมูลเดิม/ })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /ตรวจสอบรายการออฟไลน์/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /ตรวจสอบข้อมูลย้อนหลัง/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /ความพร้อมก่อนเปลี่ยนระบบ/ })).toBeInTheDocument();
  });

  it("shows no offline review card and makes no request for read-only users", async () => {
    mockUser = makeUser("read_only");
    renderPage();
    await expand(/ขั้นสูง \/ การย้ายระบบ/);
    expect(screen.queryByRole("link", { name: /ตรวจสอบรายการออฟไลน์/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /จัดการระบบ/ })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /ตรวจสอบข้อมูลย้อนหลัง/ })).toBeInTheDocument();
    expect(fetchSyncConflicts).not.toHaveBeenCalled();
  });

  it("shows the quick-presets editors to an administrator only", async () => {
    mockUser = makeUser("administrator");
    const { unmount } = renderPage();
    await expand(/ตัวเลือกด่วน/);
    expect(await screen.findByRole("heading", { name: "ตัวเลือกด่วน" })).toBeInTheDocument();
    expect(await screen.findByLabelText("เหตุผลการแก้ไขรายการ")).toBeInTheDocument();
    unmount();
    mockUser = makeUser("equipment_pool_staff");
    renderPage();
    expect(screen.queryByRole("heading", { name: "ตัวเลือกด่วน" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /คีย์สำหรับระบบภายนอก/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /ตัวเลือกด่วน/ })).not.toBeInTheDocument();
  });

  it("starts with every section collapsed", () => {
    mockUser = makeUser("administrator");
    renderPage();
    const bars = screen.getAllByRole("button", { expanded: false });
    expect(bars.length).toBeGreaterThanOrEqual(6);
    expect(screen.queryAllByRole("button", { expanded: true })).toHaveLength(0);
  });

  it("collapses and expands by mouse and keyboard, and remembers it", async () => {
    mockUser = makeUser("read_only");
    const { unmount } = renderPage();
    const bar = screen.getByRole("button", { name: /ธีมของฉัน/ });
    expect(bar).toHaveAttribute("aria-controls");
    bar.focus();
    await userEvent.keyboard("{Enter}");
    expect(bar).toHaveAttribute("aria-expanded", "true");
    await userEvent.keyboard(" ");
    expect(bar).toHaveAttribute("aria-expanded", "false");
    await userEvent.keyboard("{Enter}");
    expect(bar).toHaveAttribute("aria-expanded", "true");
    expect(JSON.parse(window.localStorage.getItem("settings.openSections") ?? "[]")).toContain("my-theme");
    unmount();
    renderPage();
    expect(screen.getByRole("button", { name: /ธีมของฉัน/ })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: /ฟอนต์ตัวอักษร/ })).toHaveAttribute("aria-expanded", "false");
  });

  it("hides the panel after collapsing", async () => {
    mockUser = makeUser("read_only");
    renderPage();
    const bar = screen.getByRole("button", { name: /ธีมของฉัน/ });
    await userEvent.click(bar);
    await userEvent.click(bar);
    const panel = document.getElementById(bar.getAttribute("aria-controls") as string) as HTMLElement;
    await waitFor(() => expect(panel).toHaveAttribute("hidden"));
  });

  it("opens the section named by the URL hash", async () => {
    mockUser = makeUser("administrator");
    window.location.hash = "#export-keys";
    renderPage();
    expect(screen.getByRole("button", { name: /คีย์สำหรับระบบภายนอก/ })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: /ฟอนต์ตัวอักษร/ })).toHaveAttribute("aria-expanded", "false");
  });

  it("works when localStorage throws", async () => {
    mockUser = makeUser("read_only");
    const spy = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    renderPage();
    await userEvent.click(screen.getByRole("button", { name: /ธีมของฉัน/ }));
    expect(screen.getByRole("button", { name: /ธีมของฉัน/ })).toHaveAttribute("aria-expanded", "true");
    spy.mockRestore();
    set.mockRestore();
  });

  it("previews the quick chips live, before saving", async () => {
    mockUser = makeUser("administrator");
    renderPage();
    await expand(/ตัวเลือกด่วน/);
    const wardPreview = await screen.findByRole("group", { name: "ตัวอย่างหน้าเบิกจ่าย / รับคืน" });
    expect(within(wardPreview).getByText("ค้นหาหอผู้ป่วย")).toBeInTheDocument();
    expect(within(wardPreview).getByText("+")).toBeInTheDocument();
    const reasonPreview = screen.getByRole("group", { name: "ตัวอย่างหน้าต่างแก้ไขรายการ" });
    expect(within(wardPreview).queryAllByRole("listitem")).toHaveLength(0);

    // add a ward (unsaved)
    await waitFor(() => expect(screen.getByRole("option", { name: "ICU" })).toBeInTheDocument());
    await userEvent.selectOptions(screen.getByLabelText("เลือกหอผู้ป่วยที่จะเพิ่ม"), "w1");
    await userEvent.click(screen.getAllByRole("button", { name: "เพิ่ม" })[0]);
    expect(within(wardPreview).getByText("ICU")).toBeInTheDocument();

    // add a reason (unsaved)
    fireEvent.change(screen.getByLabelText("เพิ่มเหตุผล"), { target: { value: "เหตุผลทดสอบ" } });
    await userEvent.click(screen.getAllByRole("button", { name: "เพิ่ม" })[1]);
    expect(within(reasonPreview).getByText("เหตุผลทดสอบ")).toBeInTheDocument();

    // removing updates the preview too
    await userEvent.click(screen.getByRole("button", { name: "ลบ เหตุผลทดสอบ" }));
    expect(within(reasonPreview).queryByText("เหตุผลทดสอบ")).not.toBeInTheDocument();
  });

  it("D46: own account area signs out every device after confirm", async () => {
    mockUser = makeUser("read_only");
    revokeMySessions.mockReset().mockResolvedValue(undefined);
    renderPage();
    await expand("บัญชีผู้ใช้");
    await userEvent.click(screen.getByRole("button", { name: "ออกจากระบบทุกเครื่อง" }));
    expect(revokeMySessions).not.toHaveBeenCalled();
    const dlg = screen.getByRole("dialog", { name: "ยืนยันการออกจากระบบทุกเครื่อง" });
    await userEvent.click(within(dlg).getByRole("button", { name: "ยืนยัน" }));
    await waitFor(() => expect(revokeMySessions).toHaveBeenCalledTimes(1));
  });
});
