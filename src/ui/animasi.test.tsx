import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { BrandMark } from "./BrandMark";
import { VaultDial } from "./VaultDial";

afterEach(cleanup);

describe("gerak tetap Kuroveil", () => {
  it("BrandMark hanya membawa dua jalur kilau saat sheen aktif", () => {
    const { container, rerender } = render(<BrandMark anchor />);
    expect(container.querySelectorAll(".kv-mark-sheen")).toHaveLength(0);

    rerender(<BrandMark anchor sheen />);

    expect(container.querySelectorAll(".kv-mark-sheen")).toHaveLength(2);
    expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("roda kombinasi punya cincin luar, cincin dalam tiga lozenge, dan penunjuk tetap", () => {
    const { container } = render(<VaultDial />);
    const svg = screen.getByTestId("roda-kombinasi");

    expect(svg).toHaveAttribute("aria-hidden", "true");
    expect(svg).toHaveAttribute("focusable", "false");
    expect(container.querySelectorAll(".kv-dial-outer")).toHaveLength(1);
    expect(container.querySelectorAll(".kv-dial-inner")).toHaveLength(1);
    expect(container.querySelectorAll(".kv-dial-inner path")).toHaveLength(3);
    expect(container.querySelector(".kv-dial-pointer")).not.toBeNull();
  });
});
