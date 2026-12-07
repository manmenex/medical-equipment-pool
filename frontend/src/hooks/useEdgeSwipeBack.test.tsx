import { fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isBackSwipe } from "@/lib/backNavigation";
import { useEdgeSwipeBack } from "@/hooks/useEdgeSwipeBack";

function Probe({ enabled = true, onBack }: { enabled?: boolean; onBack: () => void }) {
  useEdgeSwipeBack(enabled, onBack);
  return (
    <div>
      <div data-testid="plain">x</div>
      <input data-testid="input" />
      <div data-testid="scroller" style={{ overflowX: "auto" }}>
        y
      </div>
    </div>
  );
}

function swipe(target: Element, from: [number, number], to: [number, number]) {
  fireEvent.touchStart(target, { touches: [{ clientX: from[0], clientY: from[1] }] });
  fireEvent.touchEnd(target, { changedTouches: [{ clientX: to[0], clientY: to[1] }] });
}

function mockStandalone(on: boolean) {
  window.matchMedia = ((q: string) => ({ matches: on && q.includes("standalone") })) as unknown as typeof window.matchMedia;
}

beforeEach(() => mockStandalone(true));
afterEach(() => {
  document.body.innerHTML = "";
});

describe("isBackSwipe thresholds", () => {
  it("accepts edge, long, horizontal", () => expect(isBackSwipe({ x: 5, y: 100 }, { x: 100, y: 120 })).toBe(true));
  it("rejects start away from the edge", () => expect(isBackSwipe({ x: 40, y: 0 }, { x: 200, y: 0 })).toBe(false));
  it("rejects short swipes", () => expect(isBackSwipe({ x: 5, y: 0 }, { x: 60, y: 0 })).toBe(false));
  it("rejects mostly vertical", () => expect(isBackSwipe({ x: 5, y: 0 }, { x: 80, y: 90 })).toBe(false));
  it("rejects leftward", () => expect(isBackSwipe({ x: 5, y: 0 }, { x: -80, y: 0 })).toBe(false));
});

describe("useEdgeSwipeBack", () => {
  it("fires on a valid edge swipe", () => {
    const onBack = vi.fn();
    const { getByTestId } = render(<Probe onBack={onBack} />);
    swipe(getByTestId("plain"), [5, 100], [120, 110]);
    expect(onBack).toHaveBeenCalledTimes(1);
  });
  it("does nothing when not an installed PWA", () => {
    mockStandalone(false);
    const onBack = vi.fn();
    const { getByTestId } = render(<Probe onBack={onBack} />);
    swipe(getByTestId("plain"), [5, 100], [120, 100]);
    expect(onBack).not.toHaveBeenCalled();
  });
  it("does nothing when disabled", () => {
    const onBack = vi.fn();
    const { getByTestId } = render(<Probe enabled={false} onBack={onBack} />);
    swipe(getByTestId("plain"), [5, 100], [120, 100]);
    expect(onBack).not.toHaveBeenCalled();
  });
  it("ignores inputs", () => {
    const onBack = vi.fn();
    const { getByTestId } = render(<Probe onBack={onBack} />);
    swipe(getByTestId("input"), [5, 100], [120, 100]);
    expect(onBack).not.toHaveBeenCalled();
  });
  it("ignores horizontally scrollable elements", () => {
    const onBack = vi.fn();
    const { getByTestId } = render(<Probe onBack={onBack} />);
    const el = getByTestId("scroller");
    Object.defineProperty(el, "scrollWidth", { value: 500 });
    Object.defineProperty(el, "clientWidth", { value: 100 });
    swipe(el, [5, 100], [120, 100]);
    expect(onBack).not.toHaveBeenCalled();
  });
  it("ignores while a modal backdrop is open", () => {
    const onBack = vi.fn();
    const { getByTestId } = render(<Probe onBack={onBack} />);
    const m = document.createElement("div");
    m.setAttribute("data-modal-backdrop", "");
    document.body.appendChild(m);
    swipe(getByTestId("plain"), [5, 100], [120, 100]);
    expect(onBack).not.toHaveBeenCalled();
  });
  it("ignores while the camera feed is active", () => {
    const onBack = vi.fn();
    const { getByTestId } = render(<Probe onBack={onBack} />);
    document.body.appendChild(document.createElement("video"));
    swipe(getByTestId("plain"), [5, 100], [120, 100]);
    expect(onBack).not.toHaveBeenCalled();
  });
});
