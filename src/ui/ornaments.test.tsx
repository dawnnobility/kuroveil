import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DossierStamp, Fleuron, WaxSeal } from "./ornaments";

afterEach(cleanup);

describe("ornaments", () => {
  it("menyembunyikan ornamen murni dari pembaca layar", () => {
    const { container } = render(
      <>
        <Fleuron />
        <WaxSeal />
      </>,
    );
    const svgs = container.querySelectorAll("svg");
    expect(svgs).toHaveLength(2);
    for (const svg of svgs) {
      expect(svg).toHaveAttribute("aria-hidden", "true");
      expect(svg).toHaveAttribute("focusable", "false");
    }
  });

  it("menampilkan cap kertas sebagai teks yang tetap terbaca", () => {
    render(<DossierStamp testId="cap-uji">Terenkripsi</DossierStamp>);
    const stamp = screen.getByTestId("cap-uji");
    expect(stamp).toHaveTextContent("Terenkripsi");
    expect(stamp).toHaveClass("kv-stamp");
    expect(stamp).not.toHaveAttribute("aria-hidden");
  });
});
