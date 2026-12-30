import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LaunchSplash, SPLASH_FADE_MS, SPLASH_HOLD_MS } from "./LaunchSplash";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  delete document.documentElement.dataset.splash;
  document.body.innerHTML = "";
});

function box(left: number, top: number, size: number): DOMRect {
  return {
    left,
    top,
    width: size,
    height: size,
    right: left + size,
    bottom: top + size,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

describe("LaunchSplash", () => {
  it("menampilkan segel yang digambar dengan teks status", () => {
    render(<LaunchSplash ready={false} reducedMotion={false} />);

    const splash = screen.getByTestId("splash-layar");
    expect(splash).toHaveAttribute("role", "status");
    expect(splash).toHaveAccessibleName("Membuka Kuroveil");
    expect(splash).toHaveAttribute("data-leaving", "false");
    expect(splash).toHaveAttribute("data-docking", "false");
    expect(splash.querySelectorAll(".kv-mark-arc")).toHaveLength(2);
    expect(splash.querySelector(".kv-mark-key")).not.toBeNull();
    expect(screen.queryByText(/Argon2id/i)).toBeNull();
    expect(splash.querySelector("svg[viewBox='0 0 60 12']")).not.toBeNull();
  });

  it("menahan animasi dua kali lebih lama sebelum mulai keluar", () => {
    expect(SPLASH_HOLD_MS).toBe(2000);
    expect(SPLASH_FADE_MS).toBe(640);
  });

  it("mendaratkan segel ke penanda BrandBar dan menyembunyikan segel tujuan", () => {
    vi.useFakeTimers();
    const anchor = document.createElement("div");
    anchor.setAttribute("data-kv-mark-anchor", "");
    document.body.appendChild(anchor);
    anchor.getBoundingClientRect = () => box(16, 12, 32);

    const original = HTMLElement.prototype.getBoundingClientRect;
    const spy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (this.classList.contains("kv-splash-seal")) {
          return box(196, 300, 128);
        }
        return original.call(this);
      });

    try {
      const { rerender } = render(
        <LaunchSplash ready={false} reducedMotion={false} />,
      );
      rerender(<LaunchSplash ready reducedMotion={false} />);
      act(() => {
        vi.advanceTimersByTime(SPLASH_HOLD_MS);
      });

      const splash = screen.getByTestId("splash-layar");
      expect(splash).toHaveAttribute("data-leaving", "true");
      expect(splash).toHaveAttribute("data-docking", "true");
      expect(splash.style.getPropertyValue("--kv-dock-x")).toBe("-228px");
      expect(splash.style.getPropertyValue("--kv-dock-y")).toBe("-336px");
      expect(splash.style.getPropertyValue("--kv-dock-scale")).toBe("0.25");
      expect(document.documentElement.dataset.splash).toBe("leaving");

      act(() => {
        vi.advanceTimersByTime(SPLASH_FADE_MS);
      });
      expect(screen.queryByTestId("splash-layar")).not.toBeInTheDocument();
      expect(document.documentElement.dataset.splash).toBeUndefined();
    } finally {
      spy.mockRestore();
    }
  });

  it("bertahan selama belum siap lalu pudar dan hilang setelah siap", () => {
    vi.useFakeTimers();
    const { rerender } = render(
      <LaunchSplash ready={false} reducedMotion={false} />,
    );

    act(() => {
      vi.advanceTimersByTime(SPLASH_HOLD_MS + SPLASH_FADE_MS + 500);
    });
    expect(screen.getByTestId("splash-layar")).toBeInTheDocument();

    rerender(<LaunchSplash ready reducedMotion={false} />);
    act(() => {
      vi.advanceTimersByTime(SPLASH_HOLD_MS - 1);
    });
    expect(screen.getByTestId("splash-layar")).toHaveAttribute(
      "data-leaving",
      "false",
    );

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByTestId("splash-layar")).toHaveAttribute(
      "data-leaving",
      "true",
    );

    act(() => {
      vi.advanceTimersByTime(SPLASH_FADE_MS);
    });
    expect(screen.queryByTestId("splash-layar")).not.toBeInTheDocument();
  });

  it("langsung hilang saat siap bila gerakan dikurangi", () => {
    const { rerender } = render(
      <LaunchSplash ready={false} reducedMotion />,
    );
    const splash = screen.getByTestId("splash-layar");
    expect(splash.querySelector(".kv-mark-arc")).toBeNull();
    expect(splash.querySelector(".kv-mark-frame")).toBeNull();

    rerender(<LaunchSplash ready reducedMotion />);
    expect(screen.queryByTestId("splash-layar")).not.toBeInTheDocument();
  });
});
