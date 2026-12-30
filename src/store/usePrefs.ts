import { useEffect, useState } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import {
  PASSPHRASE_WORDS_MAX,
  PASSPHRASE_WORDS_MIN,
  PASSWORD_LEN_MAX,
  PASSWORD_LEN_MIN,
  TAG_MAX_CHARS,
} from "../lib/constants";
import { snoozeUntil } from "../lib/backupReminder";
import { LANGUAGES, type Language } from "../lib/i18n";
import {
  PASSWORD_DEFAULTS,
  type EntryFilter,
  type EntrySort,
  type PasswordOptions,
} from "../lib/types";

export const THEMES = ["malam", "tinta", "fajar", "kabut"] as const;
export type ThemePref = (typeof THEMES)[number];

export const ACCENTS = [
  "emas",
  "zamrud",
  "nilam",
  "delima",
  "kecubung",
  "pirus",
  "koral",
  "perak",
] as const;
export type AccentPref = (typeof ACCENTS)[number];

export const MOTIONS = ["system", "full", "reduced"] as const;
export type MotionPref = (typeof MOTIONS)[number];

export const GENERATOR_MODES = ["password", "passphrase"] as const;
export type GeneratorMode = (typeof GENERATOR_MODES)[number];

export const ENTRY_FILTERS = ["all", "favorite"] as const;
export const ENTRY_SORTS = ["titleAsc", "titleDesc", "updatedDesc"] as const;

export interface GeneratorPrefs {
  mode: GeneratorMode;
  options: PasswordOptions;
  words: number;
}

export interface PrefsData {
  theme: ThemePref;
  accent: AccentPref;
  motion: MotionPref;
  language: Language;
  entryFilter: EntryFilter;
  entrySort: EntrySort;
  generator: GeneratorPrefs;
  lastBackupAt: number | null;
  backupSnoozeUntil: number | null;
}

export interface PrefsState extends PrefsData {
  setTheme: (theme: ThemePref) => void;
  setAccent: (accent: AccentPref) => void;
  setMotion: (motion: MotionPref) => void;
  setLanguage: (language: Language) => void;
  setEntryFilter: (filter: EntryFilter) => void;
  setEntrySort: (sort: EntrySort) => void;
  setGeneratorMode: (mode: GeneratorMode) => void;
  setGeneratorOptions: (options: PasswordOptions) => void;
  setGeneratorWords: (words: number) => void;
  markBackupExported: (nowMs: number) => void;
  snoozeBackupReminder: (nowMs: number) => void;
  resetPrefs: () => void;
}

export const PREFS_STORAGE_KEY = "kuroveil-prefs";

const DEFAULT_WORDS = 6;

const THEME_COLORS: Record<ThemePref, string> = {
  malam: "#0C1714",
  tinta: "#0B1220",
  fajar: "#E6DBC5",
  kabut: "#D9DFE4",
};

function pick<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

function pickNumber(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max
    ? value
    : fallback;
}

function pickBool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

const CONTROL_CHAR = /[\u0000-\u001F\u007F-\u009F]/;

export function isEntryFilter(value: unknown): value is EntryFilter {
  if (value === "all" || value === "favorite") return true;
  if (typeof value !== "object" || value === null) return false;
  const tag = (value as { tag?: unknown }).tag;
  if (typeof tag !== "string") return false;
  const trimmed = tag.trim();
  const length = [...trimmed].length;
  return (
    length >= 1 && length <= TAG_MAX_CHARS && !CONTROL_CHAR.test(trimmed)
  );
}

function sanitizeEntryFilter(value: unknown): EntryFilter {
  if (!isEntryFilter(value)) return "all";
  return typeof value === "string" ? value : { tag: value.tag.trim() };
}

function pickTimestamp(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : null;
}

export function sanitizePasswordOptions(raw: unknown): PasswordOptions {
  const record = asRecord(raw);
  return {
    length: pickNumber(
      record.length,
      PASSWORD_LEN_MIN,
      PASSWORD_LEN_MAX,
      PASSWORD_DEFAULTS.length,
    ),
    lowercase: pickBool(record.lowercase, PASSWORD_DEFAULTS.lowercase),
    uppercase: pickBool(record.uppercase, PASSWORD_DEFAULTS.uppercase),
    digits: pickBool(record.digits, PASSWORD_DEFAULTS.digits),
    symbols: pickBool(record.symbols, PASSWORD_DEFAULTS.symbols),
  };
}

