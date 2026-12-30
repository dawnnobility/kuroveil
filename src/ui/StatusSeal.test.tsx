import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { BrandBar } from "./BrandBar";
import { StatusSeal } from "./StatusSeal";

afterEach(cleanup);

describe("StatusSeal", () => {
  it("menampilkan pelat dengan segel utuh saat terkunci", () => {
    const { container } = render(
      <StatusSeal status="Terkunci" tone="locked" />,
    );
    const plate = screen.getByTestId("segel-status");
    expect(plate).toHaveAttribute("data-tone", "locked");
    expect(plate).toHaveTextContent("Terkunci");
    expect(container.querySelector("svg")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(container.querySelectorAll("svg circle")).toHaveLength(3);
    expect(container.querySelector(".kv-status-spin")).toBeNull();
  });

  it("membelah cincin luar saat brankas terbuka", () => {
    const { container } = render(<StatusSeal status="Terbuka" tone="open" />);
    expect(screen.getByTestId("segel-status")).toHaveAttribute(
      "data-tone",
      "open",
    );
    expect(container.querySelectorAll("svg path")).toHaveLength(3);
    expect(container.querySelectorAll("svg circle")).toHaveLength(2);
    expect(container.querySelector(".kv-status-spin")).toBeNull();
  });

  it("memutar busur luar saat masih bersiap", () => {
    const { container } = render(
      <StatusSeal status="Persiapan" tone="starting" />,
    );
    expect(screen.getByTestId("segel-status")).toHaveAttribute(
      "data-tone",
      "starting",
    );
    expect(container.querySelector(".kv-status-spin")).not.toBeNull();
  });

  it("tampil di bilah merek dengan status dari layar", () => {
    render(<BrandBar status="Terbuka" tone="open" />);
    expect(screen.getByTestId("segel-status")).toHaveTextContent("Terbuka");
  });
});
