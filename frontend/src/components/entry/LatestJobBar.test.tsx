import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { WardSection } from "@/components/entry/WardSection";
import { clearLatestJobLocal, readLatestJobLocal, saveLatestJobLocal } from "@/lib/latestJobLocal";
import { api } from "@/services/api";
import { useAuthStore } from "@/store/authStore";
import type { Ward } from "@/types";

const WARDS: Ward[] = [
  { id: "w8", code: "A", name: "Ward 8A", department_id: null },
  { id: "w3", code: "C", name: "Ward 3C", department_id: null },
];

vi.mock("@/hooks/useQuickPresets", () => ({ useQuickPresets: () => ({ wardIds: [], reasons: [], canEdit: false }) }));
vi.mock("@/hooks/useWardSuggestions", () => ({ useWardSuggestions: () => [] }));
vi.mock("@/components/QuickPresetEditors", () => ({ PlusEditorButton: () => null, QuickWardsEditor: () => null }));
vi.mock("@/services/api", () => ({ api: { get: vi.fn() } }));

const at = new Date().toISOString();
const JOB = { ward_id: "w8", ward_name: "Ward 8A", contact_name: "พยาบาลสม", at };

function Harness({ kind, wardId = "", contact = "", spyW = vi.fn(), spyC = vi.fn() }: { kind: "dispatch" | "receipt"; wardId?: string; contact?: string; spyW?: (id: string) => void; spyC?: (v: string) => void }) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <WardSection title="หอ" contactLabel="c" wards={WARDS} wardId={wardId} onWardChange={spyW} contact={contact} onContact={spyC} suggestKind={kind} />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  localStorage.clear();
  vi.mocked(api.get).mockReset();
  useAuthStore.setState({ user: { id: "u1" } as never });
});

describe("LatestJobBar", () => {
  it("Borrow page shows the latest receipt job and a tap fills ward + contact (not HN)", async () => {
    vi.mocked(api.get).mockResolvedValue({ data: JOB });
    const w = vi.fn();
    const c = vi.fn();
    render(<Harness kind="dispatch" spyW={w} spyC={c} />);
    const bar = await screen.findByTestId("latest-job-bar");
    expect(bar.textContent).toMatch(/งานล่าสุด: Ward 8A · พยาบาลสม · \d\d:\d\d/);
    expect(vi.mocked(api.get)).toHaveBeenCalledWith("/me/latest-job", { params: { kind: "receipt" } });
    await userEvent.click(bar);
    expect(w).toHaveBeenCalledWith("w8");
    expect(c).toHaveBeenCalledWith("พยาบาลสม");
    expect(bar.textContent).not.toMatch(/hn/i);
  });

  it("Return page asks for the dispatch job", async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { ...JOB, ward_id: "w3", ward_name: "Ward 3C", contact_name: "ผู้ส่งคืน" } });
    render(<Harness kind="receipt" />);
    expect((await screen.findByTestId("latest-job-bar")).textContent).toContain("Ward 3C · ผู้ส่งคืน");
    expect(vi.mocked(api.get)).toHaveBeenCalledWith("/me/latest-job", { params: { kind: "dispatch" } });
  });

  it("is hidden when there is no job in this shift", async () => {
    vi.mocked(api.get).mockResolvedValue({ data: null });
    render(<Harness kind="dispatch" />);
    await vi.waitFor(() => expect(vi.mocked(api.get)).toHaveBeenCalled());
    expect(screen.queryByTestId("latest-job-bar")).toBeNull();
  });

  it("is hidden when ward is selected and contact filled; shown if either is missing", async () => {
    vi.mocked(api.get).mockResolvedValue({ data: JOB });
    const { unmount } = render(<Harness kind="dispatch" wardId="w8" contact="x" />);
    await vi.waitFor(() => expect(vi.mocked(api.get)).toHaveBeenCalled());
    expect(screen.queryByTestId("latest-job-bar")).toBeNull();
    unmount();
    render(<Harness kind="dispatch" wardId="w8" contact="" />);
    expect(await screen.findByTestId("latest-job-bar")).toBeTruthy();
  });

  it("falls back to this device's last job when the server is unreachable", async () => {
    vi.mocked(api.get).mockRejectedValue(new Error("offline"));
    saveLatestJobLocal("u1", "receipt", { ward_id: "w3", ward_name: "Ward 3C", contact_name: null });
    saveLatestJobLocal("u1", "dispatch", { ward_id: "w8", ward_name: "Ward 8A", contact_name: null });
    render(<Harness kind="dispatch" />);
    expect((await screen.findByTestId("latest-job-bar")).textContent).toContain("Ward 3C");
  });

  it("local fallback is per user, per shift, and cleared on logout", () => {
    saveLatestJobLocal("u1", "dispatch", { ward_id: "w3", ward_name: "Ward 3C", contact_name: "a" });
    expect(readLatestJobLocal("u2", "dispatch")).toBeNull();
    expect(readLatestJobLocal("u1", "receipt")).toBeNull();
    expect(readLatestJobLocal("u1", "dispatch", new Date(Date.now() + 24 * 3600_000))).toBeNull();
    expect(readLatestJobLocal("u1", "dispatch")?.ward_id).toBe("w3");
    clearLatestJobLocal();
    expect(readLatestJobLocal("u1", "dispatch")).toBeNull();
  });
});
