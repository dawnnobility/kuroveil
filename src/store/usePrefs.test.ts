import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PASSWORD_DEFAULTS } from "../lib/types";
import {
  applyPrefs,
  defaultPrefs,
  PREFS_STORAGE_KEY,
  sanitizePrefs,
  sanitizePasswordOptions,
  usePrefs,
} from "./usePrefs";

// Fungsi bantu kecil agar tiap tes mulai dari keadaan bersih.
function reset() {
  usePrefs.getState().resetPrefs();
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
      generator: {
        mode: "password",
        options: PASSWORD_DEFAULTS,
        words: 6,
      },
    });
  });

  it("menyimpan tema, aksen, gerakan, dan bawaan generator", () => {
    const state = usePrefs.getState();
    state.setTheme("fajar");
    state.setAccent("nilam");
    state.setMotion("reduced");
    state.setGeneratorMode("passphrase");
    state.setGeneratorOptions({ ...PASSWORD_DEFAULTS, length: 32, symbols: false });
    state.setGeneratorWords(9);

    expect(usePrefs.getState()).toMatchObject({
      theme: "fajar",
      accent: "nilam",
      motion: "reduced",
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
    });
  });

  it("menolak nilai aksi yang tidak dikenal dan mempertahankan nilai lama", () => {
    const state = usePrefs.getState();
    state.setTheme("fajar");
    state.setTheme("neon" as never);
    state.setGeneratorWords(8);
    state.setGeneratorWords(100);
    expect(usePrefs.getState().theme).toBe("fajar");
    expect(usePrefs.getState().generator.words).toBe(8);
  });

  it("resetPrefs mengembalikan semua ke bawaan", () => {
    usePrefs.getState().setTheme("fajar");
    usePrefs.getState().setGeneratorWords(10);
    usePrefs.getState().resetPrefs();
    expect(usePrefs.getState()).toMatchObject(defaultPrefs());
  });

  it("rehydrate menyaring data tersimpan yang rusak", async () => {
    localStorage.setItem(
      PREFS_STORAGE_KEY,
      JSON.stringify({
        state: {
          theme: "neon",
          accent: "ungu",
          motion: "lambat",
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
      generator: {
        mode: "password",
        options: { ...PASSWORD_DEFAULTS, digits: false },
        words: 6,
      },
    });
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
    });

    expect(
      sanitizePrefs({
        generator: { options: { length: 32, lowercase: "ya" } },
      }).generator.options,
    ).toEqual({ ...PASSWORD_DEFAULTS, length: 32 });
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
  });

  it("mengikuti perubahan preferensi lewat store", () => {
    usePrefs.getState().setTheme("fajar");
    usePrefs.getState().setAccent("delima");
    usePrefs.getState().setMotion("reduced");
    const root = document.documentElement;
    expect(root.dataset.theme).toBe("fajar");
    expect(root.dataset.accent).toBe("delima");
    expect(root.dataset.motion).toBe("reduced");
  });
});
