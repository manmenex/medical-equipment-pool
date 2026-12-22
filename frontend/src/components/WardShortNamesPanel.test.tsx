import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";

import { WardShortNamesPanel } from "@/components/WardShortNamesPanel";
import { listWardShortNames, saveWardShortName } from "@/services/masterData";

vi.mock("@/services/masterData", () => ({ listWardShortNames: vi.fn(), saveWardShortName: vi.fn() }));

const LONG = { ward_id: "w1", ward_name: "Long Synthetic Ward", short_name: null, fits: false };
const SHORT = { ward_id: "w2", ward_name: "ICU 1", short_name: null, fits: true };

const renderPanel = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <WardShortNamesPanel />
    </QueryClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listWardShortNames).mockResolvedValue([LONG, SHORT]);
});

it("lists only wards whose name is too long, and all of them on request", async () => {
  renderPanel();
  expect(await screen.findByText("Long Synthetic Ward")).toBeInTheDocument();
  expect(screen.queryByText("ICU 1")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "แสดงทั้งหมด (2)" }));
  expect(screen.getByText("ICU 1")).toBeInTheDocument();
});

it("saves a trimmed short name and clears it with an empty one", async () => {
  vi.mocked(saveWardShortName).mockImplementation(async (_id, v) => ({ ...LONG, short_name: v }));
  const user = userEvent.setup();
  renderPanel();
  const input = await screen.findByLabelText("ชื่อย่อ Long Synthetic Ward");
  const save = screen.getByRole("button", { name: "บันทึกชื่อย่อ Long Synthetic Ward" });
  expect(save).toBeDisabled();
  vi.mocked(listWardShortNames).mockResolvedValue([{ ...LONG, short_name: "LSW" }, SHORT]);
  await user.type(input, " LSW ");
  await user.click(save);
  expect(saveWardShortName).toHaveBeenLastCalledWith("w1", "LSW");
  await waitFor(() => expect(save).toBeDisabled());
  await user.clear(input);
  await user.click(save);
  expect(saveWardShortName).toHaveBeenLastCalledWith("w1", null);
});

it("shows why a save failed", async () => {
  vi.mocked(saveWardShortName).mockRejectedValue(new Error("x"));
  const user = userEvent.setup();
  renderPanel();
  await user.type(await screen.findByLabelText("ชื่อย่อ Long Synthetic Ward"), "L");
  await user.click(screen.getByRole("button", { name: /บันทึกชื่อย่อ/ }));
  expect(await screen.findByRole("alert")).toHaveTextContent("บันทึกชื่อย่อไม่สำเร็จ");
});
