import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { defaultPrefs, usePrefs } from "./store/usePrefs";
import { useVault } from "./store/useVault";
import { installApiMock, makeSyncStatus } from "./test/api.mock";

const SYNC_CAPABILITIES = {
  biometric: false,
  autofill: false,
  nativeLanguage: false,
  sync: true,
};

const ACTIVE_STATUS = makeSyncStatus({ active: true, revision: 1 });

function resetStore() {
  useVault.getState().stopSyncTimers();
  useVault.setState({
    phase: "loading",
    capabilities: { ...SYNC_CAPABILITIES, sync: false },
    biometricUnlock: false,
    biometricAvailable: false,
    error: null,
    retryUntil: null,
    entries: [],
    allEntries: [],
    query: "",
    entriesLoading: false,
    toast: null,
    idleLockMs: null,
    lastActivityAt: 0,
    syncStatus: makeSyncStatus(),
    syncRunning: false,
    syncErrorCode: null,
    syncPrompt: null,
  });
}

beforeEach(() => {
  usePrefs.setState(defaultPrefs());
  resetStore();
});

afterEach(() => {
  cleanup();
  useVault.getState().stopSyncTimers();
  vi.restoreAllMocks();
  usePrefs.setState(defaultPrefs());
  resetStore();
});

describe("App sinkronisasi", () => {
  it("menyegarkan status dan menyinkronkan saat brankas terbuka, lalu saat online", async () => {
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
      capabilities: async () => ({ ...SYNC_CAPABILITIES }),
      syncStatus: async () => ACTIVE_STATUS,
      syncNow: async () => ({
        kind: "done",
        changed: false,
        syncStatus: ACTIVE_STATUS,
      }),
    });

    render(<App />);

    await waitFor(() => expect(mocks.syncStatus).toHaveBeenCalled());
    await waitFor(() => expect(mocks.syncNow).toHaveBeenCalledTimes(1));

    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => expect(mocks.syncNow).toHaveBeenCalledTimes(2));
    useVault.getState().stopSyncTimers();
  });

  it("menampilkan dialog pilihan pembungkus dan dialog kata sandi global saat unlocked", async () => {
    const active = makeSyncStatus({ active: true, revision: 2 });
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
      capabilities: async () => ({ ...SYNC_CAPABILITIES }),
      syncStatus: async () => makeSyncStatus(),
      syncSubmitWrapChoice: async () => ({
        kind: "done",
        changed: false,
        syncStatus: active,
      }),
    });
    const user = userEvent.setup();

    render(<App />);
    await waitFor(() => expect(useVault.getState().phase).toBe("unlocked"));

    act(() => {
      useVault.setState({
        syncPrompt: {
          kind: "wrapChoice",
          localWrapHash: "hash-lok",
          cloudWrapHash: "hash-cloud",
        },
      });
    });
    expect(screen.getByTestId("dialog-pilihan-pembungkus")).toBeInTheDocument();
    await user.click(screen.getByTestId("tombol-pilih-lokal"));
    await waitFor(() =>
      expect(mocks.syncSubmitWrapChoice).toHaveBeenCalledWith("local"),
    );
    await waitFor(() =>
      expect(
        screen.queryByTestId("dialog-pilihan-pembungkus"),
      ).not.toBeInTheDocument(),
    );

    act(() => {
      useVault.setState({
        syncPrompt: { kind: "password", purpose: "join" },
      });
    });
    expect(screen.getByTestId("dialog-kata-sandi-induk")).toBeInTheDocument();
    await user.click(screen.getByTestId("tombol-batal-sandi-induk"));
    await waitFor(() => expect(mocks.syncCancel).toHaveBeenCalledTimes(1));
    expect(useVault.getState().syncPrompt).toBeNull();
  });
});
