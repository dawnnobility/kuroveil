import type {
  CommandErrorJson,
  HostJson,
  SyncActionJson,
  SyncHttpRequestJson,
  WasmEngine,
} from "../wasm/vaultWasm";
import type {
  SyncWorkerResult,
  VaultWorkerRequest,
  VaultWorkerResponse,
} from "./protocol";
import {
  StoreError,
  type EnvelopeRecord,
  type StoredThrottle,
  type SyncMetaRecord,
  type VaultStore,
} from "./store";

const INTERNAL_MESSAGE = "Terjadi kesalahan internal.";
const STORAGE_CONFLICT_MESSAGE = "Brankas diubah di tab lain. Muat ulang halaman.";
const STORAGE_FAILED_MESSAGE = "Gagal menyimpan brankas.";
const SYNC_BUSY_CODE = "SYNC_BUSY";
const SYNC_BUSY_MESSAGE = "Sinkronisasi sedang berjalan.";
const SYNC_HTTP_TIMEOUT_MS = 15_000;
const SYNC_SUBMIT_METHOD = "sync_submit";
const SYNC_CANCEL_METHOD = "sync_cancel";
const SYNC_STATUS_METHOD = "sync_status";
const SYNC_RESUME_METHOD = "sync_resume";

export interface FetchResponseLike {
  status: number;
  text(): Promise<string>;
}

export type SyncFetch = (
  input: string,
  init: RequestInit,
) => Promise<FetchResponseLike>;

export interface VaultHandlerDeps {
  engine: WasmEngine;
  store: VaultStore;
  fetchFn?: SyncFetch;
  origin?: string;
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
  syncMeta?: SyncMetaRecord | null;
}

interface HostSnapshot {
  envelope: EnvelopeRecord | null;
  throttle: StoredThrottle;
  syncMeta: SyncMetaRecord | null;
  host: HostJson;
}

type ParsedRpc =
  | {
      ok: true;
      value: unknown;
      write: ParsedWrite | null;
      sync: SyncActionJson | null;
      throttle: ParsedThrottle;
      clipboardClear: boolean;
    }
  | {
      ok: false;
      error: CommandErrorJson;
      throttle: ParsedThrottle;
      clipboardClear: boolean;
    };

type AwaitingInput = "password" | "wrapChoice";

