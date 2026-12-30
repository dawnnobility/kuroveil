import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BACKUP_SNOOZE_MS } from "../lib/backupReminder";
import { PASSWORD_DEFAULTS } from "../lib/types";
import {
  ACCENTS,
  applyPrefs,
  defaultPrefs,
  isEntryFilter,
  PREFS_STORAGE_KEY,
  sanitizePrefs,
  sanitizePasswordOptions,
  THEMES,
  usePrefs,
} from "./usePrefs";

// Fungsi bantu kecil agar tiap tes mulai dari keadaan bersih.
function reset() {
  usePrefs.getState().resetPrefs();
  usePrefs.setState({ lastBackupAt: null, backupSnoozeUntil: null });
  localStorage.clear();
  const root = document.documentElement;
  delete root.dataset.theme;
  delete root.dataset.accent;
  delete root.dataset.motion;
  document
    .querySelectorAll('meta[name="theme-color"]')
    .forEach((node) => node.remove());
}

beforeEach(() => {
  reset();
});

afterEach(() => {
  vi.restoreAllMocks();
  reset();
});

describe("usePrefs", () => {
  it("menggunakan preferensi bawaan yang menjaga perilaku lama", () => {
    expect(defaultPrefs()).toEqual({
      theme: "malam",
      accent: "emas",
      motion: "system",
      language: "id",
      entryFilter: "all",
      entrySort: "titleAsc",
      generator: {
        mode: "password",
        options: PASSWORD_DEFAULTS,
        words: 6,
      },
      lastBackupAt: null,
      backupSnoozeUntil: null,
    });
  });

  it("menyimpan tema, aksen, gerakan, bahasa, dan bawaan generator", () => {
    const state = usePrefs.getState();
    state.setTheme("fajar");
    state.setAccent("nilam");
    state.setMotion("reduced");
    state.setLanguage("en");
    state.setGeneratorMode("passphrase");
    state.setGeneratorOptions({ ...PASSWORD_DEFAULTS, length: 32, symbols: false });
    state.setGeneratorWords(9);

    expect(usePrefs.getState()).toMatchObject({
      theme: "fajar",
      accent: "nilam",
      motion: "reduced",
      language: "en",
      generator: {
        mode: "passphrase",
        options: { ...PASSWORD_DEFAULTS, length: 32, symbols: false },
        words: 9,
      },
    });

    const stored = JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) ?? "{}");
    expect(stored.state).toMatchObject({
      theme: "fajar",
      accent: "nilam",
      motion: "reduced",
      language: "en",
    });
    expect(document.documentElement.lang).toBe("en");
  });

  it("menolak nilai aksi yang tidak dikenal dan mempertahankan nilai lama", () => {
    const state = usePrefs.getState();
    state.setTheme("fajar");
    state.setTheme("neon" as never);
    state.setLanguage("en");
    state.setLanguage("fr" as never);
    state.setGeneratorWords(8);
    state.setGeneratorWords(100);
    expect(usePrefs.getState().theme).toBe("fajar");
    expect(usePrefs.getState().language).toBe("en");
    expect(usePrefs.getState().generator.words).toBe(8);
  });

  it("resetPrefs mengembalikan semua ke bawaan", () => {
    usePrefs.getState().setTheme("fajar");
    usePrefs.getState().setLanguage("en");
    usePrefs.getState().setGeneratorWords(10);
    usePrefs.getState().resetPrefs();
    expect(usePrefs.getState()).toMatchObject(defaultPrefs());
    expect(document.documentElement.lang).toBe("id");
  });

  it("rehydrate menyaring data tersimpan yang rusak", async () => {
    localStorage.setItem(
      PREFS_STORAGE_KEY,
      JSON.stringify({
        state: {
          theme: "neon",
          accent: "ungu",
          motion: "lambat",
          language: "klingon",
          generator: {
            mode: "acak",
            options: { length: 999, lowercase: "ya", digits: false },
            words: 50,
          },
        },
        version: 1,
      }),
    );
    await usePrefs.persist.rehydrate();

    expect(usePrefs.getState()).toMatchObject({
      theme: "malam",
      accent: "emas",
      motion: "system",
      language: "id",
      generator: {
        mode: "password",
        options: { ...PASSWORD_DEFAULTS, digits: false },
        words: 6,
      },
      lastBackupAt: null,
      backupSnoozeUntil: null,
    });
  });

  it("mengembalikan filter tag yang valid dan menolak yang tidak valid", () => {
    const state = usePrefs.getState();
    state.setEntryFilter({ tag: "  kerja  " });
    expect(usePrefs.getState().entryFilter).toEqual({ tag: "kerja" });
    state.setEntryFilter("favorite");
    expect(usePrefs.getState().entryFilter).toBe("favorite");
    state.setEntryFilter({ tag: "   " } as never);
    state.setEntryFilter({ tag: "x".repeat(25) } as never);
    state.setEntryFilter("lain" as never);
    expect(usePrefs.getState().entryFilter).toBe("favorite");
  });

  it("menyimpan preferensi lama favorite dan filter tag", () => {
    expect(sanitizePrefs({ entryFilter: "favorite" }).entryFilter).toBe(
      "favorite",
    );
    expect(
      sanitizePrefs({ entryFilter: { tag: "kerja" } }).entryFilter,
    ).toEqual({ tag: "kerja" });
    expect(
      sanitizePrefs({ entryFilter: { tag: "  kerja  " } }).entryFilter,
    ).toEqual({ tag: "kerja" });
  });

  it("mengembalikan filter tidak dikenal atau tidak valid ke all", () => {
    for (const value of [
      "unknown",
      null,
      42,
      ["kerja"],
      {},
      { tag: "" },
      { tag: "  " },
      { tag: 1 },
      { tag: "x".repeat(25) },
      { tag: "ke\u0007rja" },
    ]) {
      expect(sanitizePrefs({ entryFilter: value }).entryFilter).toBe("all");
    }
    expect(
      sanitizePrefs({ entryFilter: { tag: "x".repeat(24) } }).entryFilter,
    ).toEqual({ tag: "x".repeat(24) });
  });

  it("menyimpan cap waktu cadangan dan membersihkan nilai tidak sah", () => {
    expect(
      sanitizePrefs({
        lastBackupAt: 0,
        backupSnoozeUntil: 1_700_000_000_000,
      }),
    ).toMatchObject({
      lastBackupAt: 0,
      backupSnoozeUntil: 1_700_000_000_000,
    });
    for (const value of [
      -1,
      1.5,
      "1000",
      null,
      undefined,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ]) {
      const prefs = sanitizePrefs({
        lastBackupAt: value,
        backupSnoozeUntil: value,
      });
      expect(prefs.lastBackupAt).toBeNull();
      expect(prefs.backupSnoozeUntil).toBeNull();
    }
  });

  it("markBackupExported mengisi lastBackupAt dan mengosongkan tunda", () => {
    usePrefs.getState().snoozeBackupReminder(5_000);
    expect(usePrefs.getState().backupSnoozeUntil).toBe(5_000 + BACKUP_SNOOZE_MS);
    usePrefs.getState().markBackupExported(1_000);
    expect(usePrefs.getState().lastBackupAt).toBe(1_000);
    expect(usePrefs.getState().backupSnoozeUntil).toBeNull();

    const stored = JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) ?? "{}");
    expect(stored.state).toMatchObject({
      lastBackupAt: 1_000,
      backupSnoozeUntil: null,
    });
  });

  it("snoozeBackupReminder menunda 7 hari dari waktu sekarang", () => {
    usePrefs.getState().snoozeBackupReminder(123_456);
    expect(usePrefs.getState().backupSnoozeUntil).toBe(
      123_456 + 7 * 86_400_000,
    );
    const stored = JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) ?? "{}");
    expect(stored.state).toMatchObject({
      lastBackupAt: null,
      backupSnoozeUntil: 123_456 + 7 * 86_400_000,
    });
  });

  it("resetPrefs mempertahankan dua cap waktu cadangan", () => {
    usePrefs.getState().markBackupExported(2_000);
    usePrefs.getState().snoozeBackupReminder(3_000);
    const snoozedUntil = 3_000 + BACKUP_SNOOZE_MS;
    usePrefs.getState().setTheme("fajar");
    usePrefs.getState().setEntryFilter({ tag: "kerja" });
    usePrefs.getState().resetPrefs();
    const state = usePrefs.getState();
    expect(state.theme).toBe("malam");
    expect(state.entryFilter).toBe("all");
    expect(state.lastBackupAt).toBe(2_000);
    expect(state.backupSnoozeUntil).toBe(snoozedUntil);
  });
});

