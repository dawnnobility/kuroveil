import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../lib/api";
import { defaultPrefs, usePrefs } from "../store/usePrefs";
import { useVault } from "../store/useVault";
import { installApiMock } from "../test/api.mock";
import { LockScreen } from "./LockScreen";

function resetStore() {
  useVault.setState({
    phase: "locked",
    capabilities: {
      biometric: true,
      autofill: true,
      nativeLanguage: true,
      sync: false,
    },
    biometricUnlock: false,
    biometricAvailable: true,
    error: null,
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

describe("LockScreen", () => {
  it("tidak menampilkan tombol sidik jari tanpa biometricUnlock", () => {
    render(<LockScreen />);

    expect(screen.getByTestId("layar-kunci")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 1, name: "Buka brankas" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Kata sandi induk")).toHaveAttribute(
      "data-testid",
      "input-buka",
    );
    expect(screen.getByTestId("tombol-buka")).toHaveTextContent("Buka brankas");
    expect(screen.queryByTestId("tombol-buka-sidik-jari")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Buka dengan sidik jari" }),
    ).not.toBeInTheDocument();
  });

  it("menyembunyikan tombol sidik jari dan memakai deskripsi kata sandi saat sidik jari tidak tersedia", () => {
    useVault.setState({
      phase: "locked",
      biometricUnlock: true,
      biometricAvailable: false,
      error: null,
    });
    render(<LockScreen />);

    expect(
      screen.queryByTestId("tombol-buka-sidik-jari"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "Rahasia tersimpan hanya di perangkat ini. Buka dengan kata sandi induk.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByTestId("input-buka")).toBeInTheDocument();
    expect(screen.getByTestId("tombol-buka")).toBeInTheDocument();
  });

  it("menampilkan layar kunci dan galat dalam bahasa Inggris", async () => {
    usePrefs.setState({ language: "en" });
    installApiMock({
      unlock: async () => {
        throw new ApiError(
          "INVALID_CREDENTIALS",
          "Kata sandi induk salah atau berkas rusak.",
        );
      },
    });
    const user = userEvent.setup();
    render(<LockScreen />);

    expect(
      screen.getByRole("heading", { level: 1, name: "Unlock vault" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("tombol-buka")).toHaveTextContent("Unlock vault");

    await user.type(screen.getByTestId("input-buka"), "salah");
    await user.click(screen.getByTestId("tombol-buka"));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Incorrect master password or corrupted file.",
    );
  });

  it("memanggil api.unlock dengan kata sandi saat form dikirim", async () => {
    const mocks = installApiMock({
      unlock: async () => ({ restoredFromBackup: false }),
    });
    const user = userEvent.setup();
    render(<LockScreen />);

    await user.type(screen.getByTestId("input-buka"), "kata sandi panjang");
    await user.click(screen.getByTestId("tombol-buka"));

    await waitFor(() =>
      expect(mocks.unlock).toHaveBeenCalledWith("kata sandi panjang"),
    );
    expect(useVault.getState().phase).toBe("unlocked");
    expect(useVault.getState().error).toBeNull();
  });

  it("menampilkan galat, mempertahankan isi input, dan memfokuskan input saat gagal", async () => {
    const pesan = "Kata sandi induk salah atau berkas rusak.";
    installApiMock({
      unlock: async () => {
        throw new ApiError("INVALID_CREDENTIALS", pesan);
      },
    });
    const user = userEvent.setup();
    render(<LockScreen />);

    const input = screen.getByTestId("input-buka");
    await user.type(input, "kata sandi salah");
    await user.click(screen.getByTestId("tombol-buka"));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveAttribute("data-testid", "galat");
    expect(alert).toHaveTextContent(pesan);
    expect(input).toHaveValue("kata sandi salah");
    expect(input).toHaveFocus();
    expect(useVault.getState().phase).toBe("locked");
  });

  it("menampilkan tombol sidik jari dan memanggil unlockBiometric saat diklik", async () => {
    useVault.setState({ phase: "locked", biometricUnlock: true, error: null });
    const mocks = installApiMock();
    const user = userEvent.setup();
    render(<LockScreen />);

    const tombol = screen.getByTestId("tombol-buka-sidik-jari");
    expect(tombol).toHaveTextContent("Buka dengan sidik jari");
    await user.click(tombol);

    await waitFor(() =>
      expect(mocks.unlockBiometric).toHaveBeenCalledTimes(1),
    );
    expect(useVault.getState().phase).toBe("unlocked");
    expect(useVault.getState().biometricUnlock).toBe(true);
  });

  it("menampilkan galat biometrik dan mempertahankan form kata sandi", async () => {
    useVault.setState({ phase: "locked", biometricUnlock: true, error: null });
    const pesan = "Verifikasi sidik jari gagal atau dibatalkan.";
    installApiMock({
      unlockBiometric: async () => {
        throw new ApiError("BIOMETRIC_FAILED", pesan);
      },
    });
    const user = userEvent.setup();
    render(<LockScreen />);

    await user.click(screen.getByTestId("tombol-buka-sidik-jari"));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveAttribute("data-testid", "galat");
    expect(alert).toHaveTextContent(pesan);
    expect(screen.getByTestId("input-buka")).toBeInTheDocument();
    expect(screen.getByTestId("tombol-buka")).toBeInTheDocument();
    expect(useVault.getState().phase).toBe("locked");
  });

  it("memulihkan cadangan mode replace lalu membuka brankas saat status unlocked", async () => {
    const mocks = installApiMock({
      pickBackup: async () => '{"versi":3}',
      restoreBackup: async () => ({
        mode: "replace",
        status: {
          hasVault: true,
          unlocked: true,
          biometricUnlock: false,
        },
      }),
    });
    const user = userEvent.setup();
    render(<LockScreen />);

    await user.click(screen.getByTestId("tombol-pulihkan-cadangan"));
    expect(screen.getByTestId("dialog-pulihkan-cadangan")).toBeInTheDocument();
    expect(
      screen.queryByTestId("mode-pulihkan-replace"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("mode-pulihkan-merge"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/Gabung/i)).not.toBeInTheDocument();

    await user.click(screen.getByTestId("tombol-pilih-cadangan"));
    const input = await screen.findByTestId("input-sandi-pulihkan");
    expect(mocks.pickBackup).toHaveBeenCalledWith("id");

    await user.type(input, "sandi-cadangan");
    await user.click(screen.getByTestId("tombol-pulihkan-cadangan-submit"));

    await waitFor(() =>
      expect(mocks.restoreBackup).toHaveBeenCalledWith(
        '{"versi":3}',
        "sandi-cadangan",
        "replace",
      ),
    );
    await waitFor(() => expect(useVault.getState().phase).toBe("unlocked"));
    await waitFor(() => expect(mocks.listEntries).toHaveBeenCalled());
    expect(mocks.verifyBackup).not.toHaveBeenCalled();
    expect(
      screen.queryByTestId("dialog-pulihkan-cadangan"),
    ).not.toBeInTheDocument();
  });

  it("tetap di layar kunci saat hasil pulihkan berstatus terkunci", async () => {
    const mocks = installApiMock({
      pickBackup: async () => '{"versi":3}',
      restoreBackup: async () => ({
        mode: "replace",
        status: {
          hasVault: true,
          unlocked: false,
          biometricUnlock: false,
        },
      }),
    });
    const user = userEvent.setup();
    render(<LockScreen />);

    await user.click(screen.getByTestId("tombol-pulihkan-cadangan"));
    await user.click(screen.getByTestId("tombol-pilih-cadangan"));
    const input = await screen.findByTestId("input-sandi-pulihkan");
    await user.type(input, "sandi-cadangan");
    await user.click(screen.getByTestId("tombol-pulihkan-cadangan-submit"));

    await waitFor(() =>
      expect(screen.queryByTestId("dialog-pulihkan-cadangan")).not.toBeInTheDocument(),
    );
    expect(useVault.getState().phase).toBe("locked");
    expect(screen.getByTestId("layar-kunci")).toBeInTheDocument();
    expect(mocks.listEntries).not.toHaveBeenCalled();
    expect(mocks.verifyBackup).not.toHaveBeenCalled();
  });

  it("memilih berkas cadangan dengan bahasa aktif", async () => {
    usePrefs.setState({ language: "en" });
    const mocks = installApiMock({ pickBackup: async () => null });
    const user = userEvent.setup();
    render(<LockScreen />);

    await user.click(screen.getByTestId("tombol-pulihkan-cadangan"));
    expect(
      await screen.findByRole("heading", { name: "Restore from backup" }),
    ).toBeInTheDocument();
    await user.click(screen.getByTestId("tombol-pilih-cadangan"));

    await waitFor(() => expect(mocks.pickBackup).toHaveBeenCalledWith("en"));
    expect(screen.getByTestId("dialog-pulihkan-cadangan")).toBeInTheDocument();
    expect(
      screen.queryByTestId("input-sandi-pulihkan"),
    ).not.toBeInTheDocument();
  });

  it("menyembunyikan tombol sidik jari saat kapabilitas biometric mati", () => {
    useVault.setState({
      phase: "locked",
      capabilities: {
        biometric: false,
        autofill: false,
        nativeLanguage: false,
        sync: false,
      },
      biometricUnlock: true,
      biometricAvailable: true,
      error: null,
    });
    render(<LockScreen />);

    expect(
      screen.queryByTestId("tombol-buka-sidik-jari"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "Rahasia tersimpan hanya di perangkat ini. Buka dengan kata sandi induk.",
      ),
    ).toBeInTheDocument();
  });
});
