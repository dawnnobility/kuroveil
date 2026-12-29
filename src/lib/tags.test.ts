import { describe, expect, it } from "vitest";
import type { EntryMeta } from "./types";
import { normalizeTag, tagKey, tagMatches, uniqueTags } from "./tags";

function entry(tags: string[]): Pick<EntryMeta, "tags"> {
  return { tags };
}

describe("tags", () => {
  it("normalizeTag memangkas spasi di tepi", () => {
    expect(normalizeTag("  kerja  ")).toBe("kerja");
    expect(normalizeTag("Kerja Tim")).toBe("Kerja Tim");
    expect(normalizeTag("   ")).toBe("");
  });

  it("tagKey memangkas spasi dan mengecilkan huruf", () => {
    expect(tagKey("  Kerja ")).toBe("kerja");
    expect(tagKey("BANK")).toBe("bank");
  });

  it("uniqueTags menggabungkan tag, membuang duplikat tanpa peduli huruf, ejaan pertama menang, urut lowercase", () => {
    const entries = [
      entry(["Kerja", "Bank"]),
      entry([]),
      entry(["kerja", " Pribadi "]),
      entry(["BANK", "kerja"]),
    ];

    expect(uniqueTags(entries)).toEqual(["Bank", "Kerja", "Pribadi"]);
  });

  it("uniqueTags mengabaikan entri tanpa tag dan tag kosong", () => {
    expect(uniqueTags([entry([]), entry([])])).toEqual([]);
    expect(uniqueTags([entry(["  ", "Belanja"]), entry(["  "])])).toEqual([
      "Belanja",
    ]);
  });

  it("tagMatches mencocokkan trim dan huruf besar/kecil", () => {
    expect(tagMatches("kerja", "kerja")).toBe(true);
    expect(tagMatches(" Kerja ", "kerja")).toBe(true);
    expect(tagMatches("BANK", "bank")).toBe(true);
    expect(tagMatches("bank", "BANK")).toBe(true);
    expect(tagMatches("bank", "kerja")).toBe(false);
    expect(tagMatches("", "kerja")).toBe(false);
    expect(tagMatches("kerja", "  ")).toBe(false);
  });
});
