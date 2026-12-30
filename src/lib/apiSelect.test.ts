import { afterEach, describe, expect, it, vi } from "vitest";

class StubWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;

  postMessage(): void {}

  terminate(): void {}

  addEventListener(): void {}

  removeEventListener(): void {}

  dispatchEvent(): boolean {
    return true;
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("pemilihan adapter api", () => {
  it("memakai adapter web saat __KUROVEIL_WEB__ bernilai true", async () => {
    vi.stubGlobal("Worker", StubWorker);
    vi.stubGlobal("__KUROVEIL_WEB__", true);
    vi.resetModules();

    const { api } = await import("./api");

    await expect(api.capabilities()).resolves.toEqual({
      biometric: false,
      autofill: false,
      nativeLanguage: false,
      sync: false,
    });
    await expect(api.biometricAvailable()).resolves.toBe(false);
    await expect(api.verifyBiometric("entri-1")).rejects.toMatchObject({
      code: "UNSUPPORTED",
    });
  });

  it("memakai adapter Tauri saat __KUROVEIL_WEB__ bernilai false", async () => {
    vi.stubGlobal("__KUROVEIL_WEB__", false);
    vi.resetModules();

    const { api } = await import("./api");

    await expect(api.capabilities()).resolves.toEqual({
      biometric: true,
      autofill: true,
      nativeLanguage: true,
      sync: false,
    });
    await expect(api.lifecycle(true)).resolves.toBeNull();
  });

  it("memakai adapter Tauri saat __KUROVEIL_WEB__ tidak didefinisikan", async () => {
    vi.resetModules();

    const { api } = await import("./api");

    await expect(api.capabilities()).resolves.toMatchObject({
      biometric: true,
    });
  });
});
