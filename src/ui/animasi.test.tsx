import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultPrefs, usePrefs } from "../store/usePrefs";
import { useVault } from "../store/useVault";
import { AutoLockRing } from "./AutoLockRing";
import { BrandBar } from "./BrandBar";
import { BrandMark } from "./BrandMark";
import { Fleuron } from "./ornaments";
import { VaultDial } from "./VaultDial";

beforeEach(() => {
  useVault.setState({ idleLockMs: null, lastActivityAt: 0 });
  usePrefs.setState(defaultPrefs());
});

afterEach(() => {
  cleanup();
  useVault.setState({ idleLockMs: null, lastActivityAt: 0 });
  usePrefs.setState(defaultPrefs());
});

describe("gerak tetap Kuroveil", () => {
  it("BrandMark hanya membawa dua jalur kilau saat sheen aktif", () => {
    const { container, rerender } = render(<BrandMark anchor />);
    expect(container.querySelectorAll(".kv-mark-sheen")).toHaveLength(0);

    rerender(<BrandMark anchor sheen />);

    expect(container.querySelectorAll(".kv-mark-sheen")).toHaveLength(2);
    expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("Fleuron bernapas menandai enam bagian dengan dua tingkat tunda", () => {
    const { container, rerender } = render(<Fleuron />);
    expect(container.querySelectorAll(".kv-fl-part")).toHaveLength(0);

    rerender(<Fleuron breathe />);

    expect(container.querySelectorAll(".kv-fl-part")).toHaveLength(6);
    expect(container.querySelectorAll(".kv-fl-mid")).toHaveLength(2);
    expect(container.querySelectorAll(".kv-fl-edge")).toHaveLength(2);
  });

  it("cincin kunci otomatis mengisi durasi dari setelan dan mulai ulang saat aktivitas", () => {
    const { rerender } = render(
      <AutoLockRing idleLockMs={60_000} lastActivityAt={1_000} />,
    );
    const first = screen.getByTestId("kuras-kunci");
    const firstHead = screen.getByTestId("titik-kunci");
    expect(first).toHaveClass("kv-lock-ring");
    expect(firstHead).toHaveClass("kv-lock-head");
    expect(
      screen.getByTestId("cincin-kunci").style.getPropertyValue("--kv-lock-ms"),
    ).toBe("60000ms");
    expect(screen.getByTestId("cincin-kunci")).toHaveAttribute(
      "aria-hidden",
      "true",
    );

    rerender(<AutoLockRing idleLockMs={60_000} lastActivityAt={2_000} />);

    expect(screen.getByTestId("kuras-kunci")).not.toBe(first);
    expect(screen.getByTestId("titik-kunci")).not.toBe(firstHead);
  });

  it("BrandBar memasang cincin hanya saat terbuka dan setelan sudah terbaca", () => {
    useVault.setState({ idleLockMs: 120_000, lastActivityAt: 5_000 });
    render(<BrandBar status="Terbuka" tone="open" />);
    expect(screen.getByTestId("cincin-kunci")).toBeInTheDocument();
    cleanup();

    render(<BrandBar status="Terkunci" tone="locked" />);
    expect(screen.queryByTestId("cincin-kunci")).not.toBeInTheDocument();
    cleanup();

    useVault.setState({ idleLockMs: null });
    render(<BrandBar status="Persiapan" tone="starting" />);
    expect(screen.queryByTestId("cincin-kunci")).not.toBeInTheDocument();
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
