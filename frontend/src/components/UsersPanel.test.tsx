import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { UsersPanel } from "@/components/UsersPanel";

const listUsers = vi.fn();
const updateUser = vi.fn();
vi.mock("@/services/users", () => ({
  listUsers: () => listUsers(),
  updateUser: (...a: unknown[]) => updateUser(...a),
  createUser: vi.fn(),
  resetUserPassword: vi.fn(),
  revokeUserSessions: vi.fn(),
}));

const user = { id: "u1", employee_code: "E001", full_name: "Old Name", email: null, role: "read_only", is_active: true };

function renderPanel() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <UsersPanel currentUserId="admin" />
    </QueryClientProvider>,
  );
}

describe("UsersPanel rename", () => {
  beforeEach(() => {
    listUsers.mockReset().mockResolvedValue([user]);
    updateUser.mockReset();
  });

  it("edits and saves the name, trimmed", async () => {
    updateUser.mockResolvedValue({ ...user, full_name: "New Name" });
    renderPanel();
    await userEvent.click(await screen.findByRole("button", { name: "แก้ไขชื่อ E001" }));
    const input = screen.getByLabelText("ชื่อ E001");
    await userEvent.clear(input);
    await userEvent.type(input, "  New Name ");
    await userEvent.click(screen.getByRole("button", { name: "บันทึก" }));
    await waitFor(() => expect(updateUser).toHaveBeenCalledWith("u1", { full_name: "New Name" }));
    await waitFor(() => expect(screen.queryByLabelText("ชื่อ E001")).toBeNull());
  });

  it("shows inline error for blank name and cancel closes the editor", async () => {
    renderPanel();
    await userEvent.click(await screen.findByRole("button", { name: "แก้ไขชื่อ E001" }));
    await userEvent.clear(screen.getByLabelText("ชื่อ E001"));
    await userEvent.click(screen.getByRole("button", { name: "บันทึก" }));
    expect(screen.getByRole("alert")).toHaveTextContent("กรุณากรอกชื่อ");
    expect(updateUser).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "ยกเลิก" }));
    expect(screen.queryByLabelText("ชื่อ E001")).toBeNull();
  });
});
