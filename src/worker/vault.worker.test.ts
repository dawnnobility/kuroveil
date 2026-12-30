import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";

const { loadVaultWasm } = vi.hoisted(() => ({ loadVaultWasm: vi.fn() }));
vi.mock("../wasm/vaultWasm", () => ({ loadVaultWasm }));

interface FakeScope {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  postMessage: ReturnType<typeof vi.fn>;
}

let scope: FakeScope;

function rpcResponse(value: unknown): string {
  return JSON.stringify({
    ok: true,
    value,
    throttle: { failedAttempts: 0, throttleUntilMs: 0 },
    clipboardClear: false,
  });
}

function eventWith(
  data: unknown,
  source: unknown = null,
): MessageEvent<unknown> {
  return { data, source } as unknown as MessageEvent<unknown>;
}

beforeEach(() => {
  vi.resetModules();
  loadVaultWasm.mockReset();
  scope = {
    onmessage: null,
    postMessage: vi.fn(),
  };
  vi.stubGlobal("self", scope);
  vi.stubGlobal("indexedDB", new IDBFactory());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("vault.worker", () => {
  it("menginisialisasi WASM dan store sekali lalu membalas lewat postMessage", async () => {
    const call = vi
      .fn()
      .mockReturnValue(rpcResponse({ hasVault: false, unlocked: false }));
    loadVaultWasm.mockResolvedValue({
      call,
      commitWrite: vi.fn(),
      abortWrite: vi.fn(),
    });
    await import("./vault.worker");
    expect(scope.onmessage).not.toBeNull();

    scope.onmessage!(eventWith({ id: 1, method: "vault_status", args: {} }));
    scope.onmessage!(eventWith({ id: 2, method: "vault_status", args: {} }));

    await vi.waitFor(() => expect(scope.postMessage).toHaveBeenCalledTimes(2));
    expect(loadVaultWasm).toHaveBeenCalledTimes(1);
    expect(scope.postMessage.mock.calls[0]![0]).toEqual({
      id: 1,
      ok: true,
      value: { hasVault: false, unlocked: false },
      clipboardClear: false,
    });
    expect(scope.postMessage.mock.calls[1]![0]).toMatchObject({
      id: 2,
      ok: true,
    });
  });

  it("membalas lewat event.source bila sumber pesan adalah port", async () => {
    const call = vi
      .fn()
      .mockReturnValue(rpcResponse({ hasVault: false, unlocked: false }));
    loadVaultWasm.mockResolvedValue({
      call,
      commitWrite: vi.fn(),
      abortWrite: vi.fn(),
    });
    await import("./vault.worker");
    const source = { postMessage: vi.fn() };

    scope.onmessage!(
      eventWith({ id: 9, method: "vault_status", args: {} }, source),
    );

    await vi.waitFor(() => expect(source.postMessage).toHaveBeenCalledTimes(1));
    expect(source.postMessage.mock.calls[0]![0]).toMatchObject({
      id: 9,
      ok: true,
    });
    expect(scope.postMessage).not.toHaveBeenCalled();
  });

  it("mengembalikan INTERNAL saat inisialisasi gagal lalu mencoba lagi", async () => {
    loadVaultWasm.mockRejectedValueOnce(new Error("wasm hilang"));
    await import("./vault.worker");

    scope.onmessage!(eventWith({ id: 1, method: "vault_status", args: {} }));

    await vi.waitFor(() => expect(scope.postMessage).toHaveBeenCalledTimes(1));
    expect(scope.postMessage.mock.calls[0]![0]).toMatchObject({
      id: 1,
      ok: false,
      error: { code: "INTERNAL" },
      clipboardClear: false,
    });

    const call = vi
      .fn()
      .mockReturnValue(rpcResponse({ hasVault: false, unlocked: false }));
    loadVaultWasm.mockResolvedValueOnce({
      call,
      commitWrite: vi.fn(),
      abortWrite: vi.fn(),
    });
    scope.onmessage!(eventWith({ id: 2, method: "vault_status", args: {} }));

    await vi.waitFor(() => expect(scope.postMessage).toHaveBeenCalledTimes(2));
    expect(scope.postMessage.mock.calls[1]![0]).toMatchObject({
      id: 2,
      ok: true,
    });
    expect(loadVaultWasm).toHaveBeenCalledTimes(2);
  });

  it("mengabaikan pesan yang bukan permintaan", async () => {
    await import("./vault.worker");

    scope.onmessage!(eventWith({ halo: true }));
    await Promise.resolve();

    expect(loadVaultWasm).not.toHaveBeenCalled();
    expect(scope.postMessage).not.toHaveBeenCalled();
  });
});
