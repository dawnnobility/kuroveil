import { describe, expect, it } from "vitest";
import { passwordStrength } from "./passwordStrength";

describe("passwordStrength", () => {
  it("mengembalikan skor 0 untuk sandi kosong", () => {
    expect(passwordStrength("")).toEqual({ score: 0, label: "Belum diisi" });
  });

  it("menilai sandi pendek dan berulang sebagai lemah", () => {
    expect(passwordStrength("rahasia").score).toBe(1);
    expect(passwordStrength("aaaaaaaaaaaaaaaaaaaaaaaa").score).toBe(1);
    expect(passwordStrength("abababababababababab").score).toBe(1);
  });

  it("menilai sandi sedang sebagai cukup", () => {
    expect(passwordStrength("rahasia1234").label).toBe("Cukup");
  });

  it("menilai sandi panjang dengan variasi sebagai kuat atau sangat kuat", () => {
    expect(passwordStrength("Rahasia1234!").label).toBe("Kuat");
    expect(passwordStrength("Aa1!Aa1!Aa1!Aa1!Aa1!").label).toBe("Sangat kuat");
  });

  it("menghargai aksara non-Latin sebagai tambahan keragaman", () => {
    expect(passwordStrength("日本語のぱすわーど").score).toBeGreaterThanOrEqual(2);
  });
});
