import type {
  VaultWorkerRequest,
  VaultWorkerResponse,
} from "../worker/protocol";
import type { CommandErrorJson } from "../wasm/vaultWasm";
import {
  ApiError,
  normalizeError,
  unsupportedError,
  type Capabilities,
  type VaultApi,
} from "./apiShared";
import type {
  RestoreOutcome,
  StatusView,
  SyncFlowResult,
  SyncStatusView,
} from "./types";

export const BACKUP_MAX_BYTES = 4 * 1024 * 1024;
export const IMPORT_MAX_BYTES = 4 * 1024 * 1024;

const DEFAULT_BACKUP_FILE_NAME = "kuroveil-backup.json";
const INTERNAL_MESSAGE = "Terjadi kesalahan internal.";
const BASE64_CHUNK_BYTES = 32 * 1024;

export interface WorkerReply {
  value: unknown;
  clipboardClear: boolean;
}

export interface WorkerClient {
  request(method: string, args?: unknown): Promise<WorkerReply>;
}

export interface ClipboardPort {
  writeText(text: string): Promise<void>;
  readText(): Promise<string | null>;
  handleClearRequest?(): Promise<void> | void;
}

export type PickFile = (accept: string) => Promise<File | null>;

function internalError(): CommandErrorJson {
  return { code: "INTERNAL", message: INTERNAL_MESSAGE };
}

export function createWorkerClient(worker: Worker): WorkerClient {
  const pending = new Map<
    number,
    { resolve(reply: WorkerReply): void; reject(error: unknown): void }
  >();
  let nextId = 1;

  function rejectAll(error: CommandErrorJson): void {
    const waiters = [...pending.values()];
    pending.clear();
    for (const waiter of waiters) {
      waiter.reject(error);
    }
  }

  function handleMessage(event: MessageEvent): void {
    const data: unknown = event.data;
    if (typeof data !== "object" || data === null) return;
    const response = data as Partial<VaultWorkerResponse>;
    if (typeof response.id !== "number" || typeof response.ok !== "boolean") {
      return;
    }
    const waiter = pending.get(response.id);
    if (!waiter) return;
    pending.delete(response.id);

    if (response.ok) {
      const ok = data as Extract<VaultWorkerResponse, { ok: true }>;
      waiter.resolve({
        value: ok.value,
        clipboardClear:
          typeof ok.clipboardClear === "boolean" ? ok.clipboardClear : false,
      });
      return;
    }

    const failed = data as Extract<VaultWorkerResponse, { ok: false }>;
    const error = failed.error;
    if (
      typeof error === "object" &&
      error !== null &&
      typeof error.code === "string" &&
      typeof error.message === "string"
    ) {
      const plain: CommandErrorJson & { clipboardClear: boolean } = {
        code: error.code,
        message: error.message,
        clipboardClear: failed.clipboardClear === true,
      };
      if (typeof error.retryAfterSeconds === "number") {
        plain.retryAfterSeconds = error.retryAfterSeconds;
      }
      waiter.reject(plain);
      return;
    }
    waiter.reject(internalError());
  }

  function handleError(): void {
    rejectAll(internalError());
  }

  if (typeof worker.addEventListener === "function") {
    worker.addEventListener("message", handleMessage);
    worker.addEventListener("error", handleError);
  }
  try {
    worker.onmessage = handleMessage;
  } catch {
    // Worker beku atau hanya menyediakan addEventListener.
  }
  try {
    worker.onerror = handleError;
  } catch {
    // Worker beku atau hanya menyediakan addEventListener.
  }

  return {
    request(method, args) {
      return new Promise<WorkerReply>((resolve, reject) => {
        const id = nextId;
        nextId += 1;
        pending.set(id, { resolve, reject });
        const request: VaultWorkerRequest = { id, method, args };
        try {
          worker.postMessage(request);
        } catch {
          pending.delete(id);
          reject(internalError());
        }
      });
    },
  };
}

