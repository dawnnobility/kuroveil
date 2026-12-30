import type {
  CommandErrorJson,
  HostJson,
  WasmEngine,
} from "../wasm/vaultWasm";
import type { VaultWorkerRequest, VaultWorkerResponse } from "./protocol";
import {
  StoreError,
  type EnvelopeRecord,
  type StoredThrottle,
  type VaultStore,
} from "./store";

const INTERNAL_MESSAGE = "Terjadi kesalahan internal.";
const STORAGE_CONFLICT_MESSAGE = "Brankas diubah di tab lain. Muat ulang halaman.";
const STORAGE_FAILED_MESSAGE = "Gagal menyimpan brankas.";

export interface VaultHandlerDeps {
  engine: WasmEngine;
  store: VaultStore;
}

export interface VaultHandler {
  handle(request: VaultWorkerRequest): Promise<VaultWorkerResponse>;
}

interface ParsedThrottle {
  failedAttempts: number;
  throttleUntilMs: number | null;
}

interface ParsedWrite {
  txId: number;
  envelopeJson: string;
}

type ParsedRpc =
  | {
      ok: true;
      value: unknown;
      write: ParsedWrite | null;
      throttle: ParsedThrottle;
      clipboardClear: boolean;
    }
  | {
      ok: false;
      error: CommandErrorJson;
      throttle: ParsedThrottle;
      clipboardClear: boolean;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseThrottle(value: unknown): ParsedThrottle | null {
  if (!isRecord(value)) return null;
  const { failedAttempts, throttleUntilMs } = value;
  if (
    typeof failedAttempts !== "number" ||
    !Number.isInteger(failedAttempts) ||
    failedAttempts < 0
  ) {
    return null;
  }
  if (
    throttleUntilMs !== null &&
    (typeof throttleUntilMs !== "number" ||
      !Number.isFinite(throttleUntilMs) ||
      throttleUntilMs < 0)
  ) {
    return null;
  }
  return { failedAttempts, throttleUntilMs };
}

function parseError(value: unknown): CommandErrorJson | null {
  if (!isRecord(value)) return null;
  const { code, message, retryAfterSeconds } = value;
  if (typeof code !== "string" || typeof message !== "string") return null;
  if (retryAfterSeconds === undefined) return { code, message };
  if (typeof retryAfterSeconds !== "number" || !Number.isFinite(retryAfterSeconds)) {
    return null;
  }
  return { code, message, retryAfterSeconds };
}

function parseWrite(value: unknown): ParsedWrite | null {
  if (!isRecord(value)) return null;
  const { txId, envelopeJson } = value;
  if (typeof txId !== "number" || !Number.isInteger(txId) || txId < 0) {
    return null;
  }
  if (typeof envelopeJson !== "string") return null;
  return { txId, envelopeJson };
}

function parseRpcResponse(raw: string): ParsedRpc | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(data)) return null;
  const throttle = parseThrottle(data.throttle);
  if (throttle === null || typeof data.clipboardClear !== "boolean") return null;
  const clipboardClear = data.clipboardClear;
  if (data.ok === true) {
    let write: ParsedWrite | null = null;
    if (data.write !== undefined) {
      write = parseWrite(data.write);
      if (write === null) return null;
    }
    return {
      ok: true,
      value: data.value ?? null,
      write,
      throttle,
      clipboardClear,
    };
  }
  if (data.ok === false) {
    const error = parseError(data.error);
    if (error === null) return null;
    return { ok: false, error, throttle, clipboardClear };
  }
  return null;
}

// Respons abortWrite membawa throttle terakhir yang di-cache engine; hanya
// clipboardClear yang dipakai agar throttle tersimpan tidak tertimpa nilai basi.
function parseAbortClipboardClear(raw: string): boolean {
  try {
    const data: unknown = JSON.parse(raw);
    return isRecord(data) && data.clipboardClear === true;
  } catch {
    return false;
  }
}

function normalizeThrottle(throttle: ParsedThrottle): StoredThrottle {
  return {
    failedAttempts: throttle.failedAttempts,
    throttleUntilMs: throttle.throttleUntilMs,
  };
}

function sameThrottle(a: StoredThrottle, b: StoredThrottle): boolean {
  return (
    a.failedAttempts === b.failedAttempts &&
    (a.throttleUntilMs ?? 0) === (b.throttleUntilMs ?? 0)
  );
}

function storeErrorJson(error: unknown): CommandErrorJson {
  if (error instanceof StoreError && error.code === "STORAGE_CONFLICT") {
    return {
      code: "STORAGE_CONFLICT",
      message: error.message || STORAGE_CONFLICT_MESSAGE,
    };
  }
  return {
    code: "STORAGE_FAILED",
    message:
      error instanceof StoreError && error.message
        ? error.message
        : STORAGE_FAILED_MESSAGE,
  };
}

