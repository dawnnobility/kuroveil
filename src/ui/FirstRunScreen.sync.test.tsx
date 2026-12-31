import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../lib/api";
import { defaultPrefs, usePrefs } from "../store/usePrefs";
import { useVault } from "../store/useVault";
import { installApiMock, makeSyncStatus } from "../test/api.mock";
import { FirstRunScreen } from "./FirstRunScreen";

const SYNC_CAPABILITIES = {
  biometric: false,
  autofill: false,
  nativeLanguage: false,
  sync: true,
};

function resetStore() {
  useVault.getState().stopSyncTimers();
  useVault.setState({
    phase: "firstRun",
    capabilities: { ...SYNC_CAPABILITIES },
    biometricUnlock: false,
    biometricAvailable: true,
    error: null,
    syncStatus: makeSyncStatus(),
    syncRunning: false,
    syncErrorCode: null,
    syncPrompt: null,
    toast: null,
  });
}

beforeEach(() => {
  resetStore();
  usePrefs.setState(defaultPrefs());
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  resetStore();
  usePrefs.setState(defaultPrefs());
});

describe("FirstRunScreen sinkronisasi", () => {
  it("menyembunyikan tautan Kode Penghubung saat kapabilitas sync false", () => {
    resetStore();
    useVault.setState({
      capabilities: { ...SYNC_CAPABILITIES, sync: false },
    });
    render(<FirstRunScreen />);

    expect(screen.queryByTestId("tombol-kode-penghubung")).toBeNull();
  });

  it("menggabung lewat Kode Penghubung lalu kata sandi cloud sampai brankas terbuka", async () => {
    const code = "KV1.abc123.def456";
    const cloudPassword = "kata-sandi-cloud-panjang";
    const active = makeSyncStatus({ active: true, revision: 1 });
    const mocks = installApiMock({
      status: async () => ({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      }),
      capabilities: async () => ({ ...SYNC_CAPABILITIES }),
      syncJoin: async () => ({ kind: "needPassword", syncStatus: active }),
      syncSubmitPassword: async () => ({
        kind: "done",
        changed: true,
        syncStatus: active,
      }),
      syncStatus: async () => active,
      listEntries: async () => [],
    });
    const user = userEvent.setup();
    render(<FirstRunScreen />);

    await user.click(
      screen.getByRole("button", { name: "Punya Kode Penghubung?" }),
    );
    expect(screen.getByTestId("dialog-kode-penghubung")).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("input-kode-penghubung"), {
      target: { value: `  ${code}\n ` },
    });
    await user.click(screen.getByTestId("tombol-gabung-kode"));

    await waitFor(() =>
      expect(mocks.syncJoin).toHaveBeenCalledWith(code),
    );
    expect(
      await screen.findByRole("heading", {
        name: "Kata sandi induk brankas cloud",
      }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("dialog-kode-penghubung")).toBeNull();
    expect(document.body.textContent).not.toContain(code);

    await user.type(screen.getByTestId("input-sandi-induk"), cloudPassword);
    await user.click(screen.getByTestId("tombol-kirim-sandi-induk"));

    await waitFor(() =>
      expect(mocks.syncSubmitPassword).toHaveBeenCalledWith(cloudPassword),
    );
    await waitFor(() =>
      expect(useVault.getState().phase).toBe("unlocked"),
    );
    expect(useVault.getState().syncPrompt).toBeNull();
    expect(document.body.textContent).not.toContain(cloudPassword);
    expect(screen.queryByDisplayValue(cloudPassword)).toBeNull();
  });

  it("menampilkan galat kode tidak valid dalam bahasa Indonesia", async () => {
    installApiMock({
      syncJoin: async () => {
        throw new ApiError("SYNC_CODE_INVALID", "Kode Penghubung tidak valid.");
      },
    });
    const user = userEvent.setup();
    render(<FirstRunScreen />);

    await user.click(
      screen.getByRole("button", { name: "Punya Kode Penghubung?" }),
    );
    await user.type(
      screen.getByTestId("input-kode-penghubung"),
      "KV1.salah",
    );
    await user.click(screen.getByTestId("tombol-gabung-kode"));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Kode Penghubung tidak valid.",
    );
    expect(screen.getByTestId("dialog-kode-penghubung")).toBeInTheDocument();
    expect(screen.getByTestId("input-kode-penghubung")).toHaveValue("");
  });

  it("kata sandi cloud salah menutup dialog sandi dan menampilkan galat di formulir", async () => {
    const active = makeSyncStatus({ active: true, revision: 1 });
    installApiMock({
      syncJoin: async () => ({ kind: "needPassword", syncStatus: active }),
      syncSubmitPassword: async () => {
        throw new ApiError(
          "INVALID_CREDENTIALS",
          "Kata sandi induk salah atau berkas rusak.",
        );
      },
    });
    const user = userEvent.setup();
    render(<FirstRunScreen />);

    await user.click(
      screen.getByRole("button", { name: "Punya Kode Penghubung?" }),
    );
    await user.type(
      screen.getByTestId("input-kode-penghubung"),
      "KV1.kode-benar",
    );
    await user.click(screen.getByTestId("tombol-gabung-kode"));
    await user.type(
      await screen.findByTestId("input-sandi-induk"),
      "sandi-salah-panjang",
    );
    await user.click(screen.getByTestId("tombol-kirim-sandi-induk"));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Kata sandi induk salah atau berkas rusak.",
    );
    expect(screen.getByTestId("dialog-kode-penghubung")).toBeInTheDocument();
    expect(screen.queryByTestId("dialog-kata-sandi-induk")).toBeNull();
    expect(document.body.textContent).not.toContain("sandi-salah-panjang");
  });
});
