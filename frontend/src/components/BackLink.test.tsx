import { fireEvent, render, screen } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { BackLink } from "@/components/BackLink";
import { backFallbackPath } from "@/lib/backNavigation";

function Where() {
  return (
    <div>
      <div data-testid="where">{useLocation().pathname}</div>
      <Link to="/equipment/abc">go</Link>
    </div>
  );
}
function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <BackLink />
      <Routes>
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("BackLink visibility", () => {
  it.each(["/", "/equipment", "/borrow", "/return", "/monitor", "/standby-summary", "/reports", "/settings"])(
    "is hidden on top-level %s",
    (p) => {
      renderAt(p);
      expect(screen.queryByText(/กลับ/)).toBeNull();
    },
  );
  it.each([
    "/equipment/abc",
    "/reports/outstanding",
    "/imports/new",
    "/reconciliation/1",
    "/cutover-readiness/1",
    "/sync-review",
    "/admin",
    "/change-password",
    "/dashboard/breakdown",
  ])("is shown on sub-page %s", (p) => {
    renderAt(p);
    expect(screen.getByText(/กลับ/)).toBeTruthy();
  });
});

describe("BackLink behaviour", () => {
  it("falls back to the parent without in-app history", () => {
    renderAt("/equipment/abc");
    fireEvent.click(screen.getByText(/กลับ/));
    expect(screen.getByTestId("where").textContent).toBe("/equipment");
  });
  it("goes back in history after in-app navigation", () => {
    renderAt("/reports/outstanding");
    fireEvent.click(screen.getByText("go")); // now at /equipment/abc with a real key
    expect(screen.getByTestId("where").textContent).toBe("/equipment/abc");
    fireEvent.click(screen.getByText(/กลับ/));
    expect(screen.getByTestId("where").textContent).toBe("/reports/outstanding");
  });
  it("maps parents", () => {
    expect(backFallbackPath("/reports/x")).toBe("/reports");
    expect(backFallbackPath("/imports/new")).toBe("/imports");
    expect(backFallbackPath("/imports")).toBe("/settings");
    expect(backFallbackPath("/")).toBeNull();
  });
});