describe("isEntryFilter", () => {
  it("menerima all, favorite, dan objek tag valid", () => {
    expect(isEntryFilter("all")).toBe(true);
    expect(isEntryFilter("favorite")).toBe(true);
    expect(isEntryFilter({ tag: "kerja" })).toBe(true);
    expect(isEntryFilter({ tag: "  kerja  " })).toBe(true);
    expect(isEntryFilter({ tag: "x".repeat(24) })).toBe(true);
  });

  it("menolak bentuk lain", () => {
    for (const value of [
      "tag",
      "",
      null,
      undefined,
      1,
      [],
      {},
      { tag: "" },
      { tag: "   " },
      { tag: 1 },
      { tag: "x".repeat(25) },
      { tag: "ke\u0007rja" },
      { tag: "a\nb" },
    ]) {
      expect(isEntryFilter(value)).toBe(false);
    }
  });
});

describe("sanitizePrefs", () => {
  it("mengembalikan bawaan untuk masukan bukan objek", () => {
    expect(sanitizePrefs(null)).toEqual(defaultPrefs());
    expect(sanitizePrefs("rusak")).toEqual(defaultPrefs());
    expect(sanitizePasswordOptions(undefined)).toEqual(PASSWORD_DEFAULTS);
  });

  it("menerima kombinasi valid dan mempertahankan field valid di dalam objek rusak", () => {
    expect(
      sanitizePrefs({
        theme: "fajar",
        accent: "delima",
        motion: "full",
        language: "en",
        generator: {
          mode: "passphrase",
          options: {
            length: 24,
            lowercase: true,
            uppercase: false,
            digits: true,
            symbols: false,
          },
          words: 12,
        },
      }),
    ).toEqual({
      theme: "fajar",
      accent: "delima",
      motion: "full",
      language: "en",
      entryFilter: "all",
      entrySort: "titleAsc",
      generator: {
        mode: "passphrase",
        options: {
          length: 24,
          lowercase: true,
          uppercase: false,
          digits: true,
          symbols: false,
        },
        words: 12,
      },
      lastBackupAt: null,
      backupSnoozeUntil: null,
    });

    expect(
      sanitizePrefs({
        generator: { options: { length: 32, lowercase: "ya" } },
      }).generator.options,
    ).toEqual({ ...PASSWORD_DEFAULTS, length: 32 });
    expect(sanitizePrefs({ language: "jp" }).language).toBe("id");
    expect(sanitizePrefs({ language: "en" }).language).toBe("en");
  });

  it("membatasi panjang dan jumlah kata ke rentang yang diizinkan atau kembali ke bawaan", () => {
    expect(
      sanitizePasswordOptions({ length: 11 }).length,
    ).toBe(PASSWORD_DEFAULTS.length);
    expect(sanitizePasswordOptions({ length: 12 }).length).toBe(12);
    expect(sanitizePasswordOptions({ length: 128 }).length).toBe(128);
    expect(sanitizePasswordOptions({ length: 129 }).length).toBe(
      PASSWORD_DEFAULTS.length,
    );
    expect(
      sanitizePasswordOptions({ length: 20.5 }).length,
    ).toBe(PASSWORD_DEFAULTS.length);
    expect(
      sanitizePrefs({ generator: { words: 3 } }).generator.words,
    ).toBe(6);
    expect(
      sanitizePrefs({ generator: { words: 4 } }).generator.words,
    ).toBe(4);
    expect(
      sanitizePrefs({ generator: { words: 12 } }).generator.words,
    ).toBe(12);
    expect(
      sanitizePrefs({ generator: { words: 13 } }).generator.words,
    ).toBe(6);
  });
});

