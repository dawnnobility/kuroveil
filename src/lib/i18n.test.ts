import { describe, expect, it } from "vitest";
import { getMessages, LANGUAGES, translate } from "./i18n";

describe("i18n", () => {
  it("menyediakan bahasa Indonesia dan Inggris", () => {
    expect(LANGUAGES).toEqual(["id", "en"]);
  });

  it("mengembalikan kamus sesuai bahasa", () => {
    expect(getMessages("id").settings.title).toBe("Pengaturan");
    expect(getMessages("en").settings.title).toBe("Settings");
    expect(getMessages("id").lock.submit).toBe("Buka brankas");
    expect(getMessages("en").lock.submit).toBe("Unlock vault");
  });

  it("menyesuaikan bentuk jamak di bahasa Inggris", () => {
    expect(getMessages("en").vault.entryCount(1)).toBe("1 entry");
    expect(getMessages("en").vault.entryCount(3)).toBe("3 entries");
    expect(getMessages("en").vault.resultCount(1)).toBe("1 result");
    expect(getMessages("id").vault.entryCount(3)).toBe("3 entri");
    expect(getMessages("en").firstRun.charCount(1)).toBe("1 character");
    expect(getMessages("en").firstRun.charCount(12)).toBe("12 characters");
  });

  it("menerjemahkan pesan backend yang dikenal ke bahasa Inggris", () => {
    expect(
      translate("Kata sandi induk salah atau berkas rusak.", "en"),
    ).toBe("Incorrect master password or corrupted file.");
    expect(translate("Entri dihapus.", "en")).toBe("Entry deleted.");
    expect(
      translate("Judul wajib diisi (1–120 karakter) tanpa karakter kontrol.", "en"),
    ).toBe("Title is required (1–120 characters) with no control characters.");
  });

  it("membiarkan pesan tak dikenal dan bahasa Indonesia apa adanya", () => {
    expect(translate("Pesan lain.", "en")).toBe("Pesan lain.");
    expect(translate("Kata sandi induk salah atau berkas rusak.", "id")).toBe(
      "Kata sandi induk salah atau berkas rusak.",
    );
  });
});
