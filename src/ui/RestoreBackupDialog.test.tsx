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
import { installApiMock, type ApiMock } from "../test/api.mock";
import { RestoreBackupDialog } from "./RestoreBackupDialog";

const BACKUP = '{"versi":3}';

const ORIGINAL_HANDLE_RESTORED = useVault.getState().handleRestored;
const ORIGINAL_HANDLE_LOCKED = useVault.getState().handleLocked;
const ORIGINAL_RELOAD = useVault.getState().reloadEntries;

function resetStore() {
  useVault.setState({
    phase: "unlocked",
    biometricUnlock: false,
    error: null,
    retryUntil: null,
    entries: [],
    allEntries: [],
    query: "",
    entriesLoading: false,
    toast: null,
  });
}

let mocks: ApiMock;

beforeEach(() => {
  resetStore();
  usePrefs.setState(defaultPrefs());
  mocks = installApiMock();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useVault.setState({
    handleRestored: ORIGINAL_HANDLE_RESTORED,
    handleLocked: ORIGINAL_HANDLE_LOCKED,
    reloadEntries: ORIGINAL_RELOAD,
  });
  resetStore();
  usePrefs.setState(defaultPrefs());
});

describe("RestoreBackupDialog", () => {
  it("mode replace tanpa opsi gabung memakai bahasa aktif dan menutup setelah sukses", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onRestored = vi.fn();
    usePrefs.getState().setLanguage("en");
    mocks.pickBackup.mockResolvedValue(BACKUP);
    mocks.restoreBackup.mockResolvedValue({
      mode: "replace",
      status: {
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      },
    });
    render(<RestoreBackupDialog onClose={onClose} onRestored={onRestored} />);

    expect(screen.getByTestId("tombol-pilih-cadangan")).toHaveFocus();
    expect(screen.queryByTestId("mode-pulihkan-replace")).not.toBeInTheDocument();
    expect(screen.queryByTestId("mode-pulihkan-merge")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("tombol-pilih-cadangan"));
    const input = await screen.findByTestId("input-sandi-pulihkan");
    expect(input).toHaveFocus();
    expect(mocks.pickBackup).toHaveBeenCalledWith("en");

    fireEvent.change(input, { target: { value: "sandi-cadangan" } });
    await user.click(screen.getByTestId("tombol-pulihkan-cadangan-submit"));

    await waitFor(() =>
      expect(mocks.restoreBackup).toHaveBeenCalledWith(
        BACKUP,
        "sandi-cadangan",
        "replace",
      ),
    );
    await waitFor(() => expect(onRestored).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(useVault.getState().phase).toBe("unlocked");
    await waitFor(() => expect(mocks.listEntries).toHaveBeenCalled());
  });

  it("pickBackup null tetap membuka dialog pilih berkas", async () => {
    const user = userEvent.setup();
    mocks.pickBackup.mockResolvedValue(null);
    render(<RestoreBackupDialog allowMerge onClose={vi.fn()} />);

    await user.click(screen.getByTestId("tombol-pilih-cadangan"));

    await waitFor(() =>
      expect(mocks.pickBackup).toHaveBeenCalledWith("id"),
    );
    expect(
      screen.queryByTestId("input-sandi-pulihkan"),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("tombol-pilih-cadangan")).toBeEnabled();
  });

  it("mode merge menampilkan hasil gabung, memuat ulang daftar, dan tidak memanggil handleRestored", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onRestored = vi.fn();
    const reloadSpy = vi.fn(async () => {});
    const restoredSpy = vi.fn();
    useVault.setState({
      reloadEntries: reloadSpy,
      handleRestored: restoredSpy,
    });
    mocks.pickBackup.mockResolvedValue(BACKUP);
    mocks.restoreBackup.mockResolvedValue({
      mode: "merge",
      added: 2,
      updated: 1,
      unchanged: 3,
      removed: 4,
    });
    render(<RestoreBackupDialog allowMerge onClose={onClose} onRestored={onRestored} />);

    expect(screen.getByTestId("mode-pulihkan-replace")).toBeChecked();
    expect(screen.getByTestId("mode-pulihkan-merge")).not.toBeChecked();

    await user.click(screen.getByTestId("tombol-pilih-cadangan"));
    const input = await screen.findByTestId("input-sandi-pulihkan");
    fireEvent.change(input, { target: { value: "sandi-cadangan" } });
    await user.click(screen.getByTestId("mode-pulihkan-merge"));
    expect(screen.getByTestId("mode-pulihkan-merge")).toBeChecked();
    await user.click(screen.getByTestId("tombol-pulihkan-cadangan-submit"));

    await waitFor(() =>
      expect(mocks.restoreBackup).toHaveBeenCalledWith(
        BACKUP,
        "sandi-cadangan",
        "merge",
      ),
    );
    const summary = await screen.findByTestId("hasil-gabung");
    expect(summary).toHaveTextContent("2 ditambah");
    expect(summary).toHaveTextContent("1 diperbarui");
    expect(summary).toHaveTextContent("3 tetap");
    expect(summary).toHaveTextContent("4 entri dihapus mengikuti cadangan");
    expect(useVault.getState().toast?.message).toBe(
      "Cadangan digabung: 2 ditambah, 1 diperbarui, 3 tetap.",
    );
    await waitFor(() => expect(reloadSpy).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onRestored).toHaveBeenCalledTimes(1));
    expect(restoredSpy).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    await user.click(screen.getByTestId("tombol-tutup-hasil-gabung"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("mode replace dengan opsi gabung tetap mengirim replace dan menutup dialog", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const restoredSpy = vi.fn((status) => ORIGINAL_HANDLE_RESTORED(status));
    useVault.setState({ handleRestored: restoredSpy });
    mocks.pickBackup.mockResolvedValue(BACKUP);
    mocks.restoreBackup.mockResolvedValue({
      mode: "replace",
      status: {
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      },
    });
    render(<RestoreBackupDialog allowMerge onClose={onClose} />);

    await user.click(screen.getByTestId("tombol-pilih-cadangan"));
    const input = await screen.findByTestId("input-sandi-pulihkan");
    fireEvent.change(input, { target: { value: "sandi-cadangan" } });
    await user.click(screen.getByTestId("tombol-pulihkan-cadangan-submit"));

    await waitFor(() =>
      expect(mocks.restoreBackup).toHaveBeenCalledWith(
        BACKUP,
        "sandi-cadangan",
        "replace",
      ),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(restoredSpy).toHaveBeenCalledWith({
      hasVault: true,
      unlocked: true,
      biometricUnlock: false,
    });
  });

  it("galat cadangan tidak valid tampil dan dialog tetap terbuka", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    mocks.pickBackup.mockResolvedValue(BACKUP);
    mocks.restoreBackup.mockRejectedValue(
      new ApiError("INVALID_BACKUP", "Berkas cadangan tidak valid."),
    );
    render(<RestoreBackupDialog onClose={onClose} />);

    await user.click(screen.getByTestId("tombol-pilih-cadangan"));
    const input = await screen.findByTestId("input-sandi-pulihkan");
    fireEvent.change(input, { target: { value: "sandi-salah" } });
    await user.click(screen.getByTestId("tombol-pulihkan-cadangan-submit"));

    expect(
      await screen.findByText("Berkas cadangan tidak valid."),
    ).toBeInTheDocument();
    expect(screen.getByTestId("input-sandi-pulihkan")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("TOO_MANY_ATTEMPTS menampilkan hitung mundur dan menonaktifkan tombol", async () => {
    const user = userEvent.setup();
    mocks.pickBackup.mockResolvedValue(BACKUP);
    mocks.restoreBackup.mockRejectedValue(
      new ApiError("TOO_MANY_ATTEMPTS", "Terlalu banyak percobaan.", 5),
    );
    render(<RestoreBackupDialog onClose={vi.fn()} />);

    await user.click(screen.getByTestId("tombol-pilih-cadangan"));
    const input = await screen.findByTestId("input-sandi-pulihkan");
    fireEvent.change(input, { target: { value: "salah" } });
    await user.click(screen.getByTestId("tombol-pulihkan-cadangan-submit"));

    const alert = await screen.findByTestId("galat-pulihkan-cadangan");
    expect(alert.textContent).toMatch(
      /Terlalu banyak percobaan\. Coba lagi dalam \d+ detik\./,
    );
    expect(screen.getByTestId("tombol-pulihkan-cadangan-submit")).toBeDisabled();
  });

  it("LOCKED memanggil handleLocked dan menutup dialog", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    mocks.pickBackup.mockResolvedValue(BACKUP);
    mocks.restoreBackup.mockRejectedValue(
      new ApiError("LOCKED", "Brankas terkunci."),
    );
    render(<RestoreBackupDialog onClose={onClose} />);

    await user.click(screen.getByTestId("tombol-pilih-cadangan"));
    const input = await screen.findByTestId("input-sandi-pulihkan");
    fireEvent.change(input, { target: { value: "sandi" } });
    await user.click(screen.getByTestId("tombol-pulihkan-cadangan-submit"));

    await waitFor(() => expect(useVault.getState().phase).toBe("locked"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
