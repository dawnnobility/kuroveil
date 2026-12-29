import type { EntryMeta } from "./types";

export const DAY_MS = 86_400_000;
export const BACKUP_FIRST_DAYS = 7;
export const BACKUP_REPEAT_DAYS = 30;
export const BACKUP_SNOOZE_DAYS = 7;
export const BACKUP_SNOOZE_MS = BACKUP_SNOOZE_DAYS * DAY_MS;

export function snoozeUntil(nowMs: number): number {
  return nowMs + BACKUP_SNOOZE_MS;
}

export function oldestEntryTimestamp(
  entries: readonly Pick<EntryMeta, "createdAt" | "updatedAt">[],
): number | null {
  if (entries.length === 0) return null;
  let oldest = Number.POSITIVE_INFINITY;
  for (const entry of entries) {
    const stamp = entry.createdAt ?? entry.updatedAt ?? 0;
    if (stamp < oldest) oldest = stamp;
  }
  return oldest;
}

export interface BackupReminderInput {
  entryCount: number;
  oldestEntryAt: number | null;
  lastBackupAt: number | null;
  backupSnoozeUntil: number | null;
  now: number;
}

export function shouldShowBackupReminder({
  entryCount,
  oldestEntryAt,
  lastBackupAt,
  backupSnoozeUntil,
  now,
}: BackupReminderInput): boolean {
  if (entryCount < 1) return false;
  if (now < (backupSnoozeUntil ?? 0)) return false;
  if (lastBackupAt === null) {
    const age = now - (oldestEntryAt ?? 0);
    return age >= BACKUP_FIRST_DAYS * DAY_MS;
  }
  const age = now - lastBackupAt;
  return age >= BACKUP_REPEAT_DAYS * DAY_MS;
}
