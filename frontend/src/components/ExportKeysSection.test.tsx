import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ExportKeysSection } from "@/components/ExportKeysSection";
import type { UserProfile } from "@/types";

let mockUser: UserProfile | null = null;
vi.mock("@/hooks/useAuth", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/useAuth")>("@/hooks/useAuth");
  return { ...actual, useAuth: () => ({ user: mockUser, isAuthenticated: true, isLoading: false }) };
});

const listExportKeys = vi.fn();
const createExportKey = vi.fn();
const revokeExportKey = vi.fn();
vi.mock("@/services/exportKeys", () => ({
  listExportKeys: () => listExportKeys(),
  createExportKey: (...a: unknown[]) => createExportKey(...a),
  revokeExportKey: (...a: unknown[]) => revokeExportKey(...a),
}));

const FAKE_KEY = "fake-test-key-0000";
const row = (over: object = {}) => ({
  id: "k1",
  name: "test-tool",
  key_prefix: "abcd1234",
  scope_hn: true,
  created_at: "2026-01-01T00:00:00Z",
  revoked_at: null,
  last_used_at: null,
  ...over,
});

function makeUser(role: UserProfile["role"]): UserProfile {
  return { id: "u", employee_code: "U1", full_name: "T", email: "t@t.dev", role, permissions: {}, must_change_password: false };
}
function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ExportKeysSection />
    </QueryClientProvider>,
  );
}

describe("ExportKeysSection", () => {
  beforeEach(() => {
    window.localStorage.setItem("settings.openSections", JSON.stringify(["export-keys"])); // sections start collapsed
    listExportKeys.mockReset().mockResolvedValue([row()]);
    createExportKey.mockReset().mockResolvedValue({ ...row(), key: FAKE_KEY });
    revokeExportKey.mockReset().mockResolvedValue(row({ revoked_at: "2026-01-02T00:00:00Z" }));
  });

  it("is shown to an administrator with HN badge", async () => {
    mockUser = makeUser("administrator");
    renderIt();
    expect(screen.getByText("คีย์สำหรับระบบภายนอก (Export API)")).toBeInTheDocument();
    expect(await screen.findByText("test-tool")).toBeInTheDocument();
    expect(screen.getByText("HN")).toBeInTheDocument();
  });

  it("is hidden from a non-administrator and makes no request", () => {
    mockUser = makeUser("equipment_pool_staff");
    renderIt();
    expect(screen.queryByText("คีย์สำหรับระบบภายนอก (Export API)")).not.toBeInTheDocument();
    expect(listExportKeys).not.toHaveBeenCalled();
  });

  it("shows the key once and clears it when the modal closes", async () => {
    mockUser = makeUser("administrator");
    const user = userEvent.setup();
    renderIt();
    await user.type(screen.getByLabelText("ชื่อคีย์"), "new-tool");
    await user.click(screen.getByRole("button", { name: "สร้างคีย์" }));
    expect(await screen.findByTestId("new-export-key")).toHaveTextContent(FAKE_KEY);
    expect(createExportKey).toHaveBeenCalledWith("new-tool", false, false, false);
    expect(Object.keys(window.localStorage)).toEqual(["settings.openSections"]); // only the UI open-state, never the key
    await user.click(screen.getByRole("button", { name: "ปิด" }));
    expect(screen.queryByText(FAKE_KEY)).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain(FAKE_KEY);
  });

  it("creates a key with the keying_report scope", async () => {
    mockUser = makeUser("administrator");
    const user = userEvent.setup();
    renderIt();
    await user.type(screen.getByLabelText("ชื่อคีย์"), "keyer");
    await user.click(screen.getByLabelText(/keying_report/));
    await user.click(screen.getByRole("button", { name: "สร้างคีย์" }));
    await waitFor(() => expect(createExportKey).toHaveBeenCalledWith("keyer", false, true, false));
  });

  it("creates a key with the nsmart_sync scope", async () => {
    mockUser = makeUser("administrator");
    const user = userEvent.setup();
    renderIt();
    await user.type(screen.getByLabelText("ชื่อคีย์"), "connector");
    await user.click(screen.getByLabelText(/nsmart_sync/));
    await user.click(screen.getByRole("button", { name: "สร้างคีย์" }));
    await waitFor(() => expect(createExportKey).toHaveBeenCalledWith("connector", false, false, true));
  });

  it("revokes after confirm", async () => {
    mockUser = makeUser("administrator");
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    renderIt();
    await user.click(await screen.findByRole("button", { name: "เพิกถอน" }));
    await waitFor(() => expect(revokeExportKey).toHaveBeenCalledWith("k1"));
  });
});
