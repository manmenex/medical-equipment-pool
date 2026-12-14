import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PasskeySettings } from "@/components/PasskeySettings";

const svc = vi.hoisted(() => ({
  supported: true,
  status: vi.fn(),
  list: vi.fn(),
  register: vi.fn(),
  del: vi.fn(),
}));
vi.mock("@/services/passkeys", () => ({
  passkeysSupported: () => svc.supported,
  fetchPasskeyStatus: () => svc.status(),
  listPasskeys: () => svc.list(),
  registerPasskey: (...a: unknown[]) => svc.register(...a),
  deletePasskey: (...a: unknown[]) => svc.del(...a),
  defaultPasskeyLabel: () => "iPhone",
}));

function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <PasskeySettings />
    </QueryClientProvider>,
  );
}

describe("PasskeySettings", () => {
  beforeEach(() => {
    window.localStorage.clear();
    svc.supported = true;
    svc.status.mockReset().mockResolvedValue(true);
    svc.list.mockReset().mockResolvedValue([{ id: "p1", label: "Old phone", created_at: "2026-12-01T00:00:00Z", last_used_at: null }]);
    svc.register.mockReset().mockResolvedValue({});
    svc.del.mockReset().mockResolvedValue(undefined);
  });

  it("renders nothing when the browser/page does not support passkeys", async () => {
    svc.supported = false;
    const { container } = renderIt();
    await Promise.resolve();
    expect(container).toBeEmptyDOMElement();
    expect(svc.status).not.toHaveBeenCalled();
  });

  it("renders nothing when the server reports passkeys disabled", async () => {
    svc.status.mockResolvedValue(false);
    const { container } = renderIt();
    await waitFor(() => expect(svc.status).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("registers this device with the re-entered password and the default label", async () => {
    renderIt();
    const user = userEvent.setup();
    await screen.findByText("สแกนหน้า/ลายนิ้วมือ");
    const header = screen.getByRole("button", { name: /สแกนหน้า\/ลายนิ้วมือ/ });
    if (header.getAttribute("aria-expanded") !== "true") await user.click(header);
    await user.click(await screen.findByRole("button", { name: "เปิดใช้สแกนหน้า/ลายนิ้วมือบนเครื่องนี้" }));
    expect(screen.getByLabelText("ชื่อเครื่อง")).toHaveValue("iPhone");
    await user.type(screen.getByLabelText("ยืนยันรหัสผ่านปัจจุบัน"), "Password@123");
    await user.click(screen.getByRole("button", { name: "ลงทะเบียน" }));
    await waitFor(() => expect(svc.register).toHaveBeenCalledWith("Password@123", "iPhone"));
  });

  it("lists and deletes a passkey", async () => {
    renderIt();
    const user = userEvent.setup();
    await screen.findByText("สแกนหน้า/ลายนิ้วมือ");
    const header = screen.getByRole("button", { name: /สแกนหน้า\/ลายนิ้วมือ/ });
    if (header.getAttribute("aria-expanded") !== "true") await user.click(header);
    await user.click(await screen.findByRole("button", { name: "ลบ Old phone" }));
    await waitFor(() => expect(svc.del).toHaveBeenCalledWith("p1"));
  });
});
