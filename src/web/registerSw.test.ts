import { describe, expect, it, vi } from "vitest";
import { registerServiceWorker } from "./registerSw";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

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

  it("mendaftarkan /sw.js dengan scope dan updateViaCache none", () => {
    const register = vi.fn().mockResolvedValue(undefined);
    registerServiceWorker({
      isWeb: true,
      hasServiceWorker: true,
      onLoad: (cb) => cb(),
      register,
    });
    expect(register).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith("/sw.js", {
      scope: "/",
      updateViaCache: "none",
    });
  });

  it("pemasangan pertama tidak memuat ulang halaman", async () => {
    const register = vi.fn().mockResolvedValue(undefined);
    const onControllerChange = vi.fn();
    const reload = vi.fn();
    registerServiceWorker({
      isWeb: true,
      hasServiceWorker: true,
      controlled: false,
      onLoad: (cb) => cb(),
      register,
      onControllerChange,
      reload,
    });
    await flush();
    expect(register).toHaveBeenCalledWith("/sw.js", {
      scope: "/",
      updateViaCache: "none",
    });
    expect(onControllerChange).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it("pembaruan pada halaman terkontrol memuat ulang sekali", async () => {
    const pemicu: { cb: (() => void) | null } = { cb: null };
    const register = vi.fn().mockResolvedValue(undefined);
    const onControllerChange = vi.fn((cb: () => void) => {
      pemicu.cb = cb;
    });
    const reload = vi.fn();
    registerServiceWorker({
      isWeb: true,
      hasServiceWorker: true,
      controlled: true,
      onLoad: (cb) => cb(),
      register,
      onControllerChange,
      reload,
    });
    await flush();
    expect(onControllerChange).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
    expect(pemicu.cb).not.toBeNull();
    pemicu.cb?.();
    pemicu.cb?.();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("kegagalan registrasi tidak melempar ke pemanggil", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (event: PromiseRejectionEvent) => {
      unhandled.push(event.reason);
      event.preventDefault();
    };
    window.addEventListener("unhandledrejection", onUnhandled);
    const register = vi.fn().mockRejectedValue(new Error("ditolak"));
    const onControllerChange = vi.fn();
    const reload = vi.fn();
    try {
      expect(() =>
        registerServiceWorker({
          isWeb: true,
          hasServiceWorker: true,
          controlled: true,
          onLoad: (cb) => cb(),
          register,
          onControllerChange,
          reload,
        }),
      ).not.toThrow();
      await flush();
      expect(register).toHaveBeenCalledTimes(1);
      expect(onControllerChange).not.toHaveBeenCalled();
      expect(reload).not.toHaveBeenCalled();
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
