import { invoke, type InvokeArgs } from "@tauri-apps/api/core";
import type {
  EntryInput,
  EntryMeta,
  ErrorCode,
  PasswordOptions,
  SecretField,
  StatusView,
  UnlockResult,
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
  "INTERNAL",
]);

const GENERIC_MESSAGE = "Terjadi kesalahan internal.";

export class ApiError extends Error {
  readonly code: ErrorCode | "UNKNOWN";

  constructor(code: ErrorCode | "UNKNOWN", message: string) {
    super(message);
    this.name = "ApiError";
    this.code = code;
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
    const { code, message } = err as { code: unknown; message: unknown };
    if (isKnownCode(code) && typeof message === "string") {
      return new ApiError(code, message);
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
  checkSession(): Promise<StatusView>;
  touchSession(): Promise<StatusView>;
  verifyBiometric(entryId: string): Promise<void>;
  verifyMasterPassword(entryId: string, password: string): Promise<void>;
  listEntries(): Promise<EntryMeta[]>;
  searchEntries(query: string): Promise<EntryMeta[]>;
  reveal(entryId: string, field: SecretField): Promise<string>;
  copyUsername(entryId: string): Promise<void>;
  copyPassword(entryId: string): Promise<void>;
  copyUrl(entryId: string): Promise<void>;
  saveEntry(input: EntryInput): Promise<EntryMeta>;
  deleteEntry(entryId: string): Promise<void>;
  generatePassword(options: PasswordOptions): Promise<string>;
  generatePassphrase(words: number): Promise<string>;
  copyGenerated(text: string): Promise<void>;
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
    checkSession: () => call("session_check"),
    touchSession: () => call("session_touch"),
    verifyBiometric: (entryId) => call("verify_biometric", { entryId }),
    verifyMasterPassword: (entryId, password) =>
      call("verify_master_password", { entryId, password }),
    listEntries: () => call("entries_list"),
    searchEntries: (query) => call("entries_search", { query }),
    reveal: (entryId, field) => call("entry_reveal", { entryId, field }),
    copyUsername: (entryId) => call("entry_copy_username", { entryId }),
    copyPassword: (entryId) => call("entry_copy_password", { entryId }),
    copyUrl: (entryId) => call("entry_copy_url", { entryId }),
    saveEntry: (input) => call("entry_save", { input }),
    deleteEntry: (entryId) => call("entry_delete", { entryId }),
    generatePassword: (options) => call("generator_password", { options }),
    generatePassphrase: (words) => call("generator_passphrase", { words }),
    copyGenerated: (text) => call("generator_copy", { text }),
  };
}

export const api: VaultApi = createTauriApi();
