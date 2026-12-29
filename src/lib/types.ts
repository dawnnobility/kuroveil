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
}

export interface EntryInput {
  id: string | null;
  title: string;
  username: string;
  password: string;
  notes: string;
  url: string;
  favorite: boolean;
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
  | "INTERNAL";

export const PASSWORD_DEFAULTS: PasswordOptions = {
  length: 20,
  lowercase: true,
  uppercase: true,
  digits: true,
  symbols: true,
};