describe("applyPrefs", () => {
  it("menulis tema, aksen, dan gerakan ke elemen html", () => {
    applyPrefs({ theme: "fajar", accent: "zamrud", motion: "full" });
    const root = document.documentElement;
    expect(root.dataset.theme).toBe("fajar");
    expect(root.dataset.accent).toBe("zamrud");
    expect(root.dataset.motion).toBe("full");
  });

  it("mengikuti prefers-reduced-motion saat gerakan sistem", () => {
    applyPrefs({ theme: "malam", accent: "emas", motion: "system" }, true);
    expect(document.documentElement.dataset.motion).toBe("reduced");
    applyPrefs({ theme: "malam", accent: "emas", motion: "system" }, false);
    expect(document.documentElement.dataset.motion).toBe("full");
    applyPrefs({ theme: "malam", accent: "emas", motion: "reduced" }, false);
    expect(document.documentElement.dataset.motion).toBe("reduced");
    applyPrefs({ theme: "malam", accent: "emas", motion: "full" }, true);
    expect(document.documentElement.dataset.motion).toBe("full");
  });

  it("memperbarui meta theme-color sesuai tema", () => {
    const meta = document.createElement("meta");
    meta.name = "theme-color";
    document.head.appendChild(meta);

    applyPrefs({ theme: "malam", accent: "emas", motion: "full" });
    expect(meta.getAttribute("content")).toBe("#0C1714");

    applyPrefs({ theme: "fajar", accent: "emas", motion: "full" });
    expect(meta.getAttribute("content")).toBe("#E6DBC5");

    applyPrefs({ theme: "tinta", accent: "kecubung", motion: "full" });
    expect(meta.getAttribute("content")).toBe("#0B1220");

    applyPrefs({ theme: "kabut", accent: "perak", motion: "full" });
    expect(meta.getAttribute("content")).toBe("#D9DFE4");
  });

  it("menerima dua tema dan empat aksen tambahan", () => {
    expect(THEMES).toEqual(["malam", "tinta", "fajar", "kabut"]);
    expect(ACCENTS).toEqual([
      "emas",
      "zamrud",
      "nilam",
      "delima",
      "kecubung",
      "pirus",
      "koral",
      "perak",
    ]);

    const state = usePrefs.getState();
    state.setTheme("tinta");
    state.setAccent("kecubung");
    expect(usePrefs.getState().theme).toBe("tinta");
    expect(usePrefs.getState().accent).toBe("kecubung");
    expect(document.documentElement.dataset.theme).toBe("tinta");
    expect(document.documentElement.dataset.accent).toBe("kecubung");

    applyPrefs({ theme: "kabut", accent: "koral", motion: "full" });
    expect(document.documentElement.dataset.theme).toBe("kabut");
    expect(document.documentElement.dataset.accent).toBe("koral");
  });

  it("mengikuti perubahan preferensi lewat store", () => {
    usePrefs.getState().setTheme("fajar");
    usePrefs.getState().setAccent("delima");
    usePrefs.getState().setMotion("reduced");
    usePrefs.getState().setLanguage("en");
    const root = document.documentElement;
    expect(root.dataset.theme).toBe("fajar");
    expect(root.dataset.accent).toBe("delima");
    expect(root.dataset.motion).toBe("reduced");
    expect(root.lang).toBe("en");
  });
});
