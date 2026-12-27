import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ENTRY_ACCENT, PageTitle } from "@/components/entry/PageTitle";

describe("PageTitle colour identity", () => {
  it("Borrow is blue and Return is green, with a dark-theme variant and an icon", () => {
    const { rerender } = render(<PageTitle accent="borrow">เบิกจ่ายเครื่องมือ</PageTitle>);
    let t = screen.getByTestId("page-title");
    expect(t).toHaveAttribute("data-accent", "borrow");
    expect(t.className).toMatch(/text-blue-700/);
    expect(t.className).toMatch(/dark:text-blue-300/);
    expect(t.querySelector("svg")).not.toBeNull();
    rerender(<PageTitle accent="return">รับคืนเครื่องมือ</PageTitle>);
    t = screen.getByTestId("page-title");
    expect(t.className).toMatch(/text-green-700/);
    expect(t.className).toMatch(/dark:text-green-300/);
    for (const k of ["border", "button"] as const) {
      expect(ENTRY_ACCENT.borrow[k]).toMatch(/blue/);
      expect(ENTRY_ACCENT.return[k]).toMatch(/green/);
    }
  });
});
