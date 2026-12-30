import { invoke, type InvokeArgs } from "@tauri-apps/api/core";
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
  TotpInput,
  TotpView,
  UnlockResult,
  VaultSettings,
} from "./types";

const KNOWN_ERROR_CODES: ReadonlySet<string> = new Set<ErrorCode>([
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

function isKnownCode(code: unknown): code is ErrorCode {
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
}

export function createTauriApi(invokeFn: typeof invoke = invoke): VaultApi {
  async function call<T>(command: string, args?: InvokeArgs): Promise<T> {
    try {
      return args === undefined
        ? await invokeFn<T>(command)
        : await invokeFn<T>(command, args);
    } catch (err) {
      throw normalizeError(err);
    }
  }

  return {
    status: () => call("vault_status"),
    createVault: (masterPassword) =>
      call("vault_create", { masterPassword }),
    unlock: (masterPassword) => call("vault_unlock", { masterPassword }),
    unlockBiometric: () => call("vault_unlock_biometric"),
    lock: () => call("vault_lock"),
    enableBiometricUnlock: () => call("vault_enable_biometric_unlock"),
    disableBiometricUnlock: () => call("vault_disable_biometric_unlock"),
    biometricAvailable: () => call("biometric_available"),
    checkSession: () => call("session_check"),
    touchSession: () => call("session_touch"),
    verifyBiometric: (entryId) => call("verify_biometric", { entryId }),
    verifyMasterPassword: (entryId, password) =>
      call("verify_master_password", { entryId, password }),
    listEntries: (filter = "all", sort = "titleAsc") =>
      call("entries_list", { filter, sort }),
    searchEntries: (query, filter = "all", sort = "titleAsc") =>
      call("entries_search", { query, filter, sort }),
    reveal: (entryId, field) => call("entry_reveal", { entryId, field }),
    copyUsername: (entryId) => call("entry_copy_username", { entryId }),
    copySecret: (entryId, field) =>
      call("entry_copy_secret", { entryId, field }),
    entryHistory: (entryId) => call("entry_history", { entryId }),
    parseOtpauth: (uri) => call("parse_otpauth", { uri }),
    openSite: (entryId) => call("entry_open_site", { entryId }),
    copyUrl: (entryId) => call("entry_copy_url", { entryId }),
    saveEntry: (input) => call("entry_save", { input }),
    setFavorite: (entryId, favorite) =>
      call("entry_set_favorite", { entryId, favorite }),
    deleteEntry: (entryId) => call("entry_delete", { entryId }),
    generatePassword: (options) => call("generator_password", { options }),
    generatePassphrase: (words) => call("generator_passphrase", { words }),
    copyGenerated: (text) => call("generator_copy", { text }),
    entryTotp: (entryId) => call("entry_totp", { entryId }),
    healthReport: () => call("vault_health"),
    lockSettings: () => call("vault_lock_settings"),
    saveSettings: (settings) => call("vault_set_settings", { settings }),
    changeMasterPassword: (currentPassword, newPassword) =>
      call("vault_change_master_password", {
        currentPassword,
        newPassword,
      }),
    autofillStatus: () => call("autofill_status"),
    openAutofillSettings: () => call("autofill_open_settings"),
    setNativeLanguage: (language) =>
      call("native_set_language", { language }),
    importPreview: (language) => call("import_preview", { language }),
    importApply: (token, masterPassword) =>
      call("import_apply", { token, masterPassword }),
    importCancel: (token) => call("import_cancel", { token }),
    exportBackup: (masterPassword, fileName, language) =>
      call("vault_export_backup", { masterPassword, fileName, language }),
    pickBackup: (language) => call("vault_pick_backup", { language }),
    verifyBackup: (backupJson, masterPassword) =>
      call("vault_verify_backup", { backupJson, masterPassword }),
    restoreBackup: (backupJson, masterPassword, mode) =>
      call("vault_restore_backup", { backupJson, masterPassword, mode }),
  };
}

export const api: VaultApi = createTauriApi();
