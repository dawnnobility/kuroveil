import { createElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { VeilBackdrop, veilPanelMotion } from "./VeilBackdrop";

afterEach(() => {
  cleanup();
});

describe("VeilBackdrop", () => {
  it("merender enam panel dan menandai tirai terbuka", () => {
    render(createElement(VeilBackdrop, { open: true }));

    const root = screen.getByTestId("veil-backdrop");
    expect(root).toHaveAttribute("data-open", "true");
    expect(root).toHaveAttribute("aria-hidden", "true");
    expect(document.querySelectorAll("[data-panel]")).toHaveLength(6);
  });

  it("menandai tirai tertutup saat open false", () => {
    render(createElement(VeilBackdrop, { open: false }));

    expect(screen.getByTestId("veil-backdrop")).toHaveAttribute("data-open", "false");
    expect(document.querySelectorAll("[data-panel]")).toHaveLength(6);
  });

  it("memindahkan skew ke elemen dalam sehingga motion.div hanya memegang tata letak", () => {
    render(createElement(VeilBackdrop, { open: false }));

    const panels = Array.from(document.querySelectorAll<HTMLElement>("[data-panel]"));
    expect(panels).toHaveLength(6);
    panels.forEach((panel, index) => {
      expect(panel.className).not.toContain("skew-x-");
      expect(panel.className).toContain("min-w-0");
      expect(panel.className).toContain("flex-1");
      expect(panel.className).toContain("origin-top");

      const inner = panel.firstElementChild as HTMLElement | null;
      expect(inner).not.toBeNull();
      expect(inner?.className).toContain("h-full");
      expect(inner?.className).toContain("w-full");
      expect(inner?.className).toContain(
        index % 2 === 0 ? "border-kv-steel" : "border-kv-fog/25",
      );
      expect(inner?.className).toContain(
        index % 2 === 0 ? "skew-x-[0.8deg]" : "skew-x-[-0.8deg]",
      );
      expect(inner?.className).toContain("bg-gradient-to-b");
    });
  });

  it("veilPanelMotion saat tertutup mengembalikan panel ke posisi semula", () => {
    const motion = veilPanelMotion(false, false, 0);

    expect(motion.animate.y).toBe("0%");
    expect(motion.animate).toEqual({ y: "0%", scaleY: 1 });
    expect(motion.transition).toEqual({
      duration: 0.45,
      ease: [0.22, 1, 0.36, 1],
      delay: 0,
    });
  });

  it("veilPanelMotion saat terbuka menggeser dan menyusut dengan stagger", () => {
    const motion = veilPanelMotion(true, false, 2);

    expect(motion.animate.y).toBe("-104%");
    expect(motion.animate.scaleY).toBe(0.72);
    expect(motion.transition.duration).toBe(0.7);
    expect(motion.transition.ease).toEqual([0.22, 1, 0.36, 1]);
    expect(motion.transition.delay).toBe(0.08);
  });

  it("veilPanelMotion reduced motion hanya mengubah opacity tanpa delay", () => {
    const open = veilPanelMotion(true, true, 2);

    expect(open.animate).toEqual({ opacity: 1 });
    expect(open.animate).not.toHaveProperty("y");
    expect(open.animate).not.toHaveProperty("scaleY");
    expect(open.transition).toEqual({ duration: 0.3, ease: "linear", delay: 0 });

    const closed = veilPanelMotion(false, true, 2);

    expect(closed.animate).toEqual({ opacity: 0.35 });
    expect(closed.transition.delay).toBe(0);
  });
});
