import { describe, expect, it, vi } from "vitest";
import { registerServiceWorker } from "./registerSw";

describe("registerServiceWorker", () => {
  it("tidak mendaftarkan service worker di luar web", () => {
    const register = vi.fn();
    const onLoad = vi.fn((cb: () => void) => cb());
    registerServiceWorker({ isWeb: false, hasServiceWorker: true, onLoad, register });
    expect(onLoad).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
  });

  it("tidak mendaftarkan service worker saat browser tidak punya serviceWorker", () => {
    const register = vi.fn();
    const onLoad = vi.fn((cb: () => void) => cb());
    registerServiceWorker({ isWeb: true, hasServiceWorker: false, onLoad, register });
    expect(onLoad).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
  });

  it("mendaftarkan /sw.js saat window load di mode web", () => {
    const register = vi.fn().mockResolvedValue(undefined);
    registerServiceWorker({
      isWeb: true,
      hasServiceWorker: true,
      onLoad: (cb) => cb(),
      register,
    });
    expect(register).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith("/sw.js", { scope: "/" });
  });

  it("kegagalan registrasi tidak melempar ke pemanggil", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (event: PromiseRejectionEvent) => {
      unhandled.push(event.reason);
      event.preventDefault();
    };
    window.addEventListener("unhandledrejection", onUnhandled);
    const register = vi.fn().mockRejectedValue(new Error("ditolak"));
    try {
      expect(() =>
        registerServiceWorker({
          isWeb: true,
          hasServiceWorker: true,
          onLoad: (cb) => cb(),
          register,
        }),
      ).not.toThrow();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(register).toHaveBeenCalledTimes(1);
      expect(unhandled).toEqual([]);
    } finally {
      window.removeEventListener("unhandledrejection", onUnhandled);
    }
  });

  it("galat sinkron dari register juga ditelan", () => {
    const register = vi.fn(() => {
      throw new Error("gagal sinkron");
    });
    expect(() =>
      registerServiceWorker({
        isWeb: true,
        hasServiceWorker: true,
        onLoad: (cb) => cb(),
        register,
      }),
    ).not.toThrow();
    expect(register).toHaveBeenCalledTimes(1);
  });

  it("pemanggilan tanpa argumen di lingkungan uji tidak melakukan apa-apa", () => {
    expect(() => registerServiceWorker()).not.toThrow();
  });
});