export function sanitizePrefs(raw: unknown): PrefsData {
  const record = asRecord(raw);
  const generator = asRecord(record.generator);
  return {
    theme: pick(record.theme, THEMES, "malam"),
    accent: pick(record.accent, ACCENTS, "emas"),
    motion: pick(record.motion, MOTIONS, "system"),
    language: pick(record.language, LANGUAGES, "id"),
    entryFilter: sanitizeEntryFilter(record.entryFilter),
    entrySort: pick(record.entrySort, ENTRY_SORTS, "titleAsc"),
    generator: {
      mode: pick(generator.mode, GENERATOR_MODES, "password"),
      options: sanitizePasswordOptions(generator.options),
      words: pickNumber(
        generator.words,
        PASSPHRASE_WORDS_MIN,
        PASSPHRASE_WORDS_MAX,
        DEFAULT_WORDS,
      ),
    },
    lastBackupAt: pickTimestamp(record.lastBackupAt),
    backupSnoozeUntil: pickTimestamp(record.backupSnoozeUntil),
  };
}

export function defaultPrefs(): PrefsData {
  return sanitizePrefs(null);
}

export function systemPrefersReducedMotion(): boolean {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function resolveMotion(
  motion: MotionPref,
  systemReduced = systemPrefersReducedMotion(),
): boolean {
  if (motion === "reduced") return true;
  if (motion === "full") return false;
  return systemReduced;
}

export function applyPrefs(
  prefs: Pick<PrefsData, "theme" | "accent" | "motion"> & {
    language?: Language;
  },
  systemReduced: boolean = systemPrefersReducedMotion(),
): void {
  if (typeof document === "undefined") return;
  const theme = pick(prefs.theme, THEMES, "malam");
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.dataset.accent = pick(prefs.accent, ACCENTS, "emas");
  root.dataset.motion = resolveMotion(prefs.motion, systemReduced)
    ? "reduced"
    : "full";
  root.lang = pick(prefs.language, LANGUAGES, "id");
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", THEME_COLORS[theme]);
  }
}

export const usePrefs = create<PrefsState>()(
  persist(
    (set) => ({
      ...defaultPrefs(),
      setTheme: (theme) => {
        if (THEMES.includes(theme)) set({ theme });
      },
      setAccent: (accent) => {
        if (ACCENTS.includes(accent)) set({ accent });
      },
      setMotion: (motion) => {
        if (MOTIONS.includes(motion)) set({ motion });
      },
      setLanguage: (language) => {
        if (LANGUAGES.includes(language)) set({ language });
      },
      setEntryFilter: (filter) => {
        if (!isEntryFilter(filter)) return;
        set({
          entryFilter:
            typeof filter === "string" ? filter : { tag: filter.tag.trim() },
        });
      },
      setEntrySort: (sort) => {
        if (ENTRY_SORTS.includes(sort)) set({ entrySort: sort });
      },
      setGeneratorMode: (mode) => {
        if (GENERATOR_MODES.includes(mode)) {
          set((state) => ({
            generator: { ...state.generator, mode },
          }));
        }
      },
      setGeneratorOptions: (options) =>
        set((state) => ({
          generator: {
            ...state.generator,
            options: sanitizePasswordOptions(options),
          },
        })),
      setGeneratorWords: (words) =>
        set((state) => ({
          generator: {
            ...state.generator,
            words: pickNumber(
              words,
              PASSPHRASE_WORDS_MIN,
              PASSPHRASE_WORDS_MAX,
              state.generator.words,
            ),
          },
        })),
      markBackupExported: (nowMs) =>
        set({ lastBackupAt: nowMs, backupSnoozeUntil: null }),
      snoozeBackupReminder: (nowMs) =>
        set({ backupSnoozeUntil: snoozeUntil(nowMs) }),
      resetPrefs: () =>
        set((state) => ({
          ...defaultPrefs(),
          lastBackupAt: state.lastBackupAt,
          backupSnoozeUntil: state.backupSnoozeUntil,
        })),
    }),
    {
      name: PREFS_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        theme: state.theme,
        accent: state.accent,
        motion: state.motion,
        language: state.language,
        entryFilter: state.entryFilter,
        entrySort: state.entrySort,
        generator: state.generator,
        lastBackupAt: state.lastBackupAt,
        backupSnoozeUntil: state.backupSnoozeUntil,
      }),
      merge: (persisted, current) => ({
        ...current,
        ...sanitizePrefs(persisted),
      }),
    },
  ),
);

// Terapkan ke <html> saat modul dimuat dan setiap preferensi berubah.
export function syncDocumentPrefs(systemReduced?: boolean): void {
  applyPrefs(usePrefs.getState(), systemReduced);
}

usePrefs.subscribe((state) => applyPrefs(state));
syncDocumentPrefs();

export function useMotionReduced(): boolean {
  const motion = usePrefs((state) => state.motion);
  const [systemReduced, setSystemReduced] = useState(
    systemPrefersReducedMotion,
  );

  useEffect(() => {
    if (
      motion !== "system" ||
      typeof window.matchMedia !== "function"
    ) {
      return;
    }
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => {
      setSystemReduced(query.matches);
      applyPrefs(usePrefs.getState(), query.matches);
    };
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, [motion]);

  return resolveMotion(motion, systemReduced);
}
