import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../lib/api";
import { defaultPrefs, usePrefs } from "../store/usePrefs";
import { useVault } from "../store/useVault";
import { installApiMock, type ApiMock } from "../test/api.mock";
import { VerifySheet } from "./VerifySheet";

let mocks: ApiMock;

function resetStore() {
  useVault.setState({
    phase: "unlocked",
    capabilities: {
      biometric: true,
      autofill: true,
      nativeLanguage: true,
      sync: false,
    },
    entries: [],
    query: "",
    error: null,
    toast: null,
    entriesLoading: false,
    biometricUnlock: false,
    biometricAvailable: true,
  });
}

beforeEach(() => {
  resetStore();
  usePrefs.setState(defaultPrefs());
  mocks = installApiMock();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetStore();
  usePrefs.setState(defaultPrefs());
});

function renderSheet() {
  const onClose = vi.fn();
  const onVerified = vi.fn();
  const view = render(
    <VerifySheet entryId="id" onClose={onClose} onVerified={onVerified} />,
  );
  return { onClose, onVerified, ...view };
}

describe("VerifySheet", () => {
  it("merender scrim dan dialog dengan judul, teks, tombol, serta aria yang benar", () => {
    const { container } = renderSheet();

    const scrim = container.firstElementChild;
    expect(scrim).toHaveClass("fixed", "inset-0", "kv-scrim");

    const dialog = screen.getByRole("dialog");
    expect(dialog).toBe(screen.getByTestId("lembar-verifikasi"));
    expect(dialog).toHaveAttribute("aria-modal", "true");

    const heading = screen.getByRole("heading", {
      level: 2,
      name: "Verifikasi diperlukan",
    });
    expect(dialog).toHaveAttribute("aria-labelledby", heading.id);
    expect(
      screen.getByText("Verifikasi untuk mengakses rahasia entri ini."),
    ).toBeInTheDocument();

    expect(screen.getByTestId("tombol-gunakan-sidik-jari")).toHaveTextContent(
      "Gunakan sidik jari",
    );
    expect(
      screen.getByTestId("tombol-pakai-kata-sandi-induk"),
    ).toHaveTextContent("Pakai kata sandi induk");
    expect(screen.getByRole("button", { name: "Batal" })).toBeInTheDocument();
    expect(
      screen.queryByTestId("input-verifikasi-kata-sandi"),
    ).not.toBeInTheDocument();
  });

  it("menampilkan teks verifikasi dalam bahasa Inggris", () => {
    usePrefs.setState({ language: "en" });
    renderSheet();

    expect(
      screen.getByRole("heading", {
        level: 2,
        name: "Verification required",
      }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("tombol-gunakan-sidik-jari")).toHaveTextContent(
      "Use fingerprint",
    );
    expect(
      screen.getByTestId("tombol-pakai-kata-sandi-induk"),
    ).toHaveTextContent("Use master password");
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });

  it("memfokuskan tombol Gunakan sidik jari saat mount", () => {
    renderSheet();

    expect(screen.getByTestId("tombol-gunakan-sidik-jari")).toHaveFocus();
  });

  it("langsung membuka mode kata sandi dan memfokuskan input saat sidik jari tidak tersedia", () => {
    useVault.setState({ biometricAvailable: false });
    renderSheet();

    expect(
      screen.queryByTestId("tombol-gunakan-sidik-jari"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("tombol-pakai-kata-sandi-induk"),
    ).not.toBeInTheDocument();
    const input = screen.getByTestId("input-verifikasi-kata-sandi");
    expect(input).toHaveFocus();
    expect(screen.getByTestId("tombol-verifikasi")).toBeInTheDocument();
  });

  it("beralih ke mode kata sandi saat sidik jari menjadi tidak tersedia", () => {
    renderSheet();
    expect(screen.getByTestId("tombol-gunakan-sidik-jari")).toBeInTheDocument();

    act(() => {
      useVault.setState({ biometricAvailable: false });
    });

    expect(
      screen.queryByTestId("tombol-gunakan-sidik-jari"),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("input-verifikasi-kata-sandi")).toHaveFocus();
  });

  it("mengembalikan fokus ke tombol pemicu saat ditutup lewat Batal", async () => {
    const user = userEvent.setup();

    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Pemicu
          </button>
          {open && (
            <VerifySheet
              entryId="id"
              onClose={() => setOpen(false)}
              onVerified={() => setOpen(false)}
            />
          )}
        </>
      );
    }

    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "Pemicu" });
    await user.click(trigger);
    expect(screen.getByTestId("tombol-gunakan-sidik-jari")).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "Batal" }));

    expect(screen.queryByTestId("lembar-verifikasi")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("mengembalikan fokus ke elemen aktif sebelumnya saat unmount paksa", () => {
    const trigger = document.createElement("button");
    trigger.textContent = "Pemicu";
    document.body.appendChild(trigger);
    trigger.focus();

    const { unmount } = render(
      <VerifySheet entryId="id" onClose={vi.fn()} onVerified={vi.fn()} />,
    );
    expect(screen.getByTestId("tombol-gunakan-sidik-jari")).toHaveFocus();

    unmount();

    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });

  it("memanggil api.verifyBiometric lalu onVerified saat sidik jari berhasil", async () => {
    const user = userEvent.setup();
    const { onClose, onVerified } = renderSheet();

    await user.click(screen.getByTestId("tombol-gunakan-sidik-jari"));

    await waitFor(() => expect(onVerified).toHaveBeenCalledTimes(1));
    expect(mocks.verifyBiometric).toHaveBeenCalledWith("id");
    expect(mocks.verifyMasterPassword).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("menampilkan pesan galat biometrik dan tidak memanggil onVerified", async () => {
    const user = userEvent.setup();
    const pesan = "Verifikasi sidik jari gagal atau dibatalkan.";
    mocks.verifyBiometric.mockRejectedValue(
      new ApiError("BIOMETRIC_FAILED", pesan),
    );
    const { onVerified } = renderSheet();

    await user.click(screen.getByTestId("tombol-gunakan-sidik-jari"));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(pesan);
    expect(onVerified).not.toHaveBeenCalled();
    expect(screen.getByTestId("tombol-gunakan-sidik-jari")).not.toBeDisabled();
  });

  it("menonaktifkan semua tombol dan mengabaikan Escape saat menunggu sidik jari", async () => {
    let resolveBiometric!: () => void;
    mocks.verifyBiometric.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveBiometric = resolve;
        }),
    );
    const { onClose, onVerified } = renderSheet();

    fireEvent.click(screen.getByTestId("tombol-gunakan-sidik-jari"));
    await waitFor(() => expect(mocks.verifyBiometric).toHaveBeenCalledTimes(1));

    expect(screen.getByTestId("tombol-gunakan-sidik-jari")).toBeDisabled();
    expect(screen.getByTestId("tombol-pakai-kata-sandi-induk")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Batal" })).toBeDisabled();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      resolveBiometric();
    });
    expect(onVerified).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("membuka form kata sandi induk dan memfokuskan input", async () => {
    const user = userEvent.setup();
    renderSheet();

    await user.click(screen.getByTestId("tombol-pakai-kata-sandi-induk"));

    const input = screen.getByLabelText("Kata sandi induk");
    expect(input).toBe(screen.getByTestId("input-verifikasi-kata-sandi"));
    expect(input).toHaveAttribute("type", "password");
    expect(input).toHaveFocus();
    expect(screen.getByTestId("tombol-verifikasi")).toHaveTextContent(
      "Verifikasi",
    );
  });

  it("memanggil api.verifyMasterPassword lalu onVerified saat kata sandi induk benar", async () => {
    const user = userEvent.setup();
    const { onVerified } = renderSheet();

    await user.click(screen.getByTestId("tombol-pakai-kata-sandi-induk"));
    await user.type(
      screen.getByTestId("input-verifikasi-kata-sandi"),
      "sandi",
    );
    await user.click(screen.getByTestId("tombol-verifikasi"));

    await waitFor(() =>
      expect(mocks.verifyMasterPassword).toHaveBeenCalledWith("id", "sandi"),
    );
    expect(onVerified).toHaveBeenCalledTimes(1);
    expect(mocks.verifyBiometric).not.toHaveBeenCalled();
  });

  it("menampilkan galat kata sandi induk, form tetap terbuka, dan isi input dipertahankan", async () => {
    const user = userEvent.setup();
    const pesan = "Kata sandi induk salah atau berkas rusak.";
    mocks.verifyMasterPassword.mockRejectedValue(
      new ApiError("INVALID_CREDENTIALS", pesan),
    );
    const { onVerified } = renderSheet();

    await user.click(screen.getByTestId("tombol-pakai-kata-sandi-induk"));
    const input = screen.getByTestId("input-verifikasi-kata-sandi");
    await user.type(input, "sandi salah");
    await user.click(screen.getByTestId("tombol-verifikasi"));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(pesan);
    expect(input).toHaveValue("sandi salah");
    expect(input).toBeInTheDocument();
    expect(screen.getByTestId("tombol-verifikasi")).not.toBeDisabled();
    expect(onVerified).not.toHaveBeenCalled();
  });

  it("menonaktifkan tombol dan mengabaikan Escape saat memverifikasi kata sandi induk", async () => {
    let resolveVerify!: () => void;
    mocks.verifyMasterPassword.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveVerify = resolve;
        }),
    );
    const user = userEvent.setup();
    const { onClose, onVerified } = renderSheet();

    await user.click(screen.getByTestId("tombol-pakai-kata-sandi-induk"));
    await user.type(
      screen.getByTestId("input-verifikasi-kata-sandi"),
      "sandi",
    );
    fireEvent.click(screen.getByTestId("tombol-verifikasi"));
    await waitFor(() =>
      expect(mocks.verifyMasterPassword).toHaveBeenCalledWith("id", "sandi"),
    );

    expect(screen.getByTestId("tombol-verifikasi")).toBeDisabled();
    expect(screen.getByTestId("tombol-pakai-kata-sandi-induk")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Batal" })).toBeDisabled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      resolveVerify();
    });
    expect(onVerified).toHaveBeenCalledTimes(1);
  });

  it("tidak memanggil onVerified saat verifikasi selesai setelah unmount", async () => {
    let resolveBiometric!: () => void;
    mocks.verifyBiometric.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveBiometric = resolve;
        }),
    );
    const { onVerified, unmount } = renderSheet();

    fireEvent.click(screen.getByTestId("tombol-gunakan-sidik-jari"));
    await waitFor(() =>
      expect(mocks.verifyBiometric).toHaveBeenCalledTimes(1),
    );

    unmount();

    await act(async () => {
      resolveBiometric();
      await Promise.resolve();
    });

    expect(onVerified).not.toHaveBeenCalled();
  });

  it("memanggil onClose saat Batal diklik tanpa memanggil onVerified", async () => {
    const user = userEvent.setup();
    const { onClose, onVerified } = renderSheet();

    await user.click(screen.getByRole("button", { name: "Batal" }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onVerified).not.toHaveBeenCalled();
    expect(mocks.verifyBiometric).not.toHaveBeenCalled();
    expect(mocks.verifyMasterPassword).not.toHaveBeenCalled();
  });

  it("memanggil onClose saat Escape ditekan", () => {
    const { onClose } = renderSheet();

    fireEvent.keyDown(document, { key: "Escape" });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("mengunci dan menutup lembar saat verifikasi biometrik ditolak LOCKED", async () => {
    const user = userEvent.setup();
    mocks.verifyBiometric.mockRejectedValue(
      new ApiError("LOCKED", "Brankas terkunci."),
    );
    const { onClose, onVerified } = renderSheet();

    await user.click(screen.getByTestId("tombol-gunakan-sidik-jari"));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(useVault.getState().phase).toBe("locked");
    expect(onVerified).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("mengunci dan menutup lembar saat verifikasi kata sandi induk ditolak LOCKED", async () => {
    const user = userEvent.setup();
    mocks.verifyMasterPassword.mockRejectedValue(
      new ApiError("LOCKED", "Brankas terkunci."),
    );
    const { onClose, onVerified } = renderSheet();

    await user.click(screen.getByTestId("tombol-pakai-kata-sandi-induk"));
    await user.type(
      screen.getByTestId("input-verifikasi-kata-sandi"),
      "sandi",
    );
    await user.click(screen.getByTestId("tombol-verifikasi"));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(useVault.getState().phase).toBe("locked");
    expect(onVerified).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("langsung menampilkan form kata sandi saat kapabilitas biometric mati", async () => {
    useVault.setState({
      capabilities: {
        biometric: false,
        autofill: false,
        nativeLanguage: false,
        sync: false,
      },
    });
    const user = userEvent.setup();
    const { onVerified } = renderSheet();

    expect(
      screen.queryByTestId("tombol-gunakan-sidik-jari"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("tombol-pakai-kata-sandi-induk"),
    ).not.toBeInTheDocument();
    const input = screen.getByTestId("input-verifikasi-kata-sandi");
    expect(input).toHaveFocus();

    await user.type(input, "sandi");
    await user.click(screen.getByTestId("tombol-verifikasi"));

    await waitFor(() =>
      expect(mocks.verifyMasterPassword).toHaveBeenCalledWith("id", "sandi"),
    );
    expect(onVerified).toHaveBeenCalledTimes(1);
    expect(mocks.verifyBiometric).not.toHaveBeenCalled();
  });
});
