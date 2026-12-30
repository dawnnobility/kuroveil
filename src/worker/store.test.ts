import { afterEach, describe, expect, it, vi } from "vitest";
import { IDBFactory, IDBObjectStore } from "fake-indexeddb";
import {
  createIdbStore,
  StoreError,
  type SyncMetaRecord,
} from "./store";

const SAMPLE_SYNC_META: SyncMetaRecord = {
  revision: null,
  dirty: true,
  lastSyncedAt: null,
  baseWrapHash: null,
};

function readRawRecord<T>(
  factory: IDBFactory,
  storeName: string,
): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const open = factory.open("kuroveil-web");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(storeName, "readonly");
      const request = tx.objectStore(storeName).get("current");
      request.onsuccess = () => resolve(request.result as T | undefined);
      request.onerror = () => reject(request.error);
    };
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("createIdbStore", () => {
  it("menulis envelope dan syncMeta dalam satu transaksi lalu menaikkan dataVersion", async () => {
    const factory = new IDBFactory();
    const store = createIdbStore(factory);
    expect(await store.readEnvelope()).toBeNull();
    const v1 = await store.writeEnvelope('{"format":1}', null, SAMPLE_SYNC_META);
    expect(v1).toBe(1);
    const v2 = await store.writeEnvelope('{"format":2}', v1, null);
    expect(v2).toBe(2);
    expect(await store.readEnvelope()).toEqual({
      json: '{"format":2}',
      dataVersion: 2,
    });
    const syncMeta = await readRawRecord<SyncMetaRecord>(factory, "syncMeta");
    expect(syncMeta).toMatchObject({ id: "current", ...SAMPLE_SYNC_META });
  });

  it("menolak dataVersion basi dengan STORAGE_CONFLICT tanpa menimpa", async () => {
    const factory = new IDBFactory();
    const store = createIdbStore(factory);
    await store.writeEnvelope('{"a":1}', null, SAMPLE_SYNC_META);
    const error = await store
      .writeEnvelope('{"a":2}', null, null)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(StoreError);
    expect(error).toMatchObject({ code: "STORAGE_CONFLICT" });
    expect(await store.readEnvelope()).toEqual({
      json: '{"a":1}',
      dataVersion: 1,
    });
    const syncMeta = await readRawRecord<SyncMetaRecord>(factory, "syncMeta");
    expect(syncMeta).toMatchObject(SAMPLE_SYNC_META);
  });

  it("menolak tulis dengan expectedDataVersion angka saat belum ada record", async () => {
    const store = createIdbStore(new IDBFactory());
    await expect(store.writeEnvelope('{"a":1}', 1, null)).rejects.toMatchObject({
      code: "STORAGE_CONFLICT",
    });
    expect(await store.readEnvelope()).toBeNull();
  });

  it("menolak expectedDataVersion yang tidak cocok dengan dataVersion tersimpan", async () => {
    const store = createIdbStore(new IDBFactory());
    await store.writeEnvelope('{"a":1}', null, null);
    await store.writeEnvelope('{"a":2}', 1, null);
    await expect(store.writeEnvelope('{"a":3}', 1, null)).rejects.toMatchObject({
      code: "STORAGE_CONFLICT",
    });
    expect(await store.readEnvelope()).toEqual({
      json: '{"a":2}',
      dataVersion: 2,
    });
  });

  it("memetakan kegagalan kuota ke STORAGE_FAILED tanpa menulis apa pun", async () => {
    const factory = new IDBFactory();
    const store = createIdbStore(factory);
    await store.readEnvelope();
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
      throw new DOMException("Kuota penuh", "QuotaExceededError");
    });
    const error = await store
      .writeEnvelope('{"a":1}', null, SAMPLE_SYNC_META)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(StoreError);
    expect(error).toMatchObject({ code: "STORAGE_FAILED" });
    vi.restoreAllMocks();
    expect(await store.readEnvelope()).toBeNull();
    expect(await readRawRecord(factory, "syncMeta")).toBeUndefined();
  });

  it("menyimpan throttle dan membacanya kembali", async () => {
    const store = createIdbStore(new IDBFactory());
    expect(await store.readThrottle()).toEqual({
      failedAttempts: 0,
      throttleUntilMs: null,
    });
    await store.writeThrottle({ failedAttempts: 2, throttleUntilMs: 123456 });
    expect(await store.readThrottle()).toEqual({
      failedAttempts: 2,
      throttleUntilMs: 123456,
    });
    await store.writeThrottle({ failedAttempts: 0, throttleUntilMs: null });
    expect(await store.readThrottle()).toEqual({
      failedAttempts: 0,
      throttleUntilMs: null,
    });
  });
});
