import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { WardSection } from "@/components/entry/WardSection";
import { fetchQuickPresets, saveQuickPresets } from "@/services/quickPresets";
import type { Ward } from "@/types";

let role = "administrator";
vi.mock("@/hooks/useAuth", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/useAuth")>("@/hooks/useAuth");
  return {
    ...actual,
    useAuth: () => ({
      user: { id: "u", employee_code: "U", full_name: "T", email: "t@t", role, permissions: {}, must_change_password: false },
      isAuthenticated: true,
      isLoading: false,
    }),
  };
});
vi.mock("@/services/masterData", () => ({ listWards: async () => WARDS }));

const WARDS: Ward[] = [
  { id: "w11", code: "W11A", name: "Ward 11A", department_id: null },
  { id: "w7", code: "W7A", name: "Ward 7A", department_id: null },
  { id: "icu", code: "ICU", name: "ICU", department_id: null },
];

const onWardChangeSpy = vi.fn();
function Harness({ initial = "" }: { initial?: string }) {
  const [wardId, setWardId] = useState(initial);
  return (
    <WardSection
      title="หอผู้ป่วย"
      contactLabel="ผู้ติดต่อ"
      wards={WARDS}
      departments={[]}
      wardId={wardId}
      onWardChange={(id) => {
        onWardChangeSpy(id);
        setWardId(id);
      }}
      contact=""
      onContact={() => {}}
      phone=""
      onPhone={() => {}}
    />
  );
}
function renderIt(initial = "") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <Harness initial={initial} />
    </QueryClientProvider>,
  );
}

