import { describe, expect, it } from "vitest";
import {
  BACKUP_FIRST_DAYS,
  BACKUP_REPEAT_DAYS,
  BACKUP_SNOOZE_DAYS,
  BACKUP_SNOOZE_MS,
  DAY_MS,
  oldestEntryTimestamp,
  shouldShowBackupReminder,
  snoozeUntil,
} from "./backupReminder";

const NOW = 1_800_000_000_000;

function input(
  overrides: Partial<Parameters<typeof shouldShowBackupReminder>[0]> = {},
) {
  return {
    entryCount: 1,
    oldestEntryAt: NOW - BACKUP_FIRST_DAYS * DAY_MS,
    lastBackupAt: null,
    backupSnoozeUntil: null,
    now: NOW,
    ...overrides,
  };
}

describe("konstanta pengingat cadangan", () => {
  it("memakai 7, 30, dan 7 hari", () => {
    expect(DAY_MS).toBe(86_400_000);
    expect(BACKUP_FIRST_DAYS).toBe(7);
    expect(BACKUP_REPEAT_DAYS).toBe(30);
    expect(BACKUP_SNOOZE_DAYS).toBe(7);
    expect(BACKUP_SNOOZE_MS).toBe(7 * DAY_MS);
    expect(snoozeUntil(NOW)).toBe(NOW + 7 * DAY_MS);
  });
});

describe("oldestEntryTimestamp", () => {
  it("null bila daftar kosong", () => {
    expect(oldestEntryTimestamp([])).toBeNull();
  });

  it("memilih minimum createdAt ?? updatedAt ?? 0", () => {
    expect(
      oldestEntryTimestamp([
        { createdAt: 500, updatedAt: 900 },
        { createdAt: 300, updatedAt: 100 },
        { createdAt: null, updatedAt: 700 },
        { createdAt: null, updatedAt: null },
      ]),
    ).toBe(0);
    expect(
      oldestEntryTimestamp([
        { createdAt: 500, updatedAt: 900 },
        { createdAt: 300, updatedAt: 100 },
        { createdAt: null, updatedAt: 700 },
      ]),
    ).toBe(300);
    expect(oldestEntryTimestamp([{ createdAt: null, updatedAt: null }])).toBe(
      0,
    );
  });
});

describe("shouldShowBackupReminder", () => {
  it("false bila belum ada entri", () => {
    expect(shouldShowBackupReminder(input({ entryCount: 0 }))).toBe(false);
  });

  it("tampil tepat 7 hari sejak entri tertua bila belum pernah ekspor", () => {
    expect(
      shouldShowBackupReminder(input({ oldestEntryAt: NOW - 7 * DAY_MS + 1 })),
    ).toBe(false);
    expect(
      shouldShowBackupReminder(input({ oldestEntryAt: NOW - 7 * DAY_MS })),
    ).toBe(true);
  });

  it("entri tertua 0 atau null dianggap cukup tua", () => {
    expect(shouldShowBackupReminder(input({ oldestEntryAt: 0 }))).toBe(true);
    expect(shouldShowBackupReminder(input({ oldestEntryAt: null }))).toBe(true);
  });

  it("setelah ekspor memakai ambang 30 hari dan mengabaikan umur entri", () => {
    expect(
      shouldShowBackupReminder(
        input({
          oldestEntryAt: 0,
          lastBackupAt: NOW - 30 * DAY_MS + 1,
        }),
      ),
    ).toBe(false);
    expect(
      shouldShowBackupReminder(
        input({
          oldestEntryAt: 0,
          lastBackupAt: NOW - 30 * DAY_MS,
        }),
      ),
    ).toBe(true);
  });

  it("tunda 7 hari menyembunyikan sampai waktunya lewat", () => {
    expect(
      shouldShowBackupReminder(input({ backupSnoozeUntil: NOW + 1 })),
    ).toBe(false);
    expect(shouldShowBackupReminder(input({ backupSnoozeUntil: NOW }))).toBe(
      true,
    );
    expect(
      shouldShowBackupReminder(input({ backupSnoozeUntil: NOW - 1 })),
    ).toBe(true);
  });

  it("jam mundur tidak menampilkan pengingat", () => {
    expect(
      shouldShowBackupReminder(
        input({
          oldestEntryAt: 0,
          lastBackupAt: NOW + 1,
        }),
      ),
    ).toBe(false);
    expect(
      shouldShowBackupReminder(input({ oldestEntryAt: NOW + 1 })),
    ).toBe(false);
  });
});
