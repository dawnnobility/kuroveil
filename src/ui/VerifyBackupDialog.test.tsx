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
import { VerifyBackupDialog } from "./VerifyBackupDialog";

const BACKUP = '{"versi":3}';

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
  resetStore();
  usePrefs.setState(defaultPrefs());
});

describe("VerifyBackupDialog", () => {
  it("memeriksa cadangan yang sama tanpa mengubah brankas lalu menampilkan hasil", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    mocks.verifyBackup.mockResolvedValue({
      entries: 12,
      schema: 3,
      sameVault: true,
    });
    render(<VerifyBackupDialog backupJson={BACKUP} onClose={onClose} />);

    const input = screen.getByTestId("input-sandi-uji-cadangan");
    expect(input).toHaveFocus();
    await user.type(input, "sandi-cadangan");
    await user.click(screen.getByTestId("tombol-submit-uji-cadangan"));

    await waitFor(() =>
      expect(mocks.verifyBackup).toHaveBeenCalledWith(
        BACKUP,
        "sandi-cadangan",
      ),
    );
    const result = await screen.findByTestId("hasil-uji-cadangan");
    expect(result).toHaveTextContent("12 entri");
    expect(result).toHaveTextContent("Skema 3");
    expect(result).toHaveTextContent("Dari brankas ini.");
    expect(
      screen.queryByTestId("input-sandi-uji-cadangan"),
    ).not.toBeInTheDocument();
    expect(mocks.restoreBackup).not.toHaveBeenCalled();
    expect(mocks.listEntries).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId("tombol-tutup-uji-cadangan")).toHaveFocus();

    await user.click(screen.getByTestId("tombol-tutup-uji-cadangan"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("menampilkan hasil untuk brankas lain", async () => {
    const user = userEvent.setup();
    mocks.verifyBackup.mockResolvedValue({
      entries: 1,
      schema: 2,
      sameVault: false,
    });
    render(<VerifyBackupDialog backupJson={BACKUP} onClose={vi.fn()} />);

    await user.type(screen.getByTestId("input-sandi-uji-cadangan"), "sandi");
    await user.click(screen.getByTestId("tombol-submit-uji-cadangan"));

    const result = await screen.findByTestId("hasil-uji-cadangan");
    expect(result).toHaveTextContent("1 entri");
    expect(result).toHaveTextContent("Skema 2");
    expect(result).toHaveTextContent("Dari brankas lain.");
  });

  it("menampilkan pesan sandi salah dan tetap membuka dialog", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    mocks.verifyBackup.mockRejectedValue(
      new ApiError(
        "INVALID_CREDENTIALS",
        "Kata sandi induk salah atau berkas rusak.",
      ),
    );
    render(<VerifyBackupDialog backupJson={BACKUP} onClose={onClose} />);

    await user.type(screen.getByTestId("input-sandi-uji-cadangan"), "salah");
    await user.click(screen.getByTestId("tombol-submit-uji-cadangan"));

    expect(
      await screen.findByText("Kata sandi induk salah atau berkas rusak."),
    ).toBeInTheDocument();
    expect(screen.getByTestId("dialog-uji-cadangan")).toBeInTheDocument();
    expect(screen.getByTestId("input-sandi-uji-cadangan")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("menampilkan hitung mundur dan menonaktifkan tombol setelah terlalu banyak percobaan", async () => {
    const user = userEvent.setup();
    mocks.verifyBackup.mockRejectedValue(
      new ApiError("TOO_MANY_ATTEMPTS", "Terlalu banyak percobaan.", 5),
    );
    render(<VerifyBackupDialog backupJson={BACKUP} onClose={vi.fn()} />);

    await user.type(screen.getByTestId("input-sandi-uji-cadangan"), "salah");
    await user.click(screen.getByTestId("tombol-submit-uji-cadangan"));

    const alert = await screen.findByTestId("galat-uji-cadangan");
    expect(alert.textContent).toMatch(
      /Terlalu banyak percobaan\. Coba lagi dalam \d detik\./,
    );
    expect(screen.getByTestId("tombol-submit-uji-cadangan")).toBeDisabled();
  });

  it("LOCKED memanggil handleLocked dan menutup dialog", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    mocks.verifyBackup.mockRejectedValue(
      new ApiError("LOCKED", "Brankas terkunci."),
    );
    render(<VerifyBackupDialog backupJson={BACKUP} onClose={onClose} />);

    await user.type(screen.getByTestId("input-sandi-uji-cadangan"), "sandi");
    await user.click(screen.getByTestId("tombol-submit-uji-cadangan"));

    await waitFor(() => expect(useVault.getState().phase).toBe("locked"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("tombol Batal dan Escape menutup dialog saat tidak sibuk", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<VerifyBackupDialog backupJson={BACKUP} onClose={onClose} />);

    await user.click(screen.getByTestId("tombol-batal-uji-cadangan"));
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