export function createVaultHandler({
  engine,
  store,
}: VaultHandlerDeps): VaultHandler {
  // Cache dataVersion untuk mendeteksi tab lain yang menulis di antara baca dan tulis.
  let cachedDataVersion: number | null = null;
  let dataVersionInitialized = false;
  let queue: Promise<void> = Promise.resolve();

  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = queue.then(task);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async function abortPendingWrite(
    txId: number,
    clipboardClear: boolean,
  ): Promise<boolean> {
    try {
      const raw = engine.abortWrite(txId);
      return clipboardClear || parseAbortClipboardClear(raw);
    } catch {
      return clipboardClear;
    }
  }

  async function process(request: VaultWorkerRequest): Promise<VaultWorkerResponse> {
    const id = request.id;

    let envelope: EnvelopeRecord | null;
    let throttle: StoredThrottle;
    try {
      envelope = await store.readEnvelope();
      throttle = await store.readThrottle();
    } catch (error) {
      return {
        id,
        ok: false,
        error: storeErrorJson(error),
        clipboardClear: false,
      };
    }

    if (!dataVersionInitialized) {
      cachedDataVersion = envelope === null ? null : envelope.dataVersion;
      dataVersionInitialized = true;
    }
    let persistedThrottle = throttle;

    const persistThrottle = async (next: ParsedThrottle): Promise<void> => {
      const stored = normalizeThrottle(next);
      if (sameThrottle(persistedThrottle, stored)) return;
      try {
        await store.writeThrottle(stored);
      } catch (error) {
        throw error instanceof StoreError ? error : new StoreError("STORAGE_FAILED");
      }
      persistedThrottle = stored;
    };

    const host: HostJson = {
      hasVault: envelope !== null,
      candidates:
        envelope === null
          ? []
          : [{ envelopeJson: envelope.json, fromBackup: false }],
      throttle: {
        failedAttempts: throttle.failedAttempts,
        throttleUntilMs: throttle.throttleUntilMs,
      },
    };

    let raw: string;
    try {
      const argsJson = JSON.stringify(request.args ?? {});
      raw = engine.call(request.method, argsJson, JSON.stringify(host));
    } catch {
      return {
        id,
        ok: false,
        error: { code: "INTERNAL", message: INTERNAL_MESSAGE },
        clipboardClear: false,
      };
    }

    const response = parseRpcResponse(raw);
    if (response === null) {
      return {
        id,
        ok: false,
        error: { code: "INTERNAL", message: INTERNAL_MESSAGE },
        clipboardClear: false,
      };
    }

    try {
      await persistThrottle(response.throttle);
    } catch (error) {
      const clipboardClear =
        response.ok && response.write !== null
          ? await abortPendingWrite(response.write.txId, response.clipboardClear)
          : response.clipboardClear;
      return {
        id,
        ok: false,
        error: storeErrorJson(error),
        clipboardClear,
      };
    }

    if (!response.ok) {
      return {
        id,
        ok: false,
        error: response.error,
        clipboardClear: response.clipboardClear,
      };
    }

    if (response.write === null) {
      return {
        id,
        ok: true,
        value: response.value,
        clipboardClear: response.clipboardClear,
      };
    }

    const write = response.write;
    let newVersion: number;
    try {
      newVersion = await store.writeEnvelope(
        write.envelopeJson,
        cachedDataVersion,
        null,
      );
    } catch (error) {
      const clipboardClear = await abortPendingWrite(
        write.txId,
        response.clipboardClear,
      );
      return {
        id,
        ok: false,
        error: storeErrorJson(error),
        clipboardClear,
      };
    }

    const commitHost: HostJson = {
      hasVault: true,
      candidates: [{ envelopeJson: write.envelopeJson, fromBackup: false }],
      throttle: {
        failedAttempts: response.throttle.failedAttempts,
        throttleUntilMs: response.throttle.throttleUntilMs,
      },
    };

    let commitRaw: string;
    try {
      commitRaw = engine.commitWrite(write.txId, JSON.stringify(commitHost));
    } catch {
      return {
        id,
        ok: false,
        error: { code: "INTERNAL", message: INTERNAL_MESSAGE },
        clipboardClear: response.clipboardClear,
      };
    }

    let commit: ParsedRpc | null;
    try {
      commit = parseRpcResponse(commitRaw);
    } catch {
      commit = null;
    }
    if (commit === null) {
      return {
        id,
        ok: false,
        error: { code: "INTERNAL", message: INTERNAL_MESSAGE },
        clipboardClear: response.clipboardClear,
      };
    }

    try {
      await persistThrottle(commit.throttle);
    } catch {
      // Envelope sudah tersimpan dan commit engine berhasil; jangan balikkan
      // kegagalan metadata throttle menjadi kegagalan tulis.
    }

    if (!commit.ok) {
      return {
        id,
        ok: false,
        error: { code: "INTERNAL", message: INTERNAL_MESSAGE },
        clipboardClear: response.clipboardClear || commit.clipboardClear,
      };
    }

    cachedDataVersion = newVersion;
    const clipboardClear = response.clipboardClear || commit.clipboardClear;
    let value = response.value;
    if (request.method === "vault_create") {
      const base = isRecord(value) ? value : {};
      value = { ...base, hasVault: true, unlocked: true };
    }
    return { id, ok: true, value, clipboardClear };
  }

  function handle(request: VaultWorkerRequest): Promise<VaultWorkerResponse> {
    return enqueue(async () => {
      try {
        return await process(request);
      } catch {
        return {
          id: request.id,
          ok: false,
          error: { code: "INTERNAL", message: INTERNAL_MESSAGE },
          clipboardClear: false,
        };
      }
    });
  }

  return { handle };
}
