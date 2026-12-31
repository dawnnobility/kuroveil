import { invoke } from "@tauri-apps/api/core";
import {
  normalizeError,
  unsupportedError,
  type VaultApi,
} from "./apiShared";
import type { SyncStatusView } from "./types";

const INACTIVE_SYNC_STATUS: SyncStatusView = {
  active: false,
  revision: null,
  dirty: false,
  lastSyncedAt: null,
  pendingKey: false,
  needsWrapChoice: false,
};

export function createTauriApi(invokeFn: typeof invoke = invoke): VaultApi {
  async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
    try {
      return args === undefined
        ? await invokeFn<T>(command)
        : await invokeFn<T>(command, args);
    } catch (err) {
      throw normalizeError(err);
    }
  }

  function unsupported<T>(): Promise<T> {
    return Promise.reject(unsupportedError());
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
    syncStatus: async () => ({ ...INACTIVE_SYNC_STATUS }),
    syncConnectCode: () => unsupported(),
    syncEnable: () => unsupported(),
    syncNow: () => unsupported(),
    syncJoin: () => unsupported(),
    syncRotate: () => unsupported(),
    syncReconnect: () => unsupported(),
    syncDetachLocal: () => unsupported(),
    syncDisable: () => unsupported(),
    syncSubmitPassword: () => unsupported(),
    syncSubmitWrapChoice: () => unsupported(),
    syncCancel: () => unsupported(),
    capabilities: async () => ({
      biometric: true,
      autofill: true,
      nativeLanguage: true,
      sync: false,
    }),
    lifecycle: async () => null,
  };
}
