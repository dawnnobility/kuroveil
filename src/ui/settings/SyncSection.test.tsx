import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../lib/api";
import type { Capabilities } from "../../lib/api";
import type { SyncFlowResult, SyncStatusView } from "../../lib/types";
import { defaultPrefs, usePrefs } from "../../store/usePrefs";
import { useVault } from "../../store/useVault";
import { installApiMock, makeSyncStatus } from "../../test/api.mock";
import { SyncSection } from "./SyncSection";

const SYNC_CAPABILITIES: Capabilities = {
  biometric: true,
  autofill: true,
  nativeLanguage: true,
  sync: true,
};

const CONTOH_KODE =
  "KV1.0123456789abcdef0123456789abcdef.abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG";

function setSyncState(
  syncStatus: Partial<SyncStatusView>,
  extra: {
    syncRunning?: boolean;
    syncErrorCode?: string | null;
  } = {},
) {
  useVault.setState({
    phase: "unlocked",
    capabilities: SYNC_CAPABILITIES,
    syncStatus: makeSyncStatus(syncStatus),
    syncRunning: extra.syncRunning ?? false,
    syncErrorCode: (extra.syncErrorCode ?? null) as never,
    syncPrompt: null,
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function doneResult(syncStatus: Partial<SyncStatusView>): SyncFlowResult {
  return {
    kind: "done",
    changed: false,
    syncStatus: makeSyncStatus(syncStatus),
  };
}

function resetStore() {
  useVault.getState().stopSyncTimers();
  useVault.setState({
    phase: "loading",
    capabilities: {
      biometric: true,
      autofill: true,
      nativeLanguage: true,
      sync: false,
    },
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
  vi.unstubAllGlobals();
  resetStore();
  usePrefs.setState(defaultPrefs());
});

describe("SyncSection", () => {
  it("menampilkan tombol aktifkan saat belum aktif dan meminta kata sandi induk dulu", async () => {
    setSyncState({ active: false });
    const mocks = installApiMock({
      syncEnable: async () => {
        throw new ApiError(
          "INVALID_CREDENTIALS",
          "Kata sandi induk salah atau berkas rusak.",
        );
      },
    });
    const user = userEvent.setup();
    render(<SyncSection />);

    expect(
      screen.getByRole("button", { name: "Aktifkan sinkronisasi" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Cloudflare/)).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Aktifkan sinkronisasi" }),
    );
    expect(screen.getByTestId("dialog-kata-sandi-induk")).toBeInTheDocument();

    const input = screen.getByTestId("input-sandi-induk");
    expect(input).toHaveAttribute("type", "password");
    expect(input).toHaveAttribute("autocomplete", "current-password");
    await user.type(input, "sandi-salah-sekali");
    await user.click(screen.getByTestId("tombol-kirim-sandi-induk"));

    await waitFor(() =>
      expect(mocks.syncEnable).toHaveBeenCalledWith("sandi-salah-sekali"),
    );
    expect(await screen.findByTestId("galat-sandi-induk")).toHaveTextContent(
      "Kata sandi induk salah atau berkas rusak.",
    );
    expect(screen.getByTestId("dialog-kata-sandi-induk")).toBeInTheDocument();
    expect(input).toHaveValue("");
    expect(document.body.textContent).not.toContain("sandi-salah-sekali");
  });

  it("menampilkan status dan tombol kode hanya setelah terkonfirmasi", async () => {
    setSyncState({ active: true, revision: null });
    installApiMock();
    const user = userEvent.setup();

    render(<SyncSection />);
    expect(screen.getByTestId("status-sinkronisasi")).toHaveTextContent(
      "Aktif, menunggu unggahan pertama",
    );
    expect(screen.queryByTestId("tombol-lihat-kode")).toBeNull();
    expect(screen.queryByTestId("tombol-salin-kode")).toBeNull();
    expect(screen.queryByTestId("kode-penghubung")).toBeNull();

    cleanup();
    setSyncState({ active: true, revision: 1, dirty: false });
    const refreshed = makeSyncStatus({ active: true, revision: 1 });
    const mocks = installApiMock({
      syncConnectCode: async () => CONTOH_KODE,
      syncStatus: async () => refreshed,
    });
    render(<SyncSection />);

    expect(screen.getByTestId("status-sinkronisasi")).toHaveTextContent(
      "Tersinkron",
    );
    expect(screen.getByTestId("kode-penghubung")).toHaveTextContent("••••••");
    expect(screen.getByTestId("kode-penghubung")).not.toHaveTextContent(CONTOH_KODE);

    await user.click(screen.getByTestId("tombol-lihat-kode"));
    expect(screen.getByTestId("dialog-kata-sandi-induk")).toBeInTheDocument();
    const input = screen.getByTestId("input-sandi-induk");
    await user.type(input, "kata-sandi-induk-benar");
    await user.click(screen.getByTestId("tombol-kirim-sandi-induk"));

    await waitFor(() =>
      expect(mocks.syncConnectCode).toHaveBeenCalledWith(
        "kata-sandi-induk-benar",
      ),
    );
    expect(await screen.findByTestId("kode-penghubung")).toHaveTextContent(
      CONTOH_KODE,
    );
    expect(mocks.syncStatus).toHaveBeenCalled();
    expect(screen.queryByTestId("dialog-kata-sandi-induk")).toBeNull();
    expect(document.body.textContent).not.toContain("kata-sandi-induk-benar");
    expect(
      screen.queryByDisplayValue("kata-sandi-induk-benar"),
    ).toBeNull();
  });

  it("status 401 menampilkan peringatan kode perlu diperbarui dan aksi tersedia", async () => {
    setSyncState({ active: true, revision: 3, dirty: false });
    const mocks = installApiMock({
      syncNow: async () => {
        throw new ApiError(
          "SYNC_UNAUTHORIZED",
          "Kode Penghubung sudah tidak berlaku di cloud.",
        );
      },
    });
    const user = userEvent.setup();
    render(<SyncSection />);

    await user.click(screen.getByTestId("tombol-sinkronkan-sekarang"));
    await waitFor(() => expect(mocks.syncNow).toHaveBeenCalledTimes(1));

    const warning = await screen.findByTestId(
      "peringatan-kode-perlu-diperbarui",
    );
    expect(warning).toHaveTextContent("Kode perlu diperbarui");
    expect(warning).toHaveTextContent(
      "Kode Penghubung sudah tidak berlaku di cloud.",
    );
    expect(
      within(warning).getByTestId("tombol-lepas-sinkronisasi"),
    ).toBeInTheDocument();
    expect(
      within(warning).getByTestId("tombol-hubungkan-ulang"),
    ).toBeInTheDocument();
    expect(useVault.getState().syncErrorCode).toBe("SYNC_UNAUTHORIZED");
  });

  it("menampilkan status dirty, kunci tertunda, dan sedang menyinkronkan", async () => {
    installApiMock();

    setSyncState({ active: true, revision: 2, dirty: true });
    const view = render(<SyncSection />);
    expect(screen.getByTestId("status-sinkronisasi")).toHaveTextContent(
      "Ada perubahan menunggu",
    );

    act(() => setSyncState({ active: true, revision: 2, pendingKey: true }));
    expect(screen.getByTestId("status-sinkronisasi")).toHaveTextContent(
      "Kode baru belum aktif",
    );
    expect(screen.queryByTestId("tombol-ganti-kode")).toBeNull();
    expect(screen.queryByTestId("kode-penghubung")).toBeNull();
    expect(
      screen.queryByTestId("tombol-lihat-kode"),
    ).toBeNull();

    act(() => setSyncState({ active: true, revision: 2 }, { syncRunning: true }));
    expect(screen.getByTestId("status-sinkronisasi")).toHaveTextContent(
      "Sedang menyinkronkan",
    );
  });

  it("menyalin kode lewat papan klip lalu menyembunyikannya lagi dan memberi toast saat gagal", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setSyncState({ active: true, revision: 1 });
    installApiMock({
      syncConnectCode: async () => CONTOH_KODE,
      syncStatus: async () => makeSyncStatus({ active: true, revision: 1 }),
    });
    const user = userEvent.setup();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    render(<SyncSection />);

    await user.click(screen.getByTestId("tombol-salin-kode"));
    await user.type(screen.getByTestId("input-sandi-induk"), "sandi-benar-123");
    await user.click(screen.getByTestId("tombol-kirim-sandi-induk"));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(CONTOH_KODE));
    await waitFor(() =>
      expect(useVault.getState().toast?.message).toBe(
        "Kode Penghubung disalin.",
      ),
    );
    await waitFor(() =>
      expect(screen.queryByTestId("dialog-kata-sandi-induk")).toBeNull(),
    );
    expect(screen.getByTestId("kode-penghubung")).toHaveTextContent("••••••");
    expect(document.body.textContent).not.toContain(CONTOH_KODE);

    writeText.mockRejectedValueOnce(new Error("ditolak"));
    await user.click(screen.getByTestId("tombol-salin-kode"));
    await user.type(screen.getByTestId("input-sandi-induk"), "sandi-benar-123");
    await user.click(screen.getByTestId("tombol-kirim-sandi-induk"));
    await waitFor(() =>
      expect(useVault.getState().toast?.message).toBe(
        "Gagal menyalin Kode Penghubung. Salin manual.",
      ),
    );
  });

  it("menjalankan ganti kode, lepas lokal, matikan, dan hubungkan ulang lewat alur masing-masing", async () => {
    setSyncState({ active: true, revision: 4 });
    const activeStatus = makeSyncStatus({ active: true, revision: 5 });
    const mocks = installApiMock({
      syncRotate: async () => doneResult({ active: true, revision: 5, pendingKey: true }),
      syncDetachLocal: async () => doneResult({ active: false }),
      syncDisable: async () => doneResult({ active: false }),
      syncReconnect: async () => doneResult({ active: true, revision: 6 }),
      syncStatus: async () => makeSyncStatus({ active: true, revision: 5 }),
    });
    const user = userEvent.setup();
    render(<SyncSection />);

    await user.click(screen.getByTestId("tombol-ganti-kode"));
    await user.type(screen.getByTestId("input-sandi-induk"), "sandi-rotate");
    await user.click(screen.getByTestId("tombol-kirim-sandi-induk"));
    await waitFor(() =>
      expect(mocks.syncRotate).toHaveBeenCalledWith("sandi-rotate"),
    );
    await waitFor(() =>
      expect(screen.queryByTestId("dialog-kata-sandi-induk")).toBeNull(),
    );

    act(() => setSyncState({ active: true, revision: 4 }));
    mocks.syncStatus.mockResolvedValue(activeStatus);

    await user.click(screen.getByTestId("tombol-hubungkan-ulang"));
    const form = screen.getByTestId("form-kode-penghubung");
    await user.type(
      within(form).getByTestId("input-kode-penghubung"),
      "KV1.kode-baru",
    );
    await user.click(within(form).getByTestId("tombol-gabung-kode"));
    expect(screen.getByTestId("dialog-kata-sandi-induk")).toBeInTheDocument();
    await user.type(screen.getByTestId("input-sandi-induk"), "sandi-baru");
    await user.click(screen.getByTestId("tombol-kirim-sandi-induk"));
    await waitFor(() =>
      expect(mocks.syncReconnect).toHaveBeenCalledWith(
        "KV1.kode-baru",
        "sandi-baru",
      ),
    );
    await waitFor(() =>
      expect(screen.queryByTestId("form-kode-penghubung")).toBeNull(),
    );

    act(() => setSyncState({ active: true, revision: 4 }));
    await user.click(screen.getByTestId("tombol-lepas-sinkronisasi"));
    expect(screen.getByTestId("dialog-konfirmasi")).toBeInTheDocument();
    await user.click(screen.getByTestId("tombol-konfirmasi"));
    await waitFor(() =>
      expect(mocks.syncDetachLocal).toHaveBeenCalledTimes(1),
    );

    act(() => setSyncState({ active: true, revision: 4 }));
    mocks.syncStatus.mockResolvedValue(activeStatus);
    await user.click(screen.getByTestId("tombol-matikan-sinkronisasi"));
    await user.click(screen.getByTestId("tombol-konfirmasi"));
    expect(screen.getByTestId("dialog-kata-sandi-induk")).toBeInTheDocument();
    await user.type(screen.getByTestId("input-sandi-induk"), "sandi-matikan");
    await user.click(screen.getByTestId("tombol-kirim-sandi-induk"));
    await waitFor(() =>
      expect(mocks.syncDisable).toHaveBeenCalledWith("sandi-matikan"),
    );
  });

  it("menampilkan status sibuk saat kode sedang diambil dan menolak kiriman kedua", async () => {
    setSyncState({ active: true, revision: 1, dirty: false });
    const pending = deferred<string>();
    const mocks = installApiMock({
      syncConnectCode: vi.fn(() => pending.promise),
      syncStatus: async () => makeSyncStatus({ active: true, revision: 1 }),
    });
    const user = userEvent.setup();
    render(<SyncSection />);

    await user.click(screen.getByTestId("tombol-lihat-kode"));
    const input = screen.getByTestId("input-sandi-induk");
    await user.type(input, "kata-sandi-induk-benar");
    await user.click(screen.getByTestId("tombol-kirim-sandi-induk"));
    await waitFor(() =>
      expect(mocks.syncConnectCode).toHaveBeenCalledTimes(1),
    );

    const dialog = screen.getByTestId("dialog-kata-sandi-induk");
    const submit = screen.getByTestId("tombol-kirim-sandi-induk");
    expect(dialog).toHaveAttribute("aria-busy", "true");
    expect(submit).toBeDisabled();
    expect(input).toBeDisabled();
    fireEvent.click(submit);
    fireEvent.submit(input.closest("form")!);
    expect(mocks.syncConnectCode).toHaveBeenCalledTimes(1);
    expect(mocks.syncConnectCode).not.toHaveBeenCalledWith("");

    await act(async () => {
      pending.resolve(CONTOH_KODE);
    });
    await waitFor(() =>
      expect(screen.getByTestId("kode-penghubung")).toHaveTextContent(
        CONTOH_KODE,
      ),
    );
    expect(screen.queryByTestId("dialog-kata-sandi-induk")).toBeNull();
  });

  it("membatalkan dialog saat kode masih diambil tidak menampilkan kode atau galat", async () => {
    setSyncState({ active: true, revision: 1, dirty: false });
    const pending = deferred<string>();
    installApiMock({
      syncConnectCode: vi.fn(() => pending.promise),
      syncStatus: async () => makeSyncStatus({ active: true, revision: 1 }),
    });
    const user = userEvent.setup();
    render(<SyncSection />);

    await user.click(screen.getByTestId("tombol-lihat-kode"));
    await user.type(screen.getByTestId("input-sandi-induk"), "sandi-batal");
    await user.click(screen.getByTestId("tombol-kirim-sandi-induk"));
    await waitFor(() =>
      expect(screen.getByTestId("dialog-kata-sandi-induk")).toHaveAttribute(
        "aria-busy",
        "true",
      ),
    );
    const cancel = screen.getByTestId("tombol-batal-sandi-induk");
    expect(cancel).toBeEnabled();
    await user.click(cancel);

    expect(screen.queryByTestId("dialog-kata-sandi-induk")).toBeNull();
    await act(async () => {
      pending.resolve(CONTOH_KODE);
      await pending.promise;
    });
    expect(screen.getByTestId("kode-penghubung")).toHaveTextContent("••••••");
    expect(document.body.textContent).not.toContain(CONTOH_KODE);
    expect(screen.queryByTestId("galat-sandi-induk")).toBeNull();
  });

  it("menutup dialog lewat Escape saat kode masih diambil tanpa menampilkan galat", async () => {
    setSyncState({ active: true, revision: 1, dirty: false });
    const pending = deferred<string>();
    installApiMock({
      syncConnectCode: vi.fn(() => pending.promise),
      syncStatus: async () => makeSyncStatus({ active: true, revision: 1 }),
    });
    const user = userEvent.setup();
    render(<SyncSection />);

    await user.click(screen.getByTestId("tombol-lihat-kode"));
    await user.type(screen.getByTestId("input-sandi-induk"), "sandi-escape");
    await user.click(screen.getByTestId("tombol-kirim-sandi-induk"));
    await waitFor(() =>
      expect(screen.getByTestId("dialog-kata-sandi-induk")).toHaveAttribute(
        "aria-busy",
        "true",
      ),
    );
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByTestId("dialog-kata-sandi-induk")).toBeNull(),
    );

    await act(async () => {
      pending.reject(new ApiError("INVALID_CREDENTIALS", "sandi salah"));
      await pending.promise.catch(() => undefined);
    });
    expect(screen.queryByTestId("dialog-kata-sandi-induk")).toBeNull();
    expect(screen.queryByTestId("galat-sandi-induk")).toBeNull();
    expect(screen.getByTestId("kode-penghubung")).toHaveTextContent("••••••");
  });
});