function defaultPickFile(accept: string): Promise<File | null> {
  if (typeof document === "undefined") return Promise.resolve(null);
  return new Promise<File | null>((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.style.display = "none";
    let settled = false;

    const finish = (file: File | null) => {
      if (settled) return;
      settled = true;
      input.removeEventListener("change", handleChange);
      input.removeEventListener("cancel", handleCancel);
      input.remove();
      resolve(file);
    };
    const handleChange = () => finish(input.files?.[0] ?? null);
    const handleCancel = () => finish(null);

    input.addEventListener("change", handleChange);
    input.addEventListener("cancel", handleCancel);
    document.body.appendChild(input);
    input.click();
  });
}

interface CoreStatusJson {
  hasVault?: unknown;
  unlocked?: unknown;
}

function toStatusView(value: unknown): StatusView {
  const core =
    typeof value === "object" && value !== null
      ? (value as CoreStatusJson)
      : {};
  return {
    hasVault: Boolean(core.hasVault),
    unlocked: Boolean(core.unlocked),
    biometricUnlock: false,
  };
}

function toUnlockResult(value: unknown): { restoredFromBackup: boolean } {
  const record =
    typeof value === "object" && value !== null
      ? (value as { restoredFromBackup?: unknown })
      : {};
  return { restoredFromBackup: Boolean(record.restoredFromBackup) };
}

function toRestoreOutcome(value: unknown): RestoreOutcome {
  if (typeof value === "object" && value !== null) {
    const record = value as { mode?: unknown; status?: unknown };
    if (record.mode === "replace") {
      return { mode: "replace", status: toStatusView(record.status) };
    }
  }
  return value as RestoreOutcome;
}

