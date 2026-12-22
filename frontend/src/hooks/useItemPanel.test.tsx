import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useItemPanel } from "@/hooks/useItemPanel";

function List() {
  const { editing, toggle } = useItemPanel();
  return (
    <ul>
      {["a", "b"].map((id) => (
        <li key={id}>
          <button type="button" aria-expanded={editing === id} onClick={(e) => toggle(id, e.currentTarget)}>
            {id}
          </button>
          {editing === id && <div data-testid={`panel-${id}`} />}
        </li>
      ))}
    </ul>
  );
}

describe("useItemPanel", () => {
  afterEach(() => vi.restoreAllMocks());

  it("opens on tap, folds on the second tap, and keeps one panel open", () => {
    render(<List />);
    const [a, b] = screen.getAllByRole("button");
    fireEvent.click(a);
    expect(screen.getByTestId("panel-a")).toBeInTheDocument();
    fireEvent.click(b);
    expect(screen.queryByTestId("panel-a")).not.toBeInTheDocument();
    expect(screen.getByTestId("panel-b")).toBeInTheDocument();
    fireEvent.click(b);
    expect(screen.queryByTestId("panel-b")).not.toBeInTheDocument();
  });

  it("scrolls by the distance the tapped row moved when the panel above folds", () => {
    const page = document.createElement("div");
    page.scrollTop = 500;
    Object.defineProperty(document, "scrollingElement", { configurable: true, value: page });
    render(<List />);
    const [a, b] = screen.getAllByRole("button");
    fireEvent.click(a);
    // Row b sits at 400 while panel a (200 high) is open, and at 200 once it folds.
    vi.spyOn(b, "getBoundingClientRect").mockImplementation(
      () => ({ top: screen.queryByTestId("panel-a") ? 400 : 200 }) as DOMRect,
    );
    fireEvent.click(b);
    expect(page.scrollTop).toBe(300);
    Reflect.deleteProperty(document, "scrollingElement");
  });
});
