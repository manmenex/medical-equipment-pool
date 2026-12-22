import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ErrorBoundary } from "@/components/ErrorBoundary";

function Boom(): never {
  throw new Error("secret detail");
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

it("shows a reload button without the error detail, and recovers on another page", () => {
  const { rerender } = render(
    <ErrorBoundary resetKey="/a">
      <Boom />
    </ErrorBoundary>,
  );
  expect(screen.getByRole("alert")).toHaveTextContent("เปิดหน้านี้ไม่สำเร็จ");
  expect(screen.getByRole("button", { name: "โหลดใหม่" })).toBeInTheDocument();
  expect(screen.queryByText(/secret detail/)).not.toBeInTheDocument();
  rerender(
    <ErrorBoundary resetKey="/b">
      <p>ok</p>
    </ErrorBoundary>,
  );
  expect(screen.getByText("ok")).toBeInTheDocument();
});
