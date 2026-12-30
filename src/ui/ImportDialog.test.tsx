import { StrictMode } from "react";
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
import type { ImportPreview } from "../lib/types";
import { defaultPrefs, usePrefs } from "../store/usePrefs";
import { useVault } from "../store/useVault";
import { installApiMock, type ApiMock } from "../test/api.mock";
import { ImportDialog } from "./ImportDialog";

const PREVIEW: ImportPreview = {
  token: "tok-1",
  totalRows: 10,
  importable: 4,
  duplicates: 2,
  skipped: 3,
  totpSkipped: 1,
};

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

describe("ImportDialog", () => {
  it("menampilkan hitungan pratinjau dan menonaktifkan tombol tanpa sandi atau tanpa entri", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <ImportDialog
        preview={{ ...PREVIEW, importable: 0 }}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByTestId("input-sandi-impor")).toHaveFocus();
    expect(screen.getByTestId("impor-total")).toHaveTextContent("Total baris");
    expect(screen.getByTestId("impor-total")).toHaveTextContent("10");
    expect(screen.getByTestId("impor-bisa")).toHaveTextContent("Bisa diimpor");
    expect(screen.getByTestId("impor-bisa")).toHaveTextContent("0");
    expect(screen.getByTestId("impor-duplikat")).toHaveTextContent("2");
    expect(screen.getByTestId("impor-dilewati")).toHaveTextContent("3");
    expect(screen.getByTestId("impor-totp")).toHaveTextContent(
      "2FA dilewati",
    );
    expect(screen.getByTestId("impor-totp")).toHaveTextContent("1");
    expect(screen.getByTestId("tombol-impor-terapkan")).toBeDisabled();

    await user.type(screen.getByTestId("input-sandi-impor"), "sandi");
    expect(screen.getByTestId("tombol-impor-terapkan")).toBeDisabled();

    rerender(<ImportDialog preview={PREVIEW} onClose={vi.fn()} />);
    expect(screen.getByTestId("tombol-impor-terapkan")).toBeEnabled();
  });

  it("mengimpor dengan sandi, menampilkan hasil, memuat ulang daftar, lalu menutup tanpa membatalkan", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    mocks.importApply.mockResolvedValue({
      imported: 4,
      skippedDuplicates: 2,
    });
    const { unmount } = render(
      <ImportDialog preview={PREVIEW} onClose={onClose} />,
    );

    await user.type(screen.getByTestId("input-sandi-impor"), "sandi-induk");
    await user.click(screen.getByTestId("tombol-impor-terapkan"));

    await waitFor(() =>
      expect(mocks.importApply).toHaveBeenCalledWith("tok-1", "sandi-induk"),
    );
    const result = await screen.findByTestId("hasil-impor");
    expect(result).toHaveTextContent("4 entri diimpor.");
    expect(result).toHaveTextContent("2 duplikat dilewati.");
    await waitFor(() => expect(mocks.listEntries).toHaveBeenCalled());
    expect(onClose).not.toHaveBeenCalled();
    expect(mocks.importCancel).not.toHaveBeenCalled();

    await user.click(screen.getByTestId("tombol-tutup-impor"));
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount();
    expect(mocks.importCancel).not.toHaveBeenCalled();
  });

  it("tombol Batal memanggil importCancel sekali lalu menutup", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const { unmount } = render(
      <ImportDialog preview={PREVIEW} onClose={onClose} />,
    );

    await user.click(screen.getByTestId("tombol-batal-impor"));

    await waitFor(() =>
      expect(mocks.importCancel).toHaveBeenCalledWith("tok-1"),
    );
    expect(mocks.importCancel).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mocks.importApply).not.toHaveBeenCalled();
    unmount();
    expect(mocks.importCancel).toHaveBeenCalledTimes(1);
  });

  it("unmount tanpa sukses memanggil importCancel sekali", async () => {
    const { unmount } = render(
      <ImportDialog preview={PREVIEW} onClose={vi.fn()} />,
    );

    unmount();

    await waitFor(() =>
      expect(mocks.importCancel).toHaveBeenCalledWith("tok-1"),
    );
    expect(mocks.importCancel).toHaveBeenCalledTimes(1);
  });

  it("StrictMode tidak membatalkan impor saat mount ulang; unmount tetap membatalkan sekali", async () => {
    const { unmount } = render(
      <StrictMode>
        <ImportDialog preview={PREVIEW} onClose={vi.fn()} />
      </StrictMode>,
    );

    await Promise.resolve();
    await Promise.resolve();
    expect(mocks.importCancel).not.toHaveBeenCalled();

    unmount();

    await waitFor(() =>
      expect(mocks.importCancel).toHaveBeenCalledWith("tok-1"),
    );
    expect(mocks.importCancel).toHaveBeenCalledTimes(1);
  });

  it("IMPORT_SESSION_EXPIRED menampilkan toast, menutup dialog, dan tidak membatalkan sesi", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    mocks.importApply.mockRejectedValue(
      new ApiError(
        "IMPORT_SESSION_EXPIRED",
        "Sesi impor sudah berakhir. Pilih ulang berkas.",
      ),
    );
    render(<ImportDialog preview={PREVIEW} onClose={onClose} />);

    await user.type(screen.getByTestId("input-sandi-impor"), "sandi");
    await user.click(screen.getByTestId("tombol-impor-terapkan"));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(useVault.getState().toast?.message).toBe(
      "Sesi impor sudah berakhir. Pilih ulang berkas.",
    );
    expect(mocks.importCancel).not.toHaveBeenCalled();
    expect(screen.queryByTestId("hasil-impor")).not.toBeInTheDocument();
  });

  it("TOO_MANY_ATTEMPTS menampilkan hitung mundur dan mempertahankan token", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    mocks.importApply.mockRejectedValue(
      new ApiError("TOO_MANY_ATTEMPTS", "Terlalu banyak percobaan.", 6),
    );
    render(<ImportDialog preview={PREVIEW} onClose={onClose} />);

    await user.type(screen.getByTestId("input-sandi-impor"), "salah");
    await user.click(screen.getByTestId("tombol-impor-terapkan"));

    const alert = await screen.findByTestId("galat-impor");
    expect(alert.textContent).toMatch(
      /Terlalu banyak percobaan\. Coba lagi dalam \d+ detik\./,
    );
    expect(screen.getByTestId("tombol-impor-terapkan")).toBeDisabled();
    expect(onClose).not.toHaveBeenCalled();
    expect(mocks.importCancel).not.toHaveBeenCalled();
  });

  it("galat impor lain tampil sebagai alert dan dialog tetap terbuka", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    mocks.importApply.mockRejectedValue(
      new ApiError("IMPORT_READ_FAILED", "Gagal membaca berkas impor."),
    );
    render(<ImportDialog preview={PREVIEW} onClose={onClose} />);

    await user.type(screen.getByTestId("input-sandi-impor"), "sandi");
    await user.click(screen.getByTestId("tombol-impor-terapkan"));

    expect(
      await screen.findByText("Gagal membaca berkas impor."),
    ).toBeInTheDocument();
    expect(screen.getByTestId("dialog-impor")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(mocks.importCancel).not.toHaveBeenCalled();
  });

  it("LOCKED memanggil handleLocked", async () => {
    const user = userEvent.setup();
    mocks.importApply.mockRejectedValue(
      new ApiError("LOCKED", "Brankas terkunci."),
    );
    render(<ImportDialog preview={PREVIEW} onClose={vi.fn()} />);

    await user.type(screen.getByTestId("input-sandi-impor"), "sandi");
    await user.click(screen.getByTestId("tombol-impor-terapkan"));

    await waitFor(() => expect(useVault.getState().phase).toBe("locked"));
    expect(mocks.importCancel).not.toHaveBeenCalled();
  });

  it("Escape membatalkan impor dan menutup dialog", async () => {
    const onClose = vi.fn();
    render(<ImportDialog preview={PREVIEW} onClose={onClose} />);

    fireEvent.keyDown(window, { key: "Escape" });

    await waitFor(() =>
      expect(mocks.importCancel).toHaveBeenCalledWith("tok-1"),
    );
    expect(mocks.importCancel).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
