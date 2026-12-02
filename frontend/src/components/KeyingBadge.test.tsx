import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { KeyingBadge } from "@/components/KeyingBadge";

describe("KeyingBadge (D34)", () => {
  it("renders nothing without a badge", () => {
    const { container } = render(<KeyingBadge badge={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("keyed shows the N Smart reference", () => {
    render(<KeyingBadge badge={{ status: "keyed", nsmart_ref: "RSV-1" }} />);
    expect(screen.getByText("คีย์ N Smart แล้ว (RSV-1)")).toBeInTheDocument();
  });

  it("shows the cancelled warning next to a live badge when a superseded event was keyed", () => {
    render(<KeyingBadge badge={{ status: "pending", superseded_keyed: true }} />);
    expect(screen.getByText("รอคีย์")).toBeInTheDocument();
    expect(screen.getByTestId("keying-badge-superseded")).toHaveTextContent("ถูกยกเลิก – ตรวจ N Smart");
  });

  it("pending, failed/manual and cancelled labels", () => {
    render(
      <>
        <KeyingBadge badge={{ status: "pending" }} label="เบิก" />
        <KeyingBadge badge={{ status: "failed", message: "timeout" }} label="รับคืน" />
        <KeyingBadge badge={{ status: "manual" }} />
        <KeyingBadge badge={{ status: "cancelled" }} />
      </>,
    );
    expect(screen.getByText("เบิก: รอคีย์")).toBeInTheDocument();
    expect(screen.getByText("รับคืน: ต้องคีย์เอง: timeout")).toBeInTheDocument();
    expect(screen.getByText("ต้องคีย์เอง")).toBeInTheDocument();
    expect(screen.getByText("ถูกยกเลิก – ตรวจ N Smart")).toBeInTheDocument();
  });
});
