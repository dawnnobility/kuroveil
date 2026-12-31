export interface StatusView {
  hasVault: boolean;
  unlocked: boolean;
  biometricUnlock: boolean;
}

export interface UnlockResult {
  restoredFromBackup: boolean;
}

export type EntryKind = "login" | "card" | "note";

export interface CardFields {
  holder: string;
  number: string;
  expiry: string;
  securityCode: string;
}

export interface PasswordHistoryItem {
  password: string;
  replacedAt: number;
}

export interface EntryMeta {
  id: string;
  kind: EntryKind;
  title: string;
  username: string;
  hasNotes: boolean;
  url: string;
  favorite: boolean;
  hasTotp: boolean;
  tags: string[];
  historyCount: number;
  createdAt: number | null;
  updatedAt: number | null;
}

export type TotpAlgorithm = "SHA1" | "SHA256" | "SHA512";

export type TotpDigits = 6 | 8;

export interface TotpInput {
  secret: string;
  algorithm: TotpAlgorithm;
  digits: TotpDigits;
  period: number;
}

export type TotpChange =
  | { action: "keep" }
  | { action: "remove" }
  | { action: "set"; value: TotpInput };

export interface TotpView {
  code: string;
  secondsRemaining: number;
}

export interface EntryInput {
  id: string | null;
  kind: EntryKind;
  title: string;
  username: string;
  password: string;
  notes: string;
  url: string;
  favorite: boolean;
  totp: TotpChange;
  tags: string[];
  card: CardFields | null;
}

export type EntryFilter = "all" | "favorite" | { tag: string };

export type EntrySort = "titleAsc" | "titleDesc" | "updatedDesc";

export interface VaultSettings {
  idleLockMs: number;
  backgroundGraceMs: number;
}

export interface HealthIssue {
  id: string;
  title: string;
}

export interface HealthReport {
  total: number;
  weak: HealthIssue[];
  reused: HealthIssue[];
  stale: HealthIssue[];
  no2fa: HealthIssue[];
}

export interface PasswordOptions {
  length: number;
  lowercase: boolean;
  uppercase: boolean;
  digits: boolean;
  symbols: boolean;
}

export type SecretField =
  | "password"
  | "notes"
  | "cardNumber"
  | "cardExpiry"
  | "cardSecurityCode"
  | "cardHolder";

export interface BackupCheck {
  entries: number;
  schema: number;
  sameVault: boolean;
}

export type RestoreMode = "replace" | "merge";

export type RestoreOutcome =
  | { mode: "replace"; status: StatusView }
  | {
      mode: "merge";
      added: number;
      updated: number;
      unchanged: number;
      removed: number;
    };

export interface ImportPreview {
  token: string;
  totalRows: number;
  importable: number;
  duplicates: number;
  skipped: number;
  totpSkipped: number;
}

export interface ImportResult {
  imported: number;
  skippedDuplicates: number;
}

export interface AutofillStatus {
  available: boolean;
  enabled: boolean;
}

export interface SyncStatusView {
  active: boolean;
  revision: number | null;
  dirty: boolean;
  lastSyncedAt: number | null;
  pendingKey: boolean;
  needsWrapChoice: boolean;
}

export type SyncFlowResult =
  | { kind: "done"; changed: boolean; syncStatus: SyncStatusView }
  | { kind: "needPassword"; syncStatus: SyncStatusView }
  | {
      kind: "needWrapChoice";
      localWrapHash: string;
      cloudWrapHash: string;
      syncStatus: SyncStatusView;
    };

export type ErrorCode =
  | "INVALID_CREDENTIALS"
  | "LOCKED"
  | "VERIFICATION_REQUIRED"
  | "ALREADY_EXISTS"
  | "NOT_FOUND"
  | "ENTRY_NOT_FOUND"
  | "INVALID_ENTRY"
  | "INVALID_MASTER_PASSWORD"
  | "UNSUPPORTED_KDF"
  | "BIOMETRIC_FAILED"
  | "BIOMETRIC_NOT_ENABLED"
  | "CLIPBOARD_FAILED"
  | "STORAGE_FAILED"
  | "STORAGE_CONFLICT"
  | "UNSUPPORTED"
  | "INVALID_BACKUP"
  | "TOO_MANY_ATTEMPTS"
  | "BACKUP_WRITE_FAILED"
  | "BACKUP_TARGET_NOT_EMPTY"
  | "BACKUP_READ_FAILED"
  | "IMPORT_READ_FAILED"
  | "IMPORT_TOO_LARGE"
  | "IMPORT_UNSUPPORTED"
  | "IMPORT_EMPTY"
  | "IMPORT_SESSION_EXPIRED"
  | "SITE_OPEN_FAILED"
  | "AUTOFILL_SETTINGS_FAILED"
  | "UNSUPPORTED_SCHEMA"
  | "SYNC_CODE_INVALID"
  | "SYNC_UNAUTHORIZED"
  | "SYNC_OFFLINE"
  | "SYNC_REJECTED"
  | "SYNC_BUSY"
  | "SYNC_CONFLICT"
  | "SYNC_CLOUD_UNREADABLE"
  | "SYNC_CLOUD_MISMATCH"
  | "SYNC_ACTIVE"
  | "MASTER_PASSWORD_CONFLICT"
  | "INTERNAL";

export const PASSWORD_DEFAULTS: PasswordOptions = {
  length: 20,
  lowercase: true,
  uppercase: true,
  digits: true,
  symbols: true,
};
