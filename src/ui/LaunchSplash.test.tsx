import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LaunchSplash, SPLASH_FADE_MS, SPLASH_HOLD_MS } from "./LaunchSplash";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("LaunchSplash", () => {
  it("menampilkan segel yang digambar dengan teks status", () => {
    render(<LaunchSplash ready={false} reducedMotion={false} />);

    const splash = screen.getByTestId("splash-layar");
    expect(splash).toHaveAttribute("role", "status");
    expect(splash).toHaveAccessibleName("Membuka Kuroveil");
    expect(splash).toHaveAttribute("data-leaving", "false");
    expect(splash.querySelectorAll(".kv-mark-arc")).toHaveLength(2);
    expect(splash.querySelector(".kv-mark-key")).not.toBeNull();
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