type SyncStep =
  | { kind: "call"; method: string; args: unknown }
  | { kind: "resume"; reply: unknown }
  | { kind: "commit"; txId: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function internalErrorJson(): CommandErrorJson {
  return { code: "INTERNAL", message: INTERNAL_MESSAGE };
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

function isNullableRevision(value: unknown): value is number | null {
  return (
    value === null ||
    (typeof value === "number" && Number.isInteger(value) && value >= 0)
  );
}

function isNullableTimestamp(value: unknown): value is number | null {
  return (
    value === null ||
    (typeof value === "number" && Number.isFinite(value) && value >= 0)
  );
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function parseSyncMetaRecord(value: unknown): SyncMetaRecord | null {
  if (!isRecord(value)) return null;
  const { revision, dirty, lastSyncedAt, baseWrapHash } = value;
  if (
    !isNullableRevision(revision) ||
    typeof dirty !== "boolean" ||
    !isNullableTimestamp(lastSyncedAt) ||
    !isNullableString(baseWrapHash)
  ) {
    return null;
  }
  return { revision, dirty, lastSyncedAt, baseWrapHash };
}

function parseWrite(value: unknown): ParsedWrite | null {
  if (!isRecord(value)) return null;
  const { txId, envelopeJson, syncMeta } = value;
  if (typeof txId !== "number" || !Number.isInteger(txId) || txId < 0) {
    return null;
  }
  if (typeof envelopeJson !== "string") return null;
  if (syncMeta === undefined) return { txId, envelopeJson };
  if (syncMeta === null) return { txId, envelopeJson, syncMeta: null };
  const parsed = parseSyncMetaRecord(syncMeta);
  if (parsed === null) return null;
  return { txId, envelopeJson, syncMeta: parsed };
}

function parseHeaders(value: unknown): Record<string, string> | null {
  if (!isRecord(value)) return null;
  const headers: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item !== "string") return null;
    headers[key] = item;
  }
  return headers;
}

function parseHttpRequest(value: unknown): SyncHttpRequestJson | null {
  if (!isRecord(value)) return null;
  const { method, path, headers, body } = value;
  if (typeof method !== "string" || typeof path !== "string") return null;
  const parsedHeaders = parseHeaders(headers);
  if (parsedHeaders === null) return null;
  if (body !== null && typeof body !== "string") return null;
  return { method, path, headers: parsedHeaders, body };
}

function parseSyncAction(value: unknown): SyncActionJson | null {
  if (!isRecord(value)) return null;
  switch (value.type) {
    case "http": {
      const request = parseHttpRequest(value.request);
      if (request === null) return null;
      return { type: "http", request };
    }
    case "askWrapChoice": {
      const { localWrapHash, cloudWrapHash } = value;
      if (
        typeof localWrapHash !== "string" ||
        typeof cloudWrapHash !== "string"
      ) {
        return null;
      }
      return { type: "askWrapChoice", localWrapHash, cloudWrapHash };
    }
    case "askPassword":
      return { type: "askPassword" };
    case "done": {
      if (typeof value.changed !== "boolean") return null;
      return { type: "done", changed: value.changed };
    }
    default:
      return null;
  }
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
    let sync: SyncActionJson | null = null;
    if (data.sync !== undefined) {
      sync = parseSyncAction(data.sync);
      if (sync === null) return null;
    }
    return {
      ok: true,
      value: data.value ?? null,
      write,
      sync,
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

function buildHost(
  envelope: EnvelopeRecord | null,
  throttle: StoredThrottle,
  syncMeta: SyncMetaRecord | null,
): HostJson {
  return {
    hasVault: envelope !== null,
    candidates:
      envelope === null
        ? []
        : [{ envelopeJson: envelope.json, fromBackup: false }],
    throttle: {
      failedAttempts: throttle.failedAttempts,
      throttleUntilMs: throttle.throttleUntilMs,
    },
    syncMeta: syncMeta === null ? null : { ...syncMeta },
  };
}

function extractSubmitReply(
  kind: AwaitingInput,
  args: unknown,
): { password: string } | { wrapChoice: "local" | "cloud" } | null {
  if (!isRecord(args) || !isRecord(args.reply)) return null;
  const reply = args.reply;
  if (kind === "password") {
    return typeof reply.password === "string"
      ? { password: reply.password }
      : null;
  }
  if (reply.wrapChoice === "local" || reply.wrapChoice === "cloud") {
    return { wrapChoice: reply.wrapChoice };
  }
  return null;
}

function timeoutSignal(): AbortSignal | undefined {
  if (typeof AbortSignal === "undefined") return undefined;
  const timeout = (
    AbortSignal as unknown as { timeout?: (ms: number) => AbortSignal }
  ).timeout;
  return typeof timeout === "function" ? timeout(SYNC_HTTP_TIMEOUT_MS) : undefined;
}

export function createVaultHandler({
  engine,
  store,
  fetchFn,
  origin = "",
}: VaultHandlerDeps): VaultHandler {
  const fetchImpl: SyncFetch =
    fetchFn ?? ((url, init) => globalThis.fetch(url, init));
  // Cache dataVersion untuk mendeteksi tab lain yang menulis di antara baca dan tulis.
  let cachedDataVersion: number | null = null;
  let dataVersionInitialized = false;
  let awaitingInput: AwaitingInput | null = null;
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

  async function readSnapshot(): Promise<HostSnapshot> {
    const [envelope, throttle, syncMeta] = await Promise.all([
      store.readEnvelope(),
      store.readThrottle(),
      store.readSyncMeta(),
    ]);
    return {
      envelope,
      throttle,
      syncMeta,
      host: buildHost(envelope, throttle, syncMeta),
    };
  }

  function createThrottleWriter(initial: StoredThrottle): {
    persist: (throttle: ParsedThrottle) => Promise<void>;
  } {
    let persistedThrottle = initial;
    return {
      persist: async (next: ParsedThrottle): Promise<void> => {
        const stored = normalizeThrottle(next);
        if (sameThrottle(persistedThrottle, stored)) return;
        try {
          await store.writeThrottle(stored);
        } catch (error) {
          throw error instanceof StoreError
            ? error
            : new StoreError("STORAGE_FAILED");
        }
        persistedThrottle = stored;
      },
    };
  }

  async function performHttp(
    request: SyncHttpRequestJson,
  ): Promise<{ status: number; body: string | null }> {
    const init: RequestInit = {
      method: request.method,
      headers: request.headers,
      body: request.body ?? undefined,
      cache: "no-store",
      credentials: "omit",
    };
    const signal = timeoutSignal();
    if (signal !== undefined) init.signal = signal;
    try {
      const response = await fetchImpl(`${origin}${request.path}`, init);
      const body = await response.text();
      return { status: response.status, body };
    } catch {
      return { status: 0, body: null };
    }
  }

  async function processOrdinary(
    request: VaultWorkerRequest,
  ): Promise<VaultWorkerResponse> {
    const id = request.id;

    let snapshot: HostSnapshot;
    try {
      snapshot = await readSnapshot();
    } catch (error) {
      return {
        id,
        ok: false,
        error: storeErrorJson(error),
        clipboardClear: false,
      };
    }

    const { envelope, throttle, syncMeta } = snapshot;
    if (!dataVersionInitialized) {
      cachedDataVersion = envelope === null ? null : envelope.dataVersion;
      dataVersionInitialized = true;
    }
    const throttleWriter = createThrottleWriter(throttle);

    let raw: string;
    try {
      const argsJson = JSON.stringify(request.args ?? {});
      raw = engine.call(request.method, argsJson, JSON.stringify(snapshot.host));
    } catch {
      return {
        id,
        ok: false,
        error: internalErrorJson(),
        clipboardClear: false,
      };
    }

    const response = parseRpcResponse(raw);
    if (response === null) {
      return {
        id,
        ok: false,
        error: internalErrorJson(),
        clipboardClear: false,
      };
    }

    try {
      await throttleWriter.persist(response.throttle);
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
    let syncMetaToWrite: SyncMetaRecord | null | undefined;
    let hostSyncMeta: SyncMetaRecord | null;
    if (write.syncMeta !== undefined) {
      syncMetaToWrite = write.syncMeta;
      hostSyncMeta = write.syncMeta;
    } else if (syncMeta !== null) {
      syncMetaToWrite = { ...syncMeta, dirty: true };
      hostSyncMeta = syncMetaToWrite;
    } else {
      syncMetaToWrite = undefined;
      hostSyncMeta = null;
    }

    let newVersion: number;
    try {
      newVersion = await store.writeEnvelope(
        write.envelopeJson,
        cachedDataVersion,
        syncMetaToWrite,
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
      syncMeta: hostSyncMeta === null ? null : { ...hostSyncMeta },
    };

    let commitRaw: string;
    try {
      commitRaw = engine.commitWrite(write.txId, JSON.stringify(commitHost));
    } catch {
      return {
        id,
        ok: false,
        error: internalErrorJson(),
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
        error: internalErrorJson(),
        clipboardClear: response.clipboardClear,
      };
    }

    try {
      await throttleWriter.persist(commit.throttle);
    } catch {
      // Envelope sudah tersimpan dan commit engine berhasil; jangan balikkan
      // kegagalan metadata throttle menjadi kegagalan tulis.
    }

    if (!commit.ok) {
      return {
        id,
        ok: false,
        error: internalErrorJson(),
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

  async function processSync(
    request: VaultWorkerRequest,
  ): Promise<VaultWorkerResponse> {
    const id = request.id;
    const method = request.method;
    const syncDone = (result: SyncWorkerResult, clipboardClear: boolean): VaultWorkerResponse => ({
      id,
      ok: true,
      value: result,
      clipboardClear,
    });
    const syncFailure = (
      error: CommandErrorJson,
      clipboardClear: boolean,
    ): VaultWorkerResponse => {
      awaitingInput = null;
      return { id, ok: false, error, clipboardClear };
    };

    let mode: SyncStep;
    if (method === SYNC_SUBMIT_METHOD) {
      const kind = awaitingInput;
      if (kind === null) {
        return syncFailure(internalErrorJson(), false);
      }
      const reply = extractSubmitReply(kind, request.args);
      if (reply === null) {
        // Balasan rusak tidak boleh menghapus awaitingInput: engine masih
        // menunggu input dan submit yang benar harus tetap bisa dilanjutkan.
        return { id, ok: false, error: internalErrorJson(), clipboardClear: false };
      }
      awaitingInput = null;
      mode = { kind: "resume", reply };
    } else if (method === SYNC_CANCEL_METHOD) {
      awaitingInput = null;
      mode = { kind: "call", method: SYNC_CANCEL_METHOD, args: request.args ?? {} };
    } else {
      mode = { kind: "call", method, args: request.args ?? {} };
    }

    let clipboardClear = false;

    while (true) {
      let snapshot: HostSnapshot;
      try {
        snapshot = await readSnapshot();
      } catch (error) {
        return syncFailure(storeErrorJson(error), clipboardClear);
      }
      if (!dataVersionInitialized) {
        cachedDataVersion =
          snapshot.envelope === null ? null : snapshot.envelope.dataVersion;
        dataVersionInitialized = true;
      }
      const throttleWriter = createThrottleWriter(snapshot.throttle);

      let raw: string;
      try {
        const hostJson = JSON.stringify(snapshot.host);
        if (mode.kind === "commit") {
          raw = engine.commitWrite(mode.txId, hostJson);
        } else if (mode.kind === "resume") {
          raw = engine.call(
            SYNC_RESUME_METHOD,
            JSON.stringify({ reply: mode.reply }),
            hostJson,
          );
        } else {
          raw = engine.call(
            mode.method,
            JSON.stringify(mode.args),
            hostJson,
          );
        }
      } catch {
        return syncFailure(internalErrorJson(), clipboardClear);
      }

      const response = parseRpcResponse(raw);
      if (response === null) {
        return syncFailure(internalErrorJson(), clipboardClear);
      }
      clipboardClear = clipboardClear || response.clipboardClear;

      try {
        await throttleWriter.persist(response.throttle);
      } catch (error) {
        if (mode.kind === "commit") {
          // Envelope sudah tersimpan dan langkah engine sudah maju; kegagalan
          // metadata throttle tidak boleh membatalkan alur sinkronisasi.
        } else {
          if (response.ok && response.write !== null) {
            clipboardClear = await abortPendingWrite(
              response.write.txId,
              clipboardClear,
            );
          }
          return syncFailure(storeErrorJson(error), clipboardClear);
        }
      }

      if (!response.ok) {
        return syncFailure(response.error, clipboardClear);
      }

      if (response.write !== null) {
        const write = response.write;
        let newVersion: number;
        try {
          newVersion = await store.writeEnvelope(
            write.envelopeJson,
            cachedDataVersion,
            write.syncMeta,
          );
        } catch (error) {
          clipboardClear = await abortPendingWrite(
            write.txId,
            clipboardClear,
          );
          return syncFailure(storeErrorJson(error), clipboardClear);
        }
        cachedDataVersion = newVersion;
        mode = { kind: "commit", txId: write.txId };
        continue;
      }

      if (response.sync !== null) {
        const action = response.sync;
        switch (action.type) {
          case "http": {
            const http = await performHttp(action.request);
            mode = { kind: "resume", reply: { http } };
            continue;
          }
          case "askPassword":
            awaitingInput = "password";
            return syncDone({ kind: "needPassword" }, clipboardClear);
          case "askWrapChoice":
            awaitingInput = "wrapChoice";
            return syncDone(
              {
                kind: "needWrapChoice",
                localWrapHash: action.localWrapHash,
                cloudWrapHash: action.cloudWrapHash,
              },
              clipboardClear,
            );
          case "done":
            awaitingInput = null;
            return syncDone(
              { kind: "done", changed: action.changed },
              clipboardClear,
            );
        }
      }

      if (method === SYNC_CANCEL_METHOD) {
        return syncDone({ kind: "done", changed: false }, clipboardClear);
      }
      return syncDone(
        { kind: "done", changed: false, value: response.value },
        clipboardClear,
      );
    }
  }

  async function process(request: VaultWorkerRequest): Promise<VaultWorkerResponse> {
    if (
      awaitingInput !== null &&
      request.method !== SYNC_SUBMIT_METHOD &&
      request.method !== SYNC_CANCEL_METHOD &&
      request.method !== SYNC_STATUS_METHOD
    ) {
      return {
        id: request.id,
        ok: false,
        error: { code: SYNC_BUSY_CODE, message: SYNC_BUSY_MESSAGE },
        clipboardClear: false,
      };
    }
    if (request.method.startsWith("sync_")) {
      return processSync(request);
    }
    return processOrdinary(request);
  }

  function handle(request: VaultWorkerRequest): Promise<VaultWorkerResponse> {
    return enqueue(async () => {
      try {
        return await process(request);
      } catch {
        return {
          id: request.id,
          ok: false,
          error: internalErrorJson(),
          clipboardClear: false,
        };
      }
    });
  }

  return { handle };
}
