export interface EnvelopeRecord {
  json: string;
  dataVersion: number;
}

export interface SyncMetaRecord {
  revision: number | null;
  dirty: boolean;
  lastSyncedAt: number | null;
  baseWrapHash: string | null;
}

export interface StoredThrottle {
  failedAttempts: number;
  throttleUntilMs: number | null;
}

export type StoreErrorCode = "STORAGE_CONFLICT" | "STORAGE_FAILED";

const STORE_ERROR_MESSAGES: Record<StoreErrorCode, string> = {
  STORAGE_CONFLICT: "Brankas diubah di tab lain. Muat ulang halaman.",
  STORAGE_FAILED: "Gagal menyimpan brankas.",
};

export class StoreError extends Error {
  readonly code: StoreErrorCode;

  constructor(
    code: StoreErrorCode,
    message: string = STORE_ERROR_MESSAGES[code],
  ) {
    super(message);
    this.name = "StoreError";
    this.code = code;
  }
}

export interface VaultStore {
  readEnvelope(): Promise<EnvelopeRecord | null>;
  writeEnvelope(
    json: string,
    expectedDataVersion: number | null,
    syncMeta: SyncMetaRecord | null | undefined,
  ): Promise<number>;
  readSyncMeta(): Promise<SyncMetaRecord | null>;
  readThrottle(): Promise<StoredThrottle>;
  writeThrottle(state: StoredThrottle): Promise<void>;
}

const DB_NAME = "kuroveil-web";
const DB_VERSION = 1;
const CURRENT_ID = "current";
const ENVELOPE_STORE = "envelope";
const SYNC_META_STORE = "syncMeta";
const THROTTLE_STORE = "throttle";

interface StoredEnvelope extends EnvelopeRecord {
  id: string;
}

interface StoredSyncMeta extends SyncMetaRecord {
  id: string;
}

interface StoredThrottleRow extends StoredThrottle {
  id: string;
}

function mapStoreError(error: unknown): StoreError {
  if (error instanceof StoreError) return error;
  return new StoreError("STORAGE_FAILED");
}

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(DB_NAME, DB_VERSION);
    } catch (error) {
      reject(mapStoreError(error));
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(ENVELOPE_STORE)) {
        db.createObjectStore(ENVELOPE_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(SYNC_META_STORE)) {
        db.createObjectStore(SYNC_META_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(THROTTLE_STORE)) {
        db.createObjectStore(THROTTLE_STORE, { keyPath: "id" });
      }
    };
    request.onerror = () => reject(mapStoreError(request.error));
    request.onblocked = () => reject(new StoreError("STORAGE_FAILED"));
    request.onsuccess = () => resolve(request.result);
  });
}

