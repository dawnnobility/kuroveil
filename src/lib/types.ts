export interface StatusView {
  hasVault: boolean;
  unlocked: boolean;
  biometricUnlock: boolean;
}

export interface UnlockResult {
  restoredFromBackup: boolean;
}

export interface EntryMeta {
  id: string;
  title: string;
  username: string;
  hasNotes: boolean;
  url: string;
  favorite: boolean;
  hasTotp: boolean;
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
  title: string;
  username: string;
  password: string;
  notes: string;
  url: string;
  favorite: boolean;
  totp: TotpChange;
}

export type EntryFilter = "all" | "favorite";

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
}

export interface PasswordOptions {
  length: number;
  lowercase: boolean;
  uppercase: boolean;
  digits: boolean;
  symbols: boolean;
}

export type SecretField = "password" | "notes";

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
  | "INVALID_BACKUP"
  | "TOO_MANY_ATTEMPTS"
  | "BACKUP_WRITE_FAILED"
  | "BACKUP_TARGET_NOT_EMPTY"
  | "BACKUP_READ_FAILED"
  | "INTERNAL";

export const PASSWORD_DEFAULTS: PasswordOptions = {
  length: 20,
  lowercase: true,
  uppercase: true,
  digits: true,
  symbols: true,
};
