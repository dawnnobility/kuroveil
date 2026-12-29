import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../lib/api";
import { defaultPrefs, usePrefs } from "../store/usePrefs";
import { useVault } from "../store/useVault";
import { installApiMock } from "../test/api.mock";
import { LockScreen } from "./LockScreen";

function resetStore() {
  useVault.setState({ phase: "locked", biometricUnlock: false, error: null });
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
});