export function createIdbStore(factory: IDBFactory = indexedDB): VaultStore {
  let dbPromise: Promise<IDBDatabase> | null = null;

  function getDb(): Promise<IDBDatabase> {
    if (dbPromise === null) {
      dbPromise = openDatabase(factory).catch((error: unknown) => {
        dbPromise = null;
        throw mapStoreError(error);
      });
    }
    return dbPromise;
  }

  async function readEnvelope(): Promise<EnvelopeRecord | null> {
    const db = await getDb();
    return new Promise((resolve, reject) => {
      let tx: IDBTransaction;
      try {
        tx = db.transaction(ENVELOPE_STORE, "readonly");
      } catch (error) {
        reject(mapStoreError(error));
        return;
      }
      const request = tx.objectStore(ENVELOPE_STORE).get(CURRENT_ID);
      let row: StoredEnvelope | undefined;
      request.onsuccess = () => {
        row = request.result as StoredEnvelope | undefined;
      };
      tx.oncomplete = () => {
        if (row === undefined) {
          resolve(null);
          return;
        }
        resolve({ json: row.json, dataVersion: row.dataVersion });
      };
      tx.onabort = () => reject(mapStoreError(tx.error ?? request.error));
      tx.onerror = () => {
        // Galat request memicu abort transaksi; penolakan ditangani onabort.
      };
    });
  }

  async function writeEnvelope(
    json: string,
    expectedDataVersion: number | null,
    syncMeta: SyncMetaRecord | null | undefined,
  ): Promise<number> {
    const db = await getDb();
    return new Promise((resolve, reject) => {
      let outcome:
        | { kind: "complete"; version: number }
        | { kind: "failed"; error: StoreError }
        | null = null;
      let tx: IDBTransaction;
      try {
        tx = db.transaction([ENVELOPE_STORE, SYNC_META_STORE], "readwrite");
      } catch (error) {
        reject(mapStoreError(error));
        return;
      }
      const fail = (error: unknown): void => {
        outcome = { kind: "failed", error: mapStoreError(error) };
      };
      tx.oncomplete = () => {
        if (outcome?.kind === "complete") resolve(outcome.version);
        else if (outcome?.kind === "failed") reject(outcome.error);
        else reject(new StoreError("STORAGE_FAILED"));
      };
      tx.onabort = () => {
        if (outcome?.kind === "failed") reject(outcome.error);
        else reject(mapStoreError(tx.error));
      };
      tx.onerror = () => {
        if (outcome?.kind !== "failed") fail(tx.error);
      };
      const envStore = tx.objectStore(ENVELOPE_STORE);
      const getRequest = envStore.get(CURRENT_ID);
      getRequest.onerror = () => fail(getRequest.error);
      getRequest.onsuccess = () => {
        const current = getRequest.result as StoredEnvelope | undefined;
        const currentVersion = current === undefined ? null : current.dataVersion;
        if (currentVersion !== expectedDataVersion) {
          fail(new StoreError("STORAGE_CONFLICT"));
          try {
            tx.abort();
          } catch {
            // Transaksi sudah selesai; oncomplete memakai outcome gagal.
          }
          return;
        }
        try {
          const nextVersion = (currentVersion ?? 0) + 1;
          const envelope: StoredEnvelope = {
            id: CURRENT_ID,
            json,
            dataVersion: nextVersion,
          };
          const putEnvelope = envStore.put(envelope);
          putEnvelope.onerror = () => fail(putEnvelope.error);
          if (syncMeta === null) {
            const deleteMeta = tx.objectStore(SYNC_META_STORE).delete(CURRENT_ID);
            deleteMeta.onerror = () => fail(deleteMeta.error);
          } else if (syncMeta !== undefined) {
            const meta: StoredSyncMeta = { id: CURRENT_ID, ...syncMeta };
            const putMeta = tx.objectStore(SYNC_META_STORE).put(meta);
            putMeta.onerror = () => fail(putMeta.error);
          }
          outcome = { kind: "complete", version: nextVersion };
        } catch (error) {
          fail(error);
          try {
            tx.abort();
          } catch {
            // abaikan
          }
        }
      };
    });
  }

  async function readSyncMeta(): Promise<SyncMetaRecord | null> {
    const db = await getDb();
    return new Promise((resolve, reject) => {
      let tx: IDBTransaction;
      try {
        tx = db.transaction(SYNC_META_STORE, "readonly");
      } catch (error) {
        reject(mapStoreError(error));
        return;
      }
      const request = tx.objectStore(SYNC_META_STORE).get(CURRENT_ID);
      let row: StoredSyncMeta | undefined;
      request.onsuccess = () => {
        row = request.result as StoredSyncMeta | undefined;
      };
      tx.oncomplete = () => {
        if (row === undefined) {
          resolve(null);
          return;
        }
        resolve({
          revision: typeof row.revision === "number" ? row.revision : null,
          dirty: typeof row.dirty === "boolean" ? row.dirty : false,
          lastSyncedAt:
            typeof row.lastSyncedAt === "number" ? row.lastSyncedAt : null,
          baseWrapHash:
            typeof row.baseWrapHash === "string" ? row.baseWrapHash : null,
        });
      };
      tx.onabort = () => reject(mapStoreError(tx.error ?? request.error));
      tx.onerror = () => {
        // Galat request memicu abort transaksi; penolakan ditangani onabort.
      };
    });
  }

  async function readThrottle(): Promise<StoredThrottle> {
    const db = await getDb();
    return new Promise((resolve, reject) => {
      let tx: IDBTransaction;
      try {
        tx = db.transaction(THROTTLE_STORE, "readonly");
      } catch (error) {
        reject(mapStoreError(error));
        return;
      }
      const request = tx.objectStore(THROTTLE_STORE).get(CURRENT_ID);
      let row: StoredThrottleRow | undefined;
      request.onsuccess = () => {
        row = request.result as StoredThrottleRow | undefined;
      };
      tx.oncomplete = () => {
        if (row === undefined) {
          resolve({ failedAttempts: 0, throttleUntilMs: null });
          return;
        }
        resolve({
          failedAttempts:
            typeof row.failedAttempts === "number" ? row.failedAttempts : 0,
          throttleUntilMs:
            typeof row.throttleUntilMs === "number"
              ? row.throttleUntilMs
              : null,
        });
      };
      tx.onabort = () => reject(mapStoreError(tx.error ?? request.error));
      tx.onerror = () => {
        // Galat request memicu abort transaksi; penolakan ditangani onabort.
      };
    });
  }

  async function writeThrottle(state: StoredThrottle): Promise<void> {
    const db = await getDb();
    return new Promise((resolve, reject) => {
      let tx: IDBTransaction;
      try {
        tx = db.transaction(THROTTLE_STORE, "readwrite");
      } catch (error) {
        reject(mapStoreError(error));
        return;
      }
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(mapStoreError(tx.error));
      tx.onerror = () => {
        // Galat request memicu abort transaksi; penolakan ditangani onabort.
      };
      try {
        const row: StoredThrottleRow = {
          id: CURRENT_ID,
          failedAttempts: state.failedAttempts,
          throttleUntilMs: state.throttleUntilMs,
        };
        const putRequest = tx.objectStore(THROTTLE_STORE).put(row);
        putRequest.onerror = () => {
          // onabort transaksi yang menolak.
        };
      } catch (error) {
        try {
          tx.abort();
        } catch {
          // abaikan
        }
        reject(mapStoreError(error));
      }
    });
  }

  return {
    readEnvelope,
    writeEnvelope,
    readSyncMeta,
    readThrottle,
    writeThrottle,
  };
}
