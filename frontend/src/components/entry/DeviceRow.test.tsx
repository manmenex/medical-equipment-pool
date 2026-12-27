import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { DeviceRow } from "@/components/entry/DeviceRow";

describe("DeviceRow", () => {
  it("renders a button row with bcm, name, summary and the chevron", async () => {
    const onClick = vi.fn();
    render(<DeviceRow bcm="BCM1" name="Pump" summary={<span>⚠ เสีย</span>} warn ariaLabel="แก้ไข BCM1" onClick={onClick} />);
    const btn = screen.getByRole("button", { name: "แก้ไข BCM1" });
    expect(btn).toHaveTextContent("BCM1");
    expect(btn).toHaveTextContent("Pump");
    expect(btn).toHaveTextContent("⚠ เสีย");
    expect(btn).toHaveTextContent("›");
    expect(btn.className).toContain("border-amber-500/60");
    await userEvent.setup().click(btn);
    expect(onClick).toHaveBeenCalledWith(btn);
  });

  it("renders a static row (with the same chevron) when there is no onClick", () => {
    render(<DeviceRow bcm="BCM2" name="Vent" source="demo" summary={<button type="button">ยกเลิก</button>} />);
    expect(screen.getByTestId("source-badge")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "ยกเลิก" })).toBeInTheDocument();
    expect(screen.getByText("BCM2").parentElement).toHaveTextContent("›");
  });
});
