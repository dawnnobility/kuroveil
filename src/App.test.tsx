import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { SESSION_POLL_MS, TOUCH_THROTTLE_MS } from "./lib/constants";
import { useVault } from "./store/useVault";
import { installApiMock } from "./test/api.mock";

function resetStore() {
  useVault.setState({
    phase: "loading",
    biometricUnlock: false,
    error: null,
    entries: [],
    query: "",
    entriesLoading: false,
    toast: null,
  });
}

beforeEach(() => {
  resetStore();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  resetStore();
});

describe("App", () => {
  it("menampilkan layar buat saat status firstRun", async () => {
    installApiMock({
      status: async () => ({
        hasVault: false,
        unlocked: false,
        biometricUnlock: false,
      }),
    });

    render(<App />);

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Buat kata sandi induk",
      }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("layar-buat")).toBeInTheDocument();
    expect(screen.getByTestId("veil-backdrop")).toHaveAttribute("data-open", "false");
  });

  it("menampilkan layar kunci saat status locked", async () => {
    installApiMock({
      status: async () => ({
        hasVault: true,
        unlocked: false,
        biometricUnlock: true,
      }),
    });

    render(<App />);

    expect(
      await screen.findByRole("heading", { level: 1, name: "Buka brankas" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("layar-kunci")).toBeInTheDocument();
    expect(screen.getByTestId("tombol-buka-sidik-jari")).toBeInTheDocument();
  });

  it("mengunci brankas saat polling sesi mengembalikan locked", async () => {
    vi.useFakeTimers();
    const mocks = installApiMock({
      status: async () => ({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      }),
      checkSession: async () => ({
        hasVault: true,
        unlocked: false,
        biometricUnlock: true,
      }),
    });

    render(<App />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(
      screen.getByRole("heading", { level: 1, name: "Brankas" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("layar-brankas")).toBeInTheDocument();
    expect(screen.getByTestId("veil-backdrop")).toHaveAttribute("data-open", "true");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SESSION_POLL_MS);
    });

    expect(mocks.checkSession).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("heading", { level: 1, name: "Buka brankas" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("veil-backdrop")).toHaveAttribute("data-open", "false");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SESSION_POLL_MS);
      window.dispatchEvent(new Event("pointerdown"));
    });

    expect(mocks.checkSession).toHaveBeenCalledTimes(1);
    expect(mocks.touchSession).not.toHaveBeenCalled();
  });

  it("menampilkan daftar brankas setelah unlock", async () => {
    installApiMock({
      status: async () => ({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      }),
      listEntries: async () => [
        { id: "e1", title: "Bank", username: "budi", hasNotes: false },
      ],
    });

    render(<App />);

    expect(await screen.findByTestId("daftar-entri")).toBeInTheDocument();
    expect(await screen.findByText("Bank")).toBeInTheDocument();
    expect(screen.getByTestId("layar-brankas")).toBeInTheDocument();
  });

  it("kembali ke layar kunci dan menghapus toast saat polling sesi mengembalikan locked", async () => {
    vi.useFakeTimers();
    const mocks = installApiMock({
      status: async () => ({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      }),
      checkSession: async () => ({
        hasVault: true,
        unlocked: false,
        biometricUnlock: true,
      }),
    });

    render(<App />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId("layar-brankas")).toBeInTheDocument();

    await act(async () => {
      useVault.getState().showToast("Nama pengguna disalin");
    });
    expect(screen.getByTestId("toast")).toHaveTextContent(
      "Nama pengguna disalin",
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SESSION_POLL_MS);
    });

    expect(mocks.checkSession).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("heading", { level: 1, name: "Buka brankas" }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("toast")).not.toBeInTheDocument();
    expect(useVault.getState().toast).toBeNull();
  });

  it("memeriksa sesi saat dokumen kembali terlihat", async () => {
    const mocks = installApiMock({
      status: async () => ({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      }),
      checkSession: async () => ({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      }),
    });
    render(<App />);
    expect(
      await screen.findByRole("heading", { level: 1, name: "Brankas" }),
    ).toBeInTheDocument();

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(mocks.checkSession).not.toHaveBeenCalled();

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(mocks.checkSession).toHaveBeenCalledTimes(1);
  });

  it("mengirim touch dengan throttle saat ada aktivitas", async () => {
    vi.useFakeTimers();
    const mocks = installApiMock({
      status: async () => ({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      }),
      checkSession: async () => ({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      }),
      touchSession: async () => ({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      }),
    });

    render(<App />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId("layar-brankas")).toBeInTheDocument();

    await act(async () => {
      window.dispatchEvent(new Event("pointerdown"));
    });
    expect(mocks.touchSession).toHaveBeenCalledTimes(1);

    await act(async () => {
      window.dispatchEvent(new Event("keydown"));
    });
    expect(mocks.touchSession).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(TOUCH_THROTTLE_MS);
    });
    await act(async () => {
      window.dispatchEvent(new Event("keydown"));
    });
    expect(mocks.touchSession).toHaveBeenCalledTimes(2);
  });
});
