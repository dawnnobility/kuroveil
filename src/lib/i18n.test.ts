import { describe, expect, it } from "vitest";
import { getMessages, LANGUAGES, translate } from "./i18n";

function shape(value: unknown): unknown {
  if (typeof value === "function") return "function";
  if (Array.isArray(value)) return value.map(shape);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, shape((value as Record<string, unknown>)[key])]),
    );
  }
  return typeof value;
}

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

  it("struktur kunci id dan en sama", () => {
    expect(shape(getMessages("en"))).toEqual(shape(getMessages("id")));
  });

  it("menyediakan 7 kode galat baru di kedua bahasa", () => {
    const id = getMessages("id").errors;
    const en = getMessages("en").errors;
    expect(id.IMPORT_READ_FAILED).toBe("Gagal membaca berkas impor.");
    expect(id.IMPORT_TOO_LARGE).toBe(
      "Berkas impor terlalu besar; maksimal 4 MiB dan 2.000 baris.",
    );
    expect(id.IMPORT_UNSUPPORTED).toBe("Format berkas impor tidak didukung.");
    expect(id.IMPORT_EMPTY).toBe("Berkas impor kosong.");
    expect(id.IMPORT_SESSION_EXPIRED).toBe(
      "Sesi impor sudah berakhir. Pilih ulang berkas.",
    );
    expect(id.SITE_OPEN_FAILED).toBe("Tidak bisa membuka situs.");
    expect(id.AUTOFILL_SETTINGS_FAILED).toBe(
      "Tidak bisa membuka pengaturan isi otomatis.",
    );
    for (const code of [
      "IMPORT_READ_FAILED",
      "IMPORT_TOO_LARGE",
      "IMPORT_UNSUPPORTED",
      "IMPORT_EMPTY",
      "IMPORT_SESSION_EXPIRED",
      "SITE_OPEN_FAILED",
      "AUTOFILL_SETTINGS_FAILED",
    ] as const) {
      expect(en[code].length).toBeGreaterThan(0);
      expect(en[code]).not.toBe(id[code]);
    }
  });

  it("menyediakan pesan validasi baru persis tabel desain", () => {
    const id = getMessages("id").errors;
    const en = getMessages("en").errors;
    expect(id.tag).toBe(
      "Tag maks. 10 buah; tiap tag 1–24 karakter tanpa karakter kontrol.",
    );
    expect(id.cardHolder).toBe(
      "Nama pemegang kartu wajib diisi (1–120 karakter) tanpa karakter kontrol.",
    );
    expect(id.cardNumber).toBe("Nomor kartu harus 12–19 digit angka.");
    expect(id.cardExpiry).toBe(
      "Masa berlaku kartu harus berformat MM/YY yang valid.",
    );
    expect(id.cardSecurityCode).toBe(
      "Kode keamanan kartu harus 3–4 digit angka.",
    );
    expect(id.noteRequired).toBe(
      "Catatan wajib diisi untuk entri catatan.",
    );
    for (const key of [
      "tag",
      "cardHolder",
      "cardNumber",
      "cardExpiry",
      "cardSecurityCode",
      "noteRequired",
    ] as const) {
      expect(en[key].length).toBeGreaterThan(0);
      expect(en[key]).not.toBe(id[key]);
    }
  });

  it("menerjemahkan pesan galat dan validasi baru ke bahasa Inggris", () => {
    expect(translate("Gagal membaca berkas impor.", "en")).toBe(
      "Failed to read the import file.",
    );
    expect(translate("Tidak bisa membuka situs.", "en")).toBe(
      "Could not open the site.",
    );
    expect(translate("Nomor kartu harus 12–19 digit angka.", "en")).toBe(
      "Card number must be 12–19 digits.",
    );
    expect(
      translate("Field ini tidak dipakai oleh jenis entri tersebut.", "en"),
    ).toBe("This field is not used by this entry type.");
  });

  it("menyediakan kunci UI alur harian dengan nilai terkunci di kedua bahasa", () => {
    const id = getMessages("id");
    const en = getMessages("en");

    expect(id.kinds).toEqual({ login: "Login", card: "Kartu", note: "Catatan" });
    expect(en.kinds).toEqual({ login: "Login", card: "Card", note: "Note" });
    expect(id.health.no2fa).toBe("Tanpa 2FA");
    expect(typeof en.health.no2fa).toBe("string");
    expect(id.settings.autofillLegend).toBe("Isi otomatis");
    expect(id.settings.autofillActive).toBe("Aktif");
    expect(id.settings.autofillInactive).toBe("Belum diaktifkan");
    expect(id.settings.autofillUnavailable).toBe("Tidak tersedia");
    expect(id.settings.autofillOpenSettings).toBe(
      "Buka pengaturan isi otomatis",
    );
    expect(id.settings.importButton).toBe("Impor dari berkas");
    expect(id.settings.verifyBackup).toBe("Uji cadangan");
    expect(id.backup.restoreModeReplace).toBe("Ganti seluruh brankas");
    expect(id.backup.restoreModeMerge).toBe("Gabung dengan brankas ini");
    expect(id.backup.fromSameVault).toBe("Dari brankas ini.");
    expect(id.backup.fromOtherVault).toBe("Dari brankas lain.");
    expect(id.vault.backupNow).toBe("Ekspor sekarang");
    expect(id.vault.backupLater).toBe("Nanti saja");
    expect(id.entryForm.otpauthUnderstand).toBe("Mengerti");
    expect(id.entryForm.otpauthParse).toBe("Uraikan tautan");
    expect(id.entry.copiedSecret.length).toBeGreaterThan(0);
    expect(en.entry.copiedSecret.length).toBeGreaterThan(0);
    expect(id.tags.label.length).toBeGreaterThan(0);
    expect(id.tags.limit(10)).toContain("10");
    expect(en.tags.limit(10)).toContain("10");
    expect(id.tags.removeAria("bank")).toContain("bank");
    expect(id.import.title.length).toBeGreaterThan(0);
    expect(id.import.submit).toBe("Impor");
    expect(id.backup.mergeAdded(2)).toContain("ditambah");
    expect(id.backup.mergeUpdated(1)).toContain("diperbarui");
    expect(id.backup.mergeUnchanged(3)).toContain("tetap");
    expect(id.backup.mergeRemoved(4)).toBe(
      "4 entri dihapus mengikuti cadangan",
    );
    expect(en.backup.mergeRemoved(1)).toBe(
      "1 entry removed to match the backup",
    );
    expect(en.backup.mergeRemoved(2)).toBe(
      "2 entries removed to match the backup",
    );
    expect(id.toasts.backupMerged(2, 1, 3)).toBe(
      "Cadangan digabung: 2 ditambah, 1 diperbarui, 3 tetap.",
    );
    expect(en.toasts.backupMerged(2, 1, 3)).toBe(
      "Backup merged: 2 added, 1 updated, 3 unchanged.",
    );
    expect(typeof en.toasts.imported).toBe("function");
    expect(en.toasts.imported(2, 1)).toContain("2");
  });
});
