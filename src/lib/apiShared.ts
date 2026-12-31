import type { Capabilities } from "../worker/protocol";
import type { Language } from "./i18n";
import type {
  AutofillStatus,
  BackupCheck,
  EntryFilter,
  EntryInput,
  EntryMeta,
  EntrySort,
  ErrorCode,
  HealthReport,
  ImportPreview,
  ImportResult,
  PasswordHistoryItem,
  PasswordOptions,
  RestoreMode,
  RestoreOutcome,
  SecretField,
  StatusView,
  SyncFlowResult,
  SyncStatusView,
  TotpInput,
  TotpView,
  UnlockResult,
  VaultSettings,
} from "./types";

export type { Capabilities };

/** True hanya pada build web; build Tauri tidak pernah memakai Web Locks. */
export function isWebPlatform(): boolean {
  return typeof __KUROVEIL_WEB__ !== "undefined" && __KUROVEIL_WEB__;
}

export const KNOWN_ERROR_CODES: ReadonlySet<string> = new Set<ErrorCode>([
  "INVALID_CREDENTIALS",
  "LOCKED",
  "VERIFICATION_REQUIRED",
  "ALREADY_EXISTS",
  "NOT_FOUND",
  "ENTRY_NOT_FOUND",
  "INVALID_ENTRY",
  "INVALID_MASTER_PASSWORD",
  "UNSUPPORTED_KDF",
  "BIOMETRIC_FAILED",
  "BIOMETRIC_NOT_ENABLED",
  "CLIPBOARD_FAILED",
  "STORAGE_FAILED",
  "STORAGE_CONFLICT",
  "INVALID_BACKUP",
  "TOO_MANY_ATTEMPTS",
  "BACKUP_WRITE_FAILED",
  "BACKUP_TARGET_NOT_EMPTY",
  "BACKUP_READ_FAILED",
  "IMPORT_READ_FAILED",
  "IMPORT_TOO_LARGE",
  "IMPORT_UNSUPPORTED",
  "IMPORT_EMPTY",
  "IMPORT_SESSION_EXPIRED",
  "SITE_OPEN_FAILED",
  "AUTOFILL_SETTINGS_FAILED",
  "UNSUPPORTED",
  "UNSUPPORTED_SCHEMA",
  "SYNC_CODE_INVALID",
  "SYNC_UNAUTHORIZED",
  "SYNC_OFFLINE",
  "SYNC_REJECTED",
  "SYNC_BUSY",
  "SYNC_CONFLICT",
  "SYNC_CLOUD_UNREADABLE",
  "SYNC_CLOUD_MISMATCH",
  "SYNC_ACTIVE",
  "MASTER_PASSWORD_CONFLICT",
  "INTERNAL",
]);

const GENERIC_MESSAGE = "Terjadi kesalahan internal.";

export class ApiError extends Error {
  readonly code: ErrorCode | "UNKNOWN";
  readonly retryAfterSeconds: number | null;

