import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { WardSection } from "@/components/entry/WardSection";
import type { Ward } from "@/types";

const WARDS: Ward[] = [
  { id: "w8", code: "A", name: "Ward 8A", department_id: null },
  { id: "w9", code: "B", name: "Ward 9A", department_id: null },
  { id: "w3", code: "C", name: "Ward 3C", department_id: null },
  { id: "pin", code: "D", name: "Ward Pinned", department_id: null },
];

vi.mock("@/hooks/useQuickPresets", () => ({ useQuickPresets: () => ({ wardIds: ["w9", "pin"], reasons: [], canEdit: false }) }));
vi.mock("@/hooks/useWardSuggestions", () => ({
  useWardSuggestions: () => [
    { ward_id: "w3", name: "Ward 3C", reason: "next" },
    { ward_id: "w9", name: "Ward 9A", reason: "neighbour" },
  ],
}));
vi.mock("@/hooks/useLatestJob", () => ({ useLatestJob: () => null }));
vi.mock("@/components/QuickPresetEditors", () => ({ PlusEditorButton: () => null, QuickWardsEditor: () => null }));

describe("WardSection smart suggestions", () => {
  it("shows suggestions first (starred if statistical), then configured quick wards, deduped; tap selects", async () => {
    const onWardChange = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <WardSection
          title="หอ"
          contactLabel="c"
          wards={WARDS}
          wardId=""
          onWardChange={onWardChange}
          contact=""
          onContact={() => {}}
          suggestKind="dispatch"
        />
      </QueryClientProvider>,
    );
    const chips = screen.getAllByRole("button", { pressed: false }).filter((b) => b.className.includes("rounded-full"));
    expect(chips.map((b) => b.textContent)).toEqual(["★Ward 3C", "Ward 9A", "Ward Pinned"]);
    await userEvent.click(chips[1]);
    expect(onWardChange).toHaveBeenCalledWith("w9");
  });
});