describe("WardSection combobox and quick wards", () => {
  beforeEach(() => {
    onWardChangeSpy.mockClear();
    role = "administrator";
    vi.mocked(fetchQuickPresets).mockResolvedValue({ ward_ids: ["w7", "icu"], correction_reasons: ["a"] });
  });

  it("focus opens the list; typing w11 finds Ward 11A", async () => {
    const user = userEvent.setup();
    renderIt();
    const box = screen.getByRole("combobox", { name: "ค้นหาหอผู้ป่วย" });
    await user.click(box);
    expect(screen.getAllByRole("option")).toHaveLength(3);
    await user.type(box, "w 11");
    const opts = screen.getAllByRole("option");
    expect(opts).toHaveLength(1);
    expect(opts[0]).toHaveTextContent("Ward 11A");
  });

  it("supports arrow keys, enter and escape", async () => {
    const user = userEvent.setup();
    renderIt();
    const box = screen.getByRole("combobox", { name: "ค้นหาหอผู้ป่วย" });
    await user.click(box);
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(screen.getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{Enter}");
    expect(box).toHaveValue("Ward 7A");
    expect(screen.queryByRole("listbox")).toBeNull();
    await user.clear(box);
    await user.type(box, "i");
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("renders configured quick wards as chips in order", async () => {
    renderIt();
    const chip7 = await screen.findByRole("button", { name: "Ward 7A" });
    const chipIcu = screen.getByRole("button", { name: "ICU" });
    expect(chip7.compareDocumentPosition(chipIcu) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.setup().click(chip7);
    expect(chip7).toHaveAttribute("aria-pressed", "true");
  });

  it("shows no chips when the list is empty", async () => {
    vi.mocked(fetchQuickPresets).mockResolvedValue({ ward_ids: [], correction_reasons: [] });
    renderIt();
    await waitFor(() => expect(fetchQuickPresets).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "Ward 7A" })).toBeNull();
  });

  it("hides the + editor from non-admins", async () => {
    role = "equipment_pool_staff";
    renderIt();
    await screen.findByRole("button", { name: "Ward 7A" });
    expect(screen.queryByRole("button", { name: "จัดการหอผู้ป่วยด่วน" })).toBeNull();
  });

  it("admin + editor adds, reorders, removes and saves", async () => {
    const user = userEvent.setup();
    renderIt();
    await screen.findByRole("button", { name: "Ward 7A" });
    await user.click(screen.getByRole("button", { name: "จัดการหอผู้ป่วยด่วน" }));
    const dlg = screen.getByRole("dialog");
    await user.click(await screen.findByRole("button", { name: "เลื่อนลง Ward 7A" }));
    await user.click(screen.getByRole("button", { name: "ลบ ICU" }));
    await user.selectOptions(screen.getByLabelText("เลือกหอผู้ป่วยที่จะเพิ่ม"), "w11");
    await user.click(screen.getByRole("button", { name: "เพิ่ม" }));
    await user.click(screen.getByRole("button", { name: "บันทึก" }));
    await waitFor(() => expect(saveQuickPresets).toHaveBeenCalledWith({ ward_ids: ["w7", "w11"] }));
    await waitFor(() => expect(dlg).not.toBeInTheDocument());
  });

  it("Enter does nothing in an empty field", async () => {
    const user = userEvent.setup();
    renderIt();
    await user.click(screen.getByRole("combobox", { name: "ค้นหาหอผู้ป่วย" }));
    await user.keyboard("{Enter}");
    expect(onWardChangeSpy).not.toHaveBeenCalled();
  });

  it("Enter does nothing when a ward is already selected", async () => {
    const user = userEvent.setup();
    renderIt("w7");
    const box = screen.getByRole("combobox", { name: "ค้นหาหอผู้ป่วย" });
    await user.click(box);
    await user.keyboard("{Enter}");
    expect(onWardChangeSpy).not.toHaveBeenCalled();
    expect(box).toHaveValue("Ward 7A");
  });

  it("Enter does nothing on a fuzzy-only match, but picks a unique prefix match", async () => {
    const user = userEvent.setup();
    renderIt();
    const box = screen.getByRole("combobox", { name: "ค้นหาหอผู้ป่วย" });
    await user.type(box, "w7a");
    await user.clear(box);
    onWardChangeSpy.mockClear();
    await user.type(box, "wa1");
    expect(screen.getAllByRole("option").length).toBeGreaterThan(0);
    await user.keyboard("{Enter}");
    expect(onWardChangeSpy).not.toHaveBeenCalled();
    await user.clear(box);
    await user.type(box, "w7");
    await user.keyboard("{Enter}");
    expect(onWardChangeSpy).toHaveBeenCalledWith("w7");
  });

  it("two sections get distinct listbox ids", async () => {
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <Harness />
        <Harness />
      </QueryClientProvider>,
    );
    const [a, b] = screen.getAllByRole("combobox");
    await userEvent.setup().click(a);
    await userEvent.setup().click(b);
    const ids = screen.getAllByRole("listbox").map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(a.getAttribute("aria-controls")).not.toBe(b.getAttribute("aria-controls"));
  });

  it("closes on an outside click, keeps selection by option click, closes on Tab away", async () => {
    const user = userEvent.setup();
    renderIt();
    const box = screen.getByRole("combobox", { name: "ค้นหาหอผู้ป่วย" });
    await user.click(box);
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    await user.click(document.body);
    expect(screen.queryByRole("listbox")).toBeNull();

    await user.click(box);
    await user.click(screen.getByRole("option", { name: "Ward 11A" }).querySelector("button")!);
    expect(onWardChangeSpy).toHaveBeenCalledWith("w11");
    expect(box).toHaveValue("Ward 11A");
    expect(screen.queryByRole("listbox")).toBeNull();

    await user.clear(box);
    await user.type(box, "i");
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    await user.tab();
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("closes on a touch outside and when the + editor opens", async () => {
    const user = userEvent.setup();
    renderIt();
    const box = screen.getByRole("combobox", { name: "ค้นหาหอผู้ป่วย" });
    await user.click(box);
    fireEvent.touchStart(document.body);
    expect(screen.queryByRole("listbox")).toBeNull();
    await user.click(box);
    await user.click(await screen.findByRole("button", { name: "จัดการหอผู้ป่วยด่วน" }));
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});