function toSyncStatusView(value: unknown): SyncStatusView {
  if (typeof value !== "object" || value === null) {
    throw new ApiError("INTERNAL", INTERNAL_MESSAGE);
  }
  const record = value as Record<string, unknown>;
  const { active, revision, dirty, lastSyncedAt, pendingKey, needsWrapChoice } =
    record;
  if (
    typeof active !== "boolean" ||
    typeof dirty !== "boolean" ||
    typeof pendingKey !== "boolean" ||
    typeof needsWrapChoice !== "boolean"
  ) {
    throw new ApiError("INTERNAL", INTERNAL_MESSAGE);
  }
  if (
    revision !== null &&
    (typeof revision !== "number" ||
      !Number.isInteger(revision) ||
      revision < 0)
  ) {
    throw new ApiError("INTERNAL", INTERNAL_MESSAGE);
  }
  if (
    lastSyncedAt !== null &&
    (typeof lastSyncedAt !== "number" ||
      !Number.isFinite(lastSyncedAt) ||
      lastSyncedAt < 0)
  ) {
    throw new ApiError("INTERNAL", INTERNAL_MESSAGE);
  }
  return {
    active,
    revision,
    dirty,
    lastSyncedAt,
    pendingKey,
    needsWrapChoice,
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += BASE64_CHUNK_BYTES) {
    const chunk = bytes.subarray(offset, offset + BASE64_CHUNK_BYTES);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

async function requestPersistence(): Promise<void> {
  try {
    if (typeof navigator === "undefined") return;
    await navigator.storage?.persist?.();
  } catch {
    // Penyimpanan persisten hanya upaya terbaik.
  }
}

function triggerDownload(json: string, fileName: string): void {
  if (
    typeof document === "undefined" ||
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function"
  ) {
    throw new ApiError("BACKUP_WRITE_FAILED", "Gagal menulis berkas cadangan.");
  }
  let url: string;
  try {
    const blob = new Blob([json], { type: "application/json" });
    url = URL.createObjectURL(blob);
  } catch {
    throw new ApiError("BACKUP_WRITE_FAILED", "Gagal menulis berkas cadangan.");
  }
  let anchor: HTMLAnchorElement | null = null;
  try {
    anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
  } catch {
    throw new ApiError("BACKUP_WRITE_FAILED", "Gagal menulis berkas cadangan.");
  } finally {
    anchor?.remove();
    try {
      URL.revokeObjectURL?.(url);
    } catch {
      // URL objek sudah dilepas.
    }
  }
}

export function createWebApi(
  client: WorkerClient,
  clipboard: ClipboardPort,
  pickFile: PickFile = defaultPickFile,
): VaultApi {
  function handleClipboardClear(reply: { clipboardClear: boolean }): void {
    if (!reply.clipboardClear) return;
    try {
      void Promise.resolve(clipboard.handleClearRequest?.()).catch(() => {});
    } catch {
      // Pembersihan papan klip tidak boleh menggagalkan permintaan.
    }
  }

  function handleErrorClipboardClear(error: unknown): void {
    if (
      typeof error === "object" &&
      error !== null &&
      (error as { clipboardClear?: unknown }).clipboardClear === true
    ) {
      handleClipboardClear({ clipboardClear: true });
    }
  }

  async function call<T>(method: string, args?: unknown): Promise<T> {
    try {
      const reply =
        args === undefined
          ? await client.request(method)
          : await client.request(method, args);
      handleClipboardClear(reply);
      return reply.value as T;
    } catch (error) {
      handleErrorClipboardClear(error);
      throw normalizeError(error);
    }
  }

  async function copyPrepared(
    method: string,
    args: Record<string, unknown>,
  ): Promise<void> {
    let reply: WorkerReply;
    try {
      reply = await client.request(method, args);
    } catch (error) {
      handleErrorClipboardClear(error);
      throw normalizeError(error);
    }
    handleClipboardClear(reply);
    if (typeof reply.value !== "string") {
      throw new ApiError("INTERNAL", INTERNAL_MESSAGE);
    }
    try {
      await clipboard.writeText(reply.value);
    } catch {
      throw new ApiError("CLIPBOARD_FAILED", "Gagal menulis ke papan klip.");
    }
    await call("confirm_clipboard_write", {});
  }

  async function unsupported(): Promise<never> {
    throw unsupportedError();
  }

  async function loadSyncStatus(): Promise<SyncStatusView> {
    const result = await call<unknown>("sync_status", {});
    if (typeof result !== "object" || result === null) {
      throw new ApiError("INTERNAL", INTERNAL_MESSAGE);
    }
    const record = result as { kind?: unknown; value?: unknown };
    if (record.kind !== "done") {
      throw new ApiError("INTERNAL", INTERNAL_MESSAGE);
    }
    return toSyncStatusView(record.value);
  }

  async function requestSyncFlow(
    method: string,
    args: unknown,
  ): Promise<SyncFlowResult> {
    const result = await call<unknown>(method, args);
    if (typeof result !== "object" || result === null) {
      throw new ApiError("INTERNAL", INTERNAL_MESSAGE);
    }
    const record = result as Record<string, unknown>;
    let waiting:
      | { kind: "done"; changed: boolean }
      | { kind: "needPassword" }
      | { kind: "needWrapChoice"; localWrapHash: string; cloudWrapHash: string };
    if (record.kind === "done") {
      if (
        record.changed !== undefined &&
        typeof record.changed !== "boolean"
      ) {
        throw new ApiError("INTERNAL", INTERNAL_MESSAGE);
      }
      waiting = { kind: "done", changed: record.changed ?? false };
    } else if (record.kind === "needPassword") {
      waiting = { kind: "needPassword" };
    } else if (record.kind === "needWrapChoice") {
      if (
        typeof record.localWrapHash !== "string" ||
        typeof record.cloudWrapHash !== "string"
      ) {
        throw new ApiError("INTERNAL", INTERNAL_MESSAGE);
      }
      waiting = {
        kind: "needWrapChoice",
        localWrapHash: record.localWrapHash,
        cloudWrapHash: record.cloudWrapHash,
      };
    } else {
      throw new ApiError("INTERNAL", INTERNAL_MESSAGE);
    }
    const syncStatus = await loadSyncStatus();
    if (waiting.kind === "done") {
      return { kind: "done", changed: waiting.changed, syncStatus };
    }
    if (waiting.kind === "needPassword") {
      return { kind: "needPassword", syncStatus };
    }
    return {
      kind: "needWrapChoice",
      localWrapHash: waiting.localWrapHash,
      cloudWrapHash: waiting.cloudWrapHash,
      syncStatus,
    };
  }

  return {
    status: async () => toStatusView(await call("vault_status")),
    createVault: async (masterPassword) => {
      const value = await call("vault_create", { masterPassword });
      const status = toStatusView(value);
      void requestPersistence();
      return status;
    },
    unlock: async (masterPassword) =>
      toUnlockResult(await call("vault_unlock", { masterPassword })),
    unlockBiometric: unsupported,
    lock: async () => {
      await call("vault_lock");
    },
    enableBiometricUnlock: unsupported,
    disableBiometricUnlock: unsupported,
    biometricAvailable: async () => false,
    checkSession: async () => toStatusView(await call("housekeeping")),
    touchSession: async () => toStatusView(await call("session_touch")),
    verifyBiometric: unsupported,
    verifyMasterPassword: async (entryId, password) => {
      await call("verify_master_password", { entryId, password });
    },
    listEntries: (filter = "all", sort = "titleAsc") =>
      call("entries_list", { filter, sort }),
    searchEntries: (query, filter = "all", sort = "titleAsc") =>
      call("entries_search", { query, filter, sort }),
    reveal: (entryId, field) => call("entry_reveal", { entryId, field }),
    copyUsername: (entryId) =>
      copyPrepared("entry_copy_username", { entryId }),
    copySecret: (entryId, field) =>
      copyPrepared("entry_copy_secret", { entryId, field }),
    entryHistory: (entryId) => call("entry_history", { entryId }),
    parseOtpauth: (uri) => call("parse_otpauth", { uri }),
    openSite: async (entryId) => {
      const url = await call<string>("entry_open_site", { entryId });
      if (
        typeof url !== "string" ||
        url === "" ||
        typeof window === "undefined" ||
        typeof window.open !== "function"
      ) {
        throw new ApiError("SITE_OPEN_FAILED", "Tidak bisa membuka situs.");
      }
      const opened = window.open("about:blank", "_blank");
      if (opened === null) {
        throw new ApiError("SITE_OPEN_FAILED", "Tidak bisa membuka situs.");
      }
      try {
        opened.opener = null;
        opened.location.replace(url);
      } catch {
        try {
          opened.close();
        } catch {
          // Abaikan.
        }
        throw new ApiError("SITE_OPEN_FAILED", "Tidak bisa membuka situs.");
      }
    },
    copyUrl: (entryId) => copyPrepared("entry_copy_url", { entryId }),
    saveEntry: (input) => call("entry_save", { input }),
    setFavorite: (entryId, favorite) =>
      call("entry_set_favorite", { entryId, favorite }),
    deleteEntry: (entryId) => call("entry_delete", { entryId }),
    generatePassword: (options) => call("generator_password", { options }),
    generatePassphrase: (words) => call("generator_passphrase", { words }),
    copyGenerated: (text) => copyPrepared("generator_copy", { text }),
    entryTotp: (entryId) => call("entry_totp", { entryId }),
    healthReport: () => call("vault_health"),
    lockSettings: () => call("vault_lock_settings"),
    saveSettings: (settings) => call("vault_set_settings", { settings }),
    changeMasterPassword: async (currentPassword, newPassword) => {
      await call("vault_change_master_password", {
        currentPassword,
        newPassword,
      });
    },
    autofillStatus: unsupported,
    openAutofillSettings: unsupported,
    setNativeLanguage: unsupported,
    importPreview: async (_language) => {
      const file = await pickFile(".csv,.json,.txt");
      if (file === null) return null;
      if (file.size > IMPORT_MAX_BYTES) {
        throw new ApiError(
          "IMPORT_TOO_LARGE",
          "Berkas impor terlalu besar; maksimal 4 MiB dan 2.000 baris.",
        );
      }
      let bytesBase64: string;
      try {
        const buffer = await file.arrayBuffer();
        bytesBase64 = bytesToBase64(new Uint8Array(buffer));
      } catch {
        throw new ApiError("IMPORT_READ_FAILED", "Gagal membaca berkas impor.");
      }
      return call("import_preview", { bytesBase64 });
    },
    importApply: (token, masterPassword) =>
      call("import_apply", { token, masterPassword }),
    importCancel: async (token) => {
      await call("import_cancel", { token });
    },
    exportBackup: async (masterPassword, fileName, language) => {
      const value = await call<unknown>("vault_export_backup", {
        masterPassword,
        fileName,
        language,
      });
      const record =
        typeof value === "object" && value !== null
          ? (value as { json?: unknown; fileName?: unknown })
          : {};
      const json = typeof record.json === "string" ? record.json : "";
      const returnedName =
        typeof record.fileName === "string" && record.fileName !== ""
          ? record.fileName
          : DEFAULT_BACKUP_FILE_NAME;
      triggerDownload(json, returnedName);
      return returnedName;
    },
    pickBackup: async (_language) => {
      const file = await pickFile(".json,application/json");
      if (file === null) return null;
      if (file.size > BACKUP_MAX_BYTES) {
        throw new ApiError("INVALID_BACKUP", "Berkas cadangan tidak valid.");
      }
      try {
        return await file.text();
      } catch {
        throw new ApiError(
          "BACKUP_READ_FAILED",
          "Gagal membaca berkas cadangan.",
        );
      }
    },
    verifyBackup: (backupJson, masterPassword) =>
      call("vault_verify_backup", { backupJson, masterPassword }),
    restoreBackup: async (backupJson, masterPassword, mode) =>
      toRestoreOutcome(
        await call("vault_restore_backup", {
          backupJson,
          masterPassword,
          mode,
        }),
      ),
    syncStatus: () => loadSyncStatus(),
    syncConnectCode: async (masterPassword) => {
      const value = await call<unknown>("sync_connect_code", {
        masterPassword,
      });
      if (typeof value !== "object" || value === null) {
        throw new ApiError("INTERNAL", INTERNAL_MESSAGE);
      }
      const record = value as { kind?: unknown; value?: unknown };
      if (record.kind !== "done" || typeof record.value !== "string") {
        throw new ApiError("INTERNAL", INTERNAL_MESSAGE);
      }
      return record.value;
    },
    syncEnable: (masterPassword) =>
      requestSyncFlow("sync_enable", { masterPassword }),
    syncNow: () => requestSyncFlow("sync_start", {}),
    syncJoin: (code) => requestSyncFlow("sync_join_start", { code }),
    syncRotate: (masterPassword) =>
      requestSyncFlow("sync_rotate_start", { masterPassword }),
    syncReconnect: (code, masterPassword) =>
      requestSyncFlow("sync_reconnect_start", { code, masterPassword }),
    syncDetachLocal: () => requestSyncFlow("sync_detach_local", {}),
    syncDisable: (masterPassword) =>
      requestSyncFlow("sync_disable_start", { masterPassword }),
    syncSubmitPassword: (password) =>
      requestSyncFlow("sync_submit", { reply: { password } }),
    syncSubmitWrapChoice: (choice) =>
      requestSyncFlow("sync_submit", { reply: { wrapChoice: choice } }),
    syncCancel: async () => {
      const value = await call<unknown>("sync_cancel", {});
      if (typeof value !== "object" || value === null) {
        throw new ApiError("INTERNAL", INTERNAL_MESSAGE);
      }
      const record = value as { kind?: unknown };
      if (record.kind !== "done") {
        throw new ApiError("INTERNAL", INTERNAL_MESSAGE);
      }
    },
    capabilities: async (): Promise<Capabilities> => ({
      biometric: false,
      autofill: false,
      nativeLanguage: false,
      sync: true,
    }),
    lifecycle: async (hidden) => {
      if (hidden) {
        await call("lifecycle", { hidden: true });
        return null;
      }
      return toStatusView(await call("lifecycle", { hidden: false }));
    },
  };
}
