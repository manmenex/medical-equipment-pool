import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DashboardBreakdownPage } from "@/pages/DashboardBreakdownPage";

const fetchCategoryBreakdown = vi.fn();
vi.mock("@/services/dashboard", () => ({
  fetchCategoryBreakdown: (...args: unknown[]) => fetchCategoryBreakdown(...args),
}));

afterEach(() => vi.clearAllMocks());

function renderAt(url: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[url]}>
        <DashboardBreakdownPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe("DashboardBreakdownPage", () => {
  it("renders title, total, rows and links rows to Search with the filters", async () => {
    fetchCategoryBreakdown.mockResolvedValue({
      total: 5,
      items: [
        { category_id: "cat-1", category_name: "Infusion Pump", count: 3 },
        { category_id: "cat-2", category_name: "Monitor", count: 2 },
      ],
    });
    renderAt("/dashboard/breakdown?status=available_at_pool&ownership=demo");

    expect(screen.getByRole("heading", { name: "พร้อมใช้งาน · Demo" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("breakdown-total")).toHaveTextContent("5"));
    expect(fetchCategoryBreakdown).toHaveBeenCalledWith("available_at_pool", "demo");

    const row = screen.getByRole("link", { name: /Infusion Pump/ });
    expect(row).toHaveAttribute("href", "/equipment?category_id=cat-1&status=available_at_pool&source=demo");
    expect(within(row).getByText("3")).toBeInTheDocument();
    const items = screen.getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("Infusion Pump");
    expect(items[1]).toHaveTextContent("Monitor");
    expect(screen.getByRole("link", { name: /กลับไปภาพรวมระบบ/ })).toHaveAttribute("href", "/");
  });

  it("omits status/source params for all/all and shows uncategorized rows without a link", async () => {
    fetchCategoryBreakdown.mockResolvedValue({
      total: 3,
      items: [
        { category_id: "cat-1", category_name: "Infusion Pump", count: 2 },
        { category_id: null, category_name: null, count: 1 },
      ],
    });
    renderAt("/dashboard/breakdown?status=all&ownership=all");

    expect(screen.getByRole("heading", { name: "ทั้งหมด · ทั้งหมด" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("Infusion Pump")).toBeInTheDocument());
    expect(screen.getByRole("link", { name: /Infusion Pump/ })).toHaveAttribute("href", "/equipment?category_id=cat-1");
    expect(screen.getByText("ไม่ระบุชนิดเครื่อง").closest("a")).toBeNull();
  });
});
