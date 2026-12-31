import { describe, expect, it, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import type {
  HostJson,
  RpcFailureJson,
  RpcSuccessJson,
  WasmEngine,
} from "../wasm/vaultWasm";
import { createVaultHandler, type SyncFetch } from "./handler";
import type { VaultWorkerRequest } from "./protocol";
import {
  createIdbStore,
  StoreError,
  type SyncMetaRecord,
  type VaultStore,
} from "./store";

const OK_THROTTLE = { failedAttempts: 0, throttleUntilMs: 0 };

function okRpc(
  value: unknown,
  extra: Partial<Omit<RpcSuccessJson, "ok">> = {},
): string {
  const body: RpcSuccessJson = {
    ok: true,
    value,
    throttle: OK_THROTTLE,
    clipboardClear: false,
    ...extra,
  };
  return JSON.stringify(body);
}

function failRpc(
  code: string,
  message: string,
  extra: Partial<Omit<RpcFailureJson, "ok" | "error">> = {},
): string {
  const body: RpcFailureJson = {
    ok: false,
    error: { code, message },
    throttle: OK_THROTTLE,
    clipboardClear: false,
    ...extra,
  };
  return JSON.stringify(body);
}

function setup(
  storeOverride?: Partial<VaultStore>,
  options: { fetchFn?: SyncFetch; origin?: string } = {},
) {
  const factory = new IDBFactory();
  const realStore = createIdbStore(factory);
  const store: VaultStore = { ...realStore, ...storeOverride };
  const call = vi.fn<WasmEngine["call"]>();
  const commitWrite = vi.fn<WasmEngine["commitWrite"]>();
  const abortWrite = vi.fn<WasmEngine["abortWrite"]>();
  const engine: WasmEngine = { call, commitWrite, abortWrite };
  const handler = createVaultHandler({ engine, store, ...options });
  return { factory, store, realStore, engine, call, commitWrite, abortWrite, handler };
}

function jsonResponse(status: number, body: string) {
  return {
    status,
    text: async () => body,
  };
}

function parseHost(raw: string): HostJson {
  return JSON.parse(raw) as HostJson;
}

function request(
  id: number,
  method: string,
  args: unknown = {},
): VaultWorkerRequest {
  return { id, method, args };
}

describe("createVaultHandler", () => {
  it("menyimpan envelope dari write lalu memanggil commitWrite dengan envelope baru di host", async () => {
    const { store, call, commitWrite, abortWrite, handler } = setup();
    call.mockReturnValue(
      okRpc(
        { hasVault: true, unlocked: false },
        {
          write: { txId: 1, envelopeJson: '{"format":3}' },
          throttle: { failedAttempts: 0, throttleUntilMs: 0 },
        },
      ),
    );
    commitWrite.mockReturnValue(
      okRpc(undefined, { throttle: { failedAttempts: 0, throttleUntilMs: 0 } }),
    );

    const response = await handler.handle(
      request(7, "vault_create", { masterPassword: "sandi-induk-panjang" }),
    );

    expect(response).toEqual({
      id: 7,
      ok: true,
      value: { hasVault: true, unlocked: true },
      clipboardClear: false,
    });
    expect(await store.readEnvelope()).toEqual({
      json: '{"format":3}',
      dataVersion: 1,
    });
    expect(call).toHaveBeenCalledTimes(1);
    const [method, argsRaw, hostRaw] = call.mock.calls[0]!;
    expect(method).toBe("vault_create");
    expect(JSON.parse(argsRaw)).toEqual({
      masterPassword: "sandi-induk-panjang",
    });
    expect(parseHost(hostRaw)).toEqual({
      hasVault: false,
      candidates: [],
      throttle: { failedAttempts: 0, throttleUntilMs: null },
      syncMeta: null,
    });
    expect(commitWrite).toHaveBeenCalledTimes(1);
    const [txId, commitHostRaw] = commitWrite.mock.calls[0]!;
    expect(txId).toBe(1);
    const commitHost = parseHost(commitHostRaw);
    expect(commitHost.hasVault).toBe(true);
    expect(commitHost.candidates).toEqual([
      { envelopeJson: '{"format":3}', fromBackup: false },
    ]);
    expect(commitHost.throttle).toEqual({
      failedAttempts: 0,
      throttleUntilMs: 0,
    });
    expect(abortWrite).not.toHaveBeenCalled();
  });

  it("mempertahankan value dari write selain vault_create apa adanya", async () => {
    const { call, commitWrite, handler } = setup();
    call.mockReturnValue(
      okRpc(
        { saved: { id: "e1" } },
        { write: { txId: 3, envelopeJson: '{"v":2}' } },
      ),
    );
    commitWrite.mockReturnValue(okRpc(undefined));

    const response = await handler.handle(
      request(2, "entry_save", { input: { title: "Contoh" } }),
    );

    expect(response).toMatchObject({
      id: 2,
      ok: true,
      value: { saved: { id: "e1" } },
    });
  });

  it("kegagalan simpan membatalkan write dan mengembalikan STORAGE_FAILED", async () => {
    const writeEnvelope = vi
      .fn<VaultStore["writeEnvelope"]>()
      .mockRejectedValue(new StoreError("STORAGE_FAILED"));
    const { realStore, call, commitWrite, abortWrite, handler } = setup({
      writeEnvelope,
    });
    call.mockReturnValue(
      okRpc(
        { saved: true },
        { write: { txId: 5, envelopeJson: '{"baru":true}' } },
      ),
    );
    abortWrite.mockReturnValue(okRpc(undefined));

    const response = await handler.handle(request(3, "entry_save", {}));

    expect(response).toMatchObject({
      id: 3,
      ok: false,
      error: { code: "STORAGE_FAILED" },
      clipboardClear: false,
    });
    expect(abortWrite).toHaveBeenCalledWith(5);
    expect(commitWrite).not.toHaveBeenCalled();
    expect(await realStore.readEnvelope()).toBeNull();
  });

  it("dataVersion basi menghasilkan STORAGE_CONFLICT dan membatalkan write", async () => {
    const { store, call, commitWrite, abortWrite, handler } = setup();
    call.mockReturnValueOnce(
      okRpc(
        { saved: 1 },
        { write: { txId: 1, envelopeJson: '{"langkah":1}' } },
      ),
    );
    commitWrite.mockReturnValueOnce(okRpc(undefined));
    const first = await handler.handle(request(1, "entry_save", {}));
    expect(first.ok).toBe(true);
    expect(commitWrite).toHaveBeenCalledTimes(1);

    // Tab lain menulis langsung ke store sehingga dataVersion naik.
    expect(await store.writeEnvelope('{"tab":"lain"}', 1, undefined)).toBe(2);

    call.mockReturnValueOnce(
      okRpc(
        { saved: 2 },
        { write: { txId: 2, envelopeJson: '{"langkah":2}' } },
      ),
    );
    abortWrite.mockReturnValueOnce(okRpc(undefined));

    const second = await handler.handle(request(2, "entry_save", {}));

    expect(second).toMatchObject({
      id: 2,
      ok: false,
      error: { code: "STORAGE_CONFLICT" },
      clipboardClear: false,
    });
    expect(abortWrite).toHaveBeenCalledWith(2);
    expect(commitWrite).toHaveBeenCalledTimes(1);
    expect(await store.readEnvelope()).toEqual({
      json: '{"tab":"lain"}',
      dataVersion: 2,
    });
    const hostReadForSecondCall = parseHost(call.mock.calls[1]![2]);
    expect(hostReadForSecondCall.candidates).toEqual([
      { envelopeJson: '{"tab":"lain"}', fromBackup: false },
    ]);
  });

  it("throttle tersimpan dan dipakai ulang oleh handler baru", async () => {
    const { store, call, handler } = setup();
    call.mockReturnValueOnce(
      failRpc("INVALID_CREDENTIALS", "Kata sandi induk salah atau berkas rusak.", {
        throttle: { failedAttempts: 1, throttleUntilMs: 0 },
      }),
    );

    const first = await handler.handle(request(1, "vault_unlock", {}));

    expect(first).toMatchObject({
      id: 1,
      ok: false,
      error: { code: "INVALID_CREDENTIALS" },
    });
    expect(await store.readThrottle()).toEqual({
      failedAttempts: 1,
      throttleUntilMs: 0,
    });

    const call2 = vi.fn<WasmEngine["call"]>().mockReturnValue(
      okRpc({ hasVault: false, unlocked: false }),
    );
    const secondHandler = createVaultHandler({
      engine: {
        call: call2,
        commitWrite: vi.fn(),
        abortWrite: vi.fn(),
      },
      store,
    });

    await secondHandler.handle(request(2, "vault_status", {}));

    expect(call2).toHaveBeenCalledTimes(1);
    const host = parseHost(call2.mock.calls[0]![2]);
    expect(host.throttle.failedAttempts).toBe(1);
    expect(host.throttle.throttleUntilMs).toBe(0);
  });

  it("menyimpan throttle dari respons commitWrite dan mengembalikan nilai create yang terbuka", async () => {
    const { store, call, commitWrite, handler } = setup();
    call.mockReturnValue(
      okRpc(
        { hasVault: true, unlocked: false },
        {
          write: { txId: 8, envelopeJson: '{"format":3}' },
          throttle: { failedAttempts: 2, throttleUntilMs: 5000 },
        },
      ),
    );
    commitWrite.mockReturnValue(
      okRpc(undefined, { throttle: { failedAttempts: 0, throttleUntilMs: 0 } }),
    );

    const response = await handler.handle(request(1, "vault_create", {}));

    expect(response).toMatchObject({
      ok: true,
      value: { hasVault: true, unlocked: true },
      clipboardClear: false,
    });
    expect(await store.readThrottle()).toMatchObject({
      failedAttempts: 0,
      throttleUntilMs: 0,
    });
    const commitHost = parseHost(commitWrite.mock.calls[0]![1]);
    expect(commitHost.throttle).toEqual({
      failedAttempts: 2,
      throttleUntilMs: 5000,
    });
  });

  it("commitWrite gagal setelah store sukses mengembalikan INTERNAL dengan clipboardClear", async () => {
    const { store, call, commitWrite, abortWrite, handler } = setup();
    call.mockReturnValue(
      okRpc(
        { saved: true },
        { write: { txId: 9, envelopeJson: '{"format":3}' } },
      ),
    );
    commitWrite.mockReturnValue(
      failRpc("INTERNAL", "Terjadi kesalahan internal.", {
        clipboardClear: true,
      }),
    );

    const response = await handler.handle(request(4, "entry_save", {}));

    expect(response).toEqual({
      id: 4,
      ok: false,
      error: { code: "INTERNAL", message: "Terjadi kesalahan internal." },
      clipboardClear: true,
    });
    expect(abortWrite).not.toHaveBeenCalled();
    expect(await store.readEnvelope()).toEqual({
      json: '{"format":3}',
      dataVersion: 1,
    });

    // dataVersion cache tidak diperbarui saat commit gagal: tulis berikutnya bentrok.
    call.mockReturnValueOnce(
      okRpc(
        { saved: true },
        { write: { txId: 10, envelopeJson: '{"format":4}' } },
      ),
    );
    abortWrite.mockReturnValueOnce(okRpc(undefined));
    const next = await handler.handle(request(5, "entry_save", {}));
    expect(next).toMatchObject({
      ok: false,
      error: { code: "STORAGE_CONFLICT" },
    });
    expect(abortWrite).toHaveBeenCalledWith(10);
  });

  it("kegagalan simpan tidak menimpa throttle dan memakai clipboardClear dari abortWrite", async () => {
    const writeEnvelope = vi
      .fn<VaultStore["writeEnvelope"]>()
      .mockRejectedValue(new StoreError("STORAGE_CONFLICT"));
    const { store, call, abortWrite, handler } = setup({ writeEnvelope });
    call.mockReturnValue(
      okRpc(
        { saved: true },
        {
          write: { txId: 11, envelopeJson: '{"x":1}' },
          throttle: { failedAttempts: 1, throttleUntilMs: 50 },
          clipboardClear: false,
        },
      ),
    );
    abortWrite.mockReturnValue(
      okRpc(undefined, {
        throttle: { failedAttempts: 0, throttleUntilMs: 0 },
        clipboardClear: true,
      }),
    );

    const response = await handler.handle(request(6, "entry_save", {}));

    expect(response).toMatchObject({
      ok: false,
      error: { code: "STORAGE_CONFLICT" },
      clipboardClear: true,
    });
    expect(await store.readThrottle()).toEqual({
      failedAttempts: 1,
      throttleUntilMs: 50,
    });
  });

  it("meneruskan clipboardClear dari respons call", async () => {
    const { call, handler } = setup();
    call.mockReturnValueOnce(
      okRpc({ hasVault: false, unlocked: false }, { clipboardClear: true }),
    );
    const ok = await handler.handle(request(1, "vault_status", {}));
    expect(ok).toMatchObject({ ok: true, clipboardClear: true });

    call.mockReturnValueOnce(
      failRpc("LOCKED", "Brankas terkunci.", { clipboardClear: true }),
    );
    const failed = await handler.handle(request(2, "entries_list", {}));
    expect(failed).toEqual({
      id: 2,
      ok: false,
      error: { code: "LOCKED", message: "Brankas terkunci." },
      clipboardClear: true,
    });
  });

  it("respons engine rusak atau melempar menjadi INTERNAL tanpa exception", async () => {
    const { call, handler } = setup();
    call.mockReturnValueOnce("bukan json");
    const malformed = await handler.handle(request(1, "vault_status", {}));
    expect(malformed).toMatchObject({
      id: 1,
      ok: false,
      error: { code: "INTERNAL" },
      clipboardClear: false,
    });

    call.mockReturnValueOnce(JSON.stringify({ ok: true }));
    const missingFields = await handler.handle(request(2, "vault_status", {}));
    expect(missingFields).toMatchObject({
      ok: false,
      error: { code: "INTERNAL" },
    });

    call.mockImplementationOnce(() => {
      throw new Error("panic");
    });
    const thrown = await handler.handle(request(3, "vault_status", {}));
    expect(thrown).toMatchObject({
      id: 3,
      ok: false,
      error: { code: "INTERNAL" },
    });
  });

  it("memproses permintaan berurutan dan antrean tetap jalan setelah error", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reads = 0;
    const { store, call, handler } = setup();
    const gatedStore: VaultStore = {
      ...store,
      readEnvelope: async () => {
        reads += 1;
        if (reads === 1) await gate;
        return store.readEnvelope();
      },
    };
    const gatedHandler = createVaultHandler({
      engine: {
        call,
        commitWrite: vi.fn(),
        abortWrite: vi.fn(),
      },
      store: gatedStore,
    });
    call.mockImplementation((method) => {
      if (method === "meledak") throw new Error("boom");
      return okRpc({ hasVault: false, unlocked: false });
    });

    const first = gatedHandler.handle(request(1, "vault_status", {}));
    const second = gatedHandler.handle(request(2, "meledak", {}));
    const third = gatedHandler.handle(request(3, "vault_status", {}));
    await Promise.resolve();
    await Promise.resolve();
    expect(reads).toBe(1);
    expect(call).not.toHaveBeenCalled();

    release();
    const responses = await Promise.all([first, second, third]);

    expect(responses.map((item) => item.id)).toEqual([1, 2, 3]);
    expect(responses[0]).toMatchObject({ ok: true });
    expect(responses[1]).toMatchObject({
      ok: false,
      error: { code: "INTERNAL" },
    });
    expect(responses[2]).toMatchObject({ ok: true });
    expect(call).toHaveBeenCalledTimes(3);
  });

  it("sync_start yang selesai mengembalikan done changed tanpa fetch", async () => {
    const fetchFn = vi.fn<SyncFetch>();
    const { call, handler } = setup(undefined, { fetchFn });
    call.mockReturnValueOnce(
      okRpc(undefined, { sync: { type: "done", changed: false } }),
    );

    const response = await handler.handle(request(1, "sync_start", {}));

    expect(response).toEqual({
      id: 1,
      ok: true,
      value: { kind: "done", changed: false },
      clipboardClear: false,
    });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("write sinkronisasi menyimpan syncMeta lalu 409 diteruskan ke engine dengan host segar", async () => {
    const initialMeta: SyncMetaRecord = {
      revision: 1,
      dirty: true,
      lastSyncedAt: 10,
      baseWrapHash: "hash-lama",
    };
    const mergedMeta: SyncMetaRecord = {
      revision: 2,
      dirty: true,
      lastSyncedAt: null,
      baseWrapHash: "hash-merge",
    };
    const conflictBody =
      '{"revision":2,"updatedAt":99,"envelope":"{\\"cloud\\":true}"}';
    const fetchFn = vi
      .fn<SyncFetch>()
      .mockResolvedValue(jsonResponse(409, conflictBody));
    const { store, call, commitWrite, handler } = setup(undefined, {
      fetchFn,
      origin: "https://sinkron.contoh",
    });
    await store.writeEnvelope('{"awal":true}', null, initialMeta);

    call.mockReturnValueOnce(
      okRpc(undefined, {
        write: {
          txId: 4,
          envelopeJson: '{"gabungan":true}',
          syncMeta: mergedMeta,
        },
      }),
    );
    commitWrite.mockReturnValueOnce(
      okRpc(undefined, {
        sync: {
          type: "http",
          request: {
            method: "PUT",
            path: "/api/v1/vault/abc",
            headers: { Authorization: "Bearer auth-key" },
            body: '{"revision":1}',
          },
        },
      }),
    );
    call.mockReturnValueOnce(
      okRpc(undefined, { sync: { type: "done", changed: true } }),
    );

    const response = await handler.handle(request(1, "sync_start", {}));

    expect(response).toEqual({
      id: 1,
      ok: true,
      value: { kind: "done", changed: true },
      clipboardClear: false,
    });
    expect(await store.readEnvelope()).toEqual({
      json: '{"gabungan":true}',
      dataVersion: 2,
    });
    expect(await store.readSyncMeta()).toEqual(mergedMeta);

    const [method, argsRaw, hostRaw] = call.mock.calls[0]!;
    expect(method).toBe("sync_start");
    expect(JSON.parse(argsRaw)).toEqual({});
    expect(parseHost(hostRaw).syncMeta).toEqual(initialMeta);
    expect(parseHost(hostRaw).candidates).toEqual([
      { envelopeJson: '{"awal":true}', fromBackup: false },
    ]);

    expect(commitWrite).toHaveBeenCalledTimes(1);
    const [txId, commitHostRaw] = commitWrite.mock.calls[0]!;
    expect(txId).toBe(4);
    const commitHost = parseHost(commitHostRaw);
    expect(commitHost.candidates).toEqual([
      { envelopeJson: '{"gabungan":true}', fromBackup: false },
    ]);
    expect(commitHost.syncMeta).toEqual(mergedMeta);

    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe("https://sinkron.contoh/api/v1/vault/abc");
    expect(init.method).toBe("PUT");
    expect(init.headers).toEqual({ Authorization: "Bearer auth-key" });
    expect(init.body).toBe('{"revision":1}');
    expect(init.cache).toBe("no-store");
    expect(init.credentials).toBe("omit");

    expect(call).toHaveBeenCalledTimes(2);
    const [resumeMethod, resumeArgsRaw, resumeHostRaw] = call.mock.calls[1]!;
    expect(resumeMethod).toBe("sync_resume");
    expect(JSON.parse(resumeArgsRaw)).toEqual({
      reply: { http: { status: 409, body: conflictBody } },
    });
    const resumeHost = parseHost(resumeHostRaw);
    expect(resumeHost.candidates).toEqual([
      { envelopeJson: '{"gabungan":true}', fromBackup: false },
    ]);
    expect(resumeHost.syncMeta).toEqual(mergedMeta);
  });

  it("tulis sinkronisasi memakai dataVersion cache dan bentrok dengan tab lain", async () => {
    const initialMeta: SyncMetaRecord = {
      revision: 1,
      dirty: false,
      lastSyncedAt: 10,
      baseWrapHash: "hash-awal",
    };
    const { store, call, commitWrite, abortWrite, handler } = setup();
    await store.writeEnvelope('{"awal":true}', null, initialMeta);

    call.mockReturnValueOnce(
      okRpc(undefined, {
        write: {
          txId: 3,
          envelopeJson: '{"sync":1}',
          syncMeta: { ...initialMeta, dirty: false },
        },
      }),
    );
    commitWrite.mockReturnValueOnce(
      okRpc(undefined, { sync: { type: "done", changed: true } }),
    );
    const first = await handler.handle(request(1, "sync_start", {}));
    expect(first).toEqual({
      id: 1,
      ok: true,
      value: { kind: "done", changed: true },
      clipboardClear: false,
    });
    expect(await store.readEnvelope()).toEqual({
      json: '{"sync":1}',
      dataVersion: 2,
    });

    // Tab lain menulis setelah sync pertama; cache handler masih dataVersion 2.
    expect(await store.writeEnvelope('{"tab":"lain"}', 2, undefined)).toBe(3);

    call.mockReturnValueOnce(
      okRpc(undefined, {
        write: {
          txId: 4,
          envelopeJson: '{"sync":2}',
          syncMeta: { ...initialMeta, dirty: false },
        },
      }),
    );
    abortWrite.mockReturnValueOnce(okRpc(undefined));

    const second = await handler.handle(request(2, "sync_start", {}));

    expect(second).toEqual({
      id: 2,
      ok: false,
      error: {
        code: "STORAGE_CONFLICT",
        message: "Brankas diubah di tab lain. Muat ulang halaman.",
      },
      clipboardClear: false,
    });
    expect(abortWrite).toHaveBeenCalledWith(4);
    expect(commitWrite).toHaveBeenCalledTimes(1);
    expect(await store.readEnvelope()).toEqual({
      json: '{"tab":"lain"}',
      dataVersion: 3,
    });
  });

  it("kegagalan jaringan diteruskan sebagai http status 0 body null", async () => {
    const fetchFn = vi.fn<SyncFetch>().mockRejectedValue(new Error("offline"));
    const { call, handler } = setup(undefined, { fetchFn });
    call.mockReturnValueOnce(
      okRpc(undefined, {
        sync: {
          type: "http",
          request: {
            method: "GET",
            path: "/api/v1/vault/abc",
            headers: { Authorization: "Bearer auth-key" },
            body: null,
          },
        },
      }),
    );
    call.mockReturnValueOnce(
      failRpc(
        "SYNC_OFFLINE",
        "Tidak bisa terhubung ke cloud. Periksa koneksi internet.",
      ),
    );

    const response = await handler.handle(
      request(2, "sync_join_start", { code: "KV1.abc.def" }),
    );

    expect(response).toEqual({
      id: 2,
      ok: false,
      error: {
        code: "SYNC_OFFLINE",
        message: "Tidak bisa terhubung ke cloud. Periksa koneksi internet.",
      },
      clipboardClear: false,
    });
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe("/api/v1/vault/abc");
    expect(init.method).toBe("GET");
    expect(init.body).toBeUndefined();
    const [resumeMethod, resumeArgsRaw] = call.mock.calls[1]!;
    expect(resumeMethod).toBe("sync_resume");
    expect(JSON.parse(resumeArgsRaw)).toEqual({
      reply: { http: { status: 0, body: null } },
    });
  });

  it("askPassword menjeda flow, method lain mendapat SYNC_BUSY, sync_submit melanjutkan", async () => {
    const fetchFn = vi
      .fn<SyncFetch>()
      .mockResolvedValue(jsonResponse(200, '{"revision":1,"envelope":"{}"}'));
    const { call, handler } = setup(undefined, { fetchFn });

    call.mockReturnValueOnce(
      okRpc(undefined, {
        sync: {
          type: "http",
          request: {
            method: "GET",
            path: "/api/v1/vault/abc",
            headers: { Authorization: "Bearer auth-key" },
            body: null,
          },
        },
      }),
    );
    call.mockReturnValueOnce(okRpc(undefined, { sync: { type: "askPassword" } }));
    call.mockReturnValueOnce(
      okRpc({
        active: true,
        revision: 1,
        dirty: true,
        lastSyncedAt: null,
        pendingKey: false,
        needsWrapChoice: false,
      }),
    );
    call.mockReturnValueOnce(
      okRpc(undefined, { sync: { type: "done", changed: true } }),
    );
    call.mockReturnValueOnce(okRpc({ hasVault: true, unlocked: true }));

    const paused = await handler.handle(
      request(1, "sync_join_start", { code: "KV1.abc.def" }),
    );
    expect(paused).toEqual({
      id: 1,
      ok: true,
      value: { kind: "needPassword" },
      clipboardClear: false,
    });

    const busy = await handler.handle(request(2, "entry_save", {}));
    expect(busy).toEqual({
      id: 2,
      ok: false,
      error: { code: "SYNC_BUSY", message: "Sinkronisasi sedang berjalan." },
      clipboardClear: false,
    });
    const busySync = await handler.handle(request(3, "sync_start", {}));
    expect(busySync).toMatchObject({
      ok: false,
      error: { code: "SYNC_BUSY" },
    });
    expect(call).toHaveBeenCalledTimes(2);

    const status = await handler.handle(request(4, "sync_status", {}));
    expect(status).toEqual({
      id: 4,
      ok: true,
      value: {
        kind: "done",
        changed: false,
        value: {
          active: true,
          revision: 1,
          dirty: true,
          lastSyncedAt: null,
          pendingKey: false,
          needsWrapChoice: false,
        },
      },
      clipboardClear: false,
    });

    const resumed = await handler.handle(
      request(5, "sync_submit", { reply: { password: "sandi-induk-panjang" } }),
    );
    expect(resumed).toEqual({
      id: 5,
      ok: true,
      value: { kind: "done", changed: true },
      clipboardClear: false,
    });
    expect(call.mock.calls[3]![0]).toBe("sync_resume");
    expect(JSON.parse(call.mock.calls[3]![1])).toEqual({
      reply: { password: "sandi-induk-panjang" },
    });

    const after = await handler.handle(request(6, "vault_status", {}));
    expect(after).toMatchObject({ ok: true, value: { hasVault: true } });
  });

  it("sync_submit dengan balasan rusak mengembalikan INTERNAL dan menjaga awaitingInput", async () => {
    const { call, handler } = setup();
    call.mockReturnValueOnce(okRpc(undefined, { sync: { type: "askPassword" } }));
    call.mockReturnValueOnce(
      okRpc(undefined, { sync: { type: "done", changed: true } }),
    );

    const paused = await handler.handle(request(1, "sync_start", {}));
    expect(paused).toMatchObject({
      ok: true,
      value: { kind: "needPassword" },
    });

    for (const args of [{}, { reply: {} }, { reply: { wrapChoice: "cloud" } }]) {
      const malformed = await handler.handle(request(2, "sync_submit", args));
      expect(malformed).toEqual({
        id: 2,
        ok: false,
        error: { code: "INTERNAL", message: "Terjadi kesalahan internal." },
        clipboardClear: false,
      });
    }
    expect(call).toHaveBeenCalledTimes(1);

    const resumed = await handler.handle(
      request(3, "sync_submit", { reply: { password: "sandi-induk-panjang" } }),
    );
    expect(resumed).toEqual({
      id: 3,
      ok: true,
      value: { kind: "done", changed: true },
      clipboardClear: false,
    });
    expect(call).toHaveBeenCalledTimes(2);
    const [method, argsRaw] = call.mock.calls[1]!;
    expect(method).toBe("sync_resume");
    expect(JSON.parse(argsRaw)).toEqual({
      reply: { password: "sandi-induk-panjang" },
    });
  });

  it("askWrapChoice mengembalikan hash dan sync_submit meneruskan pilihan", async () => {
    const { call, handler } = setup();
    call.mockReturnValueOnce(
      okRpc(undefined, {
        sync: {
          type: "askWrapChoice",
          localWrapHash: "hash-lokal",
          cloudWrapHash: "hash-cloud",
        },
      }),
    );
    call.mockReturnValueOnce(
      okRpc(undefined, { sync: { type: "done", changed: true } }),
    );

    const paused = await handler.handle(
      request(1, "sync_reconnect_start", {
        code: "KV1.abc.def",
        masterPassword: "sandi-induk-panjang",
      }),
    );
    expect(paused).toEqual({
      id: 1,
      ok: true,
      value: {
        kind: "needWrapChoice",
        localWrapHash: "hash-lokal",
        cloudWrapHash: "hash-cloud",
      },
      clipboardClear: false,
    });

    const resumed = await handler.handle(
      request(2, "sync_submit", { reply: { wrapChoice: "cloud" } }),
    );
    expect(resumed).toEqual({
      id: 2,
      ok: true,
      value: { kind: "done", changed: true },
      clipboardClear: false,
    });
    expect(call.mock.calls[1]![0]).toBe("sync_resume");
    expect(JSON.parse(call.mock.calls[1]![1])).toEqual({
      reply: { wrapChoice: "cloud" },
    });
  });

  it("galat WASM saat sync_submit mengembalikan error dan membersihkan awaitingInput", async () => {
    const { call, handler } = setup();
    call.mockReturnValueOnce(okRpc(undefined, { sync: { type: "askPassword" } }));
    call.mockReturnValueOnce(
      failRpc("INVALID_CREDENTIALS", "Kata sandi induk salah atau berkas rusak."),
    );
    call.mockReturnValueOnce(okRpc({ hasVault: false, unlocked: false }));

    const paused = await handler.handle(request(1, "sync_start", {}));
    expect(paused).toMatchObject({
      ok: true,
      value: { kind: "needPassword" },
    });

    const failed = await handler.handle(
      request(2, "sync_submit", { reply: { password: "salah-sandi-panjang" } }),
    );
    expect(failed).toEqual({
      id: 2,
      ok: false,
      error: {
        code: "INVALID_CREDENTIALS",
        message: "Kata sandi induk salah atau berkas rusak.",
      },
      clipboardClear: false,
    });

    const next = await handler.handle(request(3, "vault_status", {}));
    expect(next).toMatchObject({ ok: true });
    expect(call.mock.calls[2]![0]).toBe("vault_status");
  });

  it("sync_cancel membersihkan awaitingInput dan memanggil WASM sync_cancel", async () => {
    const { call, handler } = setup();
    call.mockReturnValueOnce(okRpc(undefined, { sync: { type: "askPassword" } }));
    call.mockReturnValueOnce(okRpc(null));
    call.mockReturnValueOnce(okRpc({ hasVault: false, unlocked: false }));

    await handler.handle(request(1, "sync_start", {}));
    const cancelled = await handler.handle(request(2, "sync_cancel", {}));
    expect(cancelled).toEqual({
      id: 2,
      ok: true,
      value: { kind: "done", changed: false },
      clipboardClear: false,
    });
    expect(call.mock.calls[1]![0]).toBe("sync_cancel");

    const after = await handler.handle(request(3, "vault_status", {}));
    expect(after).toMatchObject({ ok: true });
    expect(call.mock.calls[2]![0]).toBe("vault_status");
  });

  it("write sinkronisasi dengan syncMeta null menghapus syncMeta di store", async () => {
    const initialMeta: SyncMetaRecord = {
      revision: 2,
      dirty: false,
      lastSyncedAt: 10,
      baseWrapHash: "hash",
    };
    const { store, call, commitWrite, handler } = setup();
    await store.writeEnvelope('{"awal":true}', null, initialMeta);
    call.mockReturnValueOnce(
      okRpc(undefined, {
        write: {
          txId: 3,
          envelopeJson: '{"lokal":true}',
          syncMeta: null,
        },
      }),
    );
    commitWrite.mockReturnValueOnce(
      okRpc(undefined, { sync: { type: "done", changed: true } }),
    );

    const response = await handler.handle(
      request(1, "sync_detach_local", {}),
    );

    expect(response).toEqual({
      id: 1,
      ok: true,
      value: { kind: "done", changed: true },
      clipboardClear: false,
    });
    expect(await store.readSyncMeta()).toBeNull();
    expect(parseHost(commitWrite.mock.calls[0]![1]).syncMeta).toBeNull();
  });

  it("tulis biasa non-sync menandai syncMeta dirty dalam satu penulisan atomik", async () => {
    const initialMeta: SyncMetaRecord = {
      revision: 5,
      dirty: false,
      lastSyncedAt: 1234,
      baseWrapHash: "hash",
    };
    const { store, call, commitWrite, handler } = setup();
    await store.writeEnvelope('{"awal":true}', null, initialMeta);
    const writeSpy = vi.spyOn(store, "writeEnvelope");
    call.mockReturnValueOnce(
      okRpc(
        { saved: true },
        { write: { txId: 7, envelopeJson: '{"baru":true}' } },
      ),
    );
    commitWrite.mockReturnValueOnce(okRpc(undefined));

    const response = await handler.handle(request(1, "entry_save", {}));

    expect(response).toMatchObject({ ok: true, value: { saved: true } });
    expect(writeSpy).toHaveBeenCalledTimes(1);
    expect(writeSpy).toHaveBeenCalledWith('{"baru":true}', 1, {
      ...initialMeta,
      dirty: true,
    });
    expect(await store.readSyncMeta()).toEqual({
      ...initialMeta,
      dirty: true,
    });
    expect(parseHost(call.mock.calls[0]![2]).syncMeta).toEqual(initialMeta);
    expect(parseHost(commitWrite.mock.calls[0]![1]).syncMeta).toEqual({
      ...initialMeta,
      dirty: true,
    });
  });
});