  constructor(
    code: ErrorCode | "UNKNOWN",
    message: string,
    retryAfterSeconds: number | null = null,
  ) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function unsupportedError(): ApiError {
  return new ApiError(
    "UNSUPPORTED",
    "Fitur ini hanya tersedia di aplikasi Android.",
  );
}

export function isKnownCode(code: unknown): code is ErrorCode {
  return typeof code === "string" && KNOWN_ERROR_CODES.has(code);
}

export function normalizeError(err: unknown): ApiError {
  if (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    "message" in err
  ) {
    const { code, message, retryAfterSeconds } = err as {
      code: unknown;
      message: unknown;
      retryAfterSeconds?: unknown;
    };
    if (isKnownCode(code) && typeof message === "string") {
      const retry =
        code === "TOO_MANY_ATTEMPTS" &&
        typeof retryAfterSeconds === "number" &&
        Number.isFinite(retryAfterSeconds) &&
        retryAfterSeconds > 0
          ? Math.ceil(retryAfterSeconds)
          : null;
      return new ApiError(code, message, retry);
    }
  }
  if (err instanceof Error) {
    return new ApiError("UNKNOWN", err.message);
  }
  return new ApiError("UNKNOWN", GENERIC_MESSAGE);
}

export interface VaultApi {
  status(): Promise<StatusView>;
  createVault(masterPassword: string): Promise<StatusView>;
  unlock(masterPassword: string): Promise<UnlockResult>;
  unlockBiometric(): Promise<UnlockResult>;
  lock(): Promise<void>;
  enableBiometricUnlock(): Promise<void>;
  disableBiometricUnlock(): Promise<void>;
  biometricAvailable(): Promise<boolean>;
  checkSession(): Promise<StatusView>;
  touchSession(): Promise<StatusView>;
  verifyBiometric(entryId: string): Promise<void>;
  verifyMasterPassword(entryId: string, password: string): Promise<void>;
  listEntries(filter?: EntryFilter, sort?: EntrySort): Promise<EntryMeta[]>;
  searchEntries(
    query: string,
    filter?: EntryFilter,
    sort?: EntrySort,
  ): Promise<EntryMeta[]>;
  reveal(entryId: string, field: SecretField): Promise<string>;
  copyUsername(entryId: string): Promise<void>;
  copySecret(entryId: string, field: SecretField): Promise<void>;
  entryHistory(entryId: string): Promise<PasswordHistoryItem[]>;
  parseOtpauth(uri: string): Promise<TotpInput>;
  openSite(entryId: string): Promise<void>;
  copyUrl(entryId: string): Promise<void>;
  saveEntry(input: EntryInput): Promise<EntryMeta>;
  setFavorite(entryId: string, favorite: boolean): Promise<EntryMeta>;
  deleteEntry(entryId: string): Promise<void>;
  generatePassword(options: PasswordOptions): Promise<string>;
  generatePassphrase(words: number): Promise<string>;
  copyGenerated(text: string): Promise<void>;
  entryTotp(entryId: string): Promise<TotpView>;
  healthReport(): Promise<HealthReport>;
  lockSettings(): Promise<VaultSettings>;
  saveSettings(settings: VaultSettings): Promise<VaultSettings>;
  changeMasterPassword(
    currentPassword: string,
    newPassword: string,
  ): Promise<void>;
  autofillStatus(): Promise<AutofillStatus>;
  openAutofillSettings(): Promise<void>;
  setNativeLanguage(language: Language): Promise<void>;
  importPreview(language: Language): Promise<ImportPreview | null>;
  importApply(token: string, masterPassword: string): Promise<ImportResult>;
  importCancel(token: string): Promise<void>;
  exportBackup(
    masterPassword: string,
    fileName: string,
    language: Language,
  ): Promise<string | null>;
  pickBackup(language: Language): Promise<string | null>;
  verifyBackup(
    backupJson: string,
    masterPassword: string,
  ): Promise<BackupCheck>;
  restoreBackup(
    backupJson: string,
    masterPassword: string,
    mode: RestoreMode,
  ): Promise<RestoreOutcome>;
  syncStatus(): Promise<SyncStatusView>;
  syncConnectCode(masterPassword: string): Promise<string>;
  syncEnable(masterPassword: string): Promise<SyncFlowResult>;
  syncNow(): Promise<SyncFlowResult>;
  syncJoin(code: string): Promise<SyncFlowResult>;
  syncRotate(masterPassword: string): Promise<SyncFlowResult>;
  syncReconnect(
    code: string,
    masterPassword: string,
  ): Promise<SyncFlowResult>;
  syncDetachLocal(): Promise<SyncFlowResult>;
  syncDisable(masterPassword: string): Promise<SyncFlowResult>;
  syncSubmitPassword(password: string): Promise<SyncFlowResult>;
  syncSubmitWrapChoice(choice: "local" | "cloud"): Promise<SyncFlowResult>;
  syncCancel(): Promise<void>;
  capabilities(): Promise<Capabilities>;
  lifecycle(hidden: boolean): Promise<StatusView | null>;
}
