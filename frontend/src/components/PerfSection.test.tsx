import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PerfSection } from "@/components/PerfSection";
import type { UserProfile } from "@/types";

const fetchPerf = vi.fn();
const readNavigationTiming = vi.fn();
vi.mock("@/services/perf", () => ({
  fetchPerf: () => fetchPerf(),
  readNavigationTiming: () => readNavigationTiming(),
}));

let mockUser: UserProfile | null = null;
vi.mock("@/hooks/useAuth", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/useAuth")>("@/hooks/useAuth");
  return { ...actual, useAuth: () => ({ user: mockUser, isAuthenticated: true, isLoading: false }) };
});

function makeUser(role: UserProfile["role"]): UserProfile {
  return { id: "u1", employee_code: "U001", full_name: "T", email: "u@test.dev", role, permissions: {}, must_change_password: false };
}

function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <PerfSection />
    </QueryClientProvider>,
  );
}

const row = (route: string, p95: number) => ({
  method: "GET",
  route,
  count: 10,
  p50_ms: 5,
  p95_ms: p95,
  max_ms: p95 + 1,
  db_queries_avg: 3,
  db_ms_avg: 2,
});

describe("PerfSection", () => {
  beforeEach(() => {
    window.localStorage.clear();
    fetchPerf.mockReset();
    readNavigationTiming.mockReset().mockReturnValue(null);
  });

  it("renders nothing and never fetches for a non-administrator", () => {
    mockUser = makeUser("equipment_pool_staff");
    renderIt();
    expect(screen.queryByText("ประสิทธิภาพ")).toBeNull();
    expect(fetchPerf).not.toHaveBeenCalled();
  });

  it("lists routes slowest first and shows this device's navigation timing", async () => {
    mockUser = makeUser("administrator");
    readNavigationTiming.mockReturnValue({
      ttfb: 120.4,
      domInteractive: 300,
      domContentLoaded: 450,
      load: 900.2,
      transferSize: 2048,
    });
    fetchPerf.mockResolvedValue({
      window: 500,
      slow_threshold_ms: 1000,
      started_at: 0,
      routes: [row("/fast", 10), row("/slow", 900), row("/mid", 100)],
    });
    renderIt();
    await userEvent.click(screen.getByRole("button", { name: /ประสิทธิภาพ/ }));
    await waitFor(() => expect(screen.getByText("GET /slow")).toBeInTheDocument());
    const bodyRows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(bodyRows.map((r) => r.textContent)).toEqual([
      expect.stringContaining("/slow"),
      expect.stringContaining("/mid"),
      expect.stringContaining("/fast"),
    ]);
    expect(screen.getByTestId("nav-ttfb")).toHaveTextContent("120 ms");
    expect(screen.getByTestId("nav-load")).toHaveTextContent("900 ms");
  });

  it("shows an error when the endpoint fails", async () => {
    mockUser = makeUser("administrator");
    fetchPerf.mockRejectedValue(new Error("x"));
    renderIt();
    await userEvent.click(screen.getByRole("button", { name: /ประสิทธิภาพ/ }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("ไม่สำเร็จ"));
  });
});
