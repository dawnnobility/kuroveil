import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../lib/api";
import type { StatusView } from "../lib/types";
import { useVault } from "../store/useVault";
import { installApiMock } from "../test/api.mock";
import { FirstRunScreen } from "./FirstRunScreen";

function resetStore() {
  useVault.setState({
    phase: "firstRun",
    biometricUnlock: false,
    biometricAvailable: true,
    error: null,
  });
}

async function isiForm(
  user: ReturnType<typeof userEvent.setup>,
  password: string,
  confirm: string,
  centang = true,
) {
  await user.type(screen.getByTestId("input-kata-sandi-induk"), password);
  await user.type(screen.getByTestId("input-ulangi"), confirm);
  if (centang) {
    await user.click(screen.getByTestId("cek-paham"));
  }
}

beforeEach(() => {
  resetStore();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  resetStore();
});

describe("FirstRunScreen", () => {
  it("menampilkan judul, petunjuk, label, dan tombol nonaktif saat kosong", () => {
    render(<FirstRunScreen />);

    expect(screen.getByTestId("layar-buat")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 1, name: "Buat kata sandi induk" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Minimal 12 karakter. Kuroveil tidak bisa memulihkan kata sandi induk yang lupa.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Kata sandi induk")).toHaveAttribute(
      "data-testid",
      "input-kata-sandi-induk",
    );
    expect(screen.getByLabelText("Ulangi kata sandi induk")).toHaveAttribute(
      "data-testid",
      "input-ulangi",
    );
    expect(
      screen.getByLabelText("Saya mengerti kata sandi induk tidak bisa dipulihkan."),
    ).toHaveAttribute("data-testid", "cek-paham");
    expect(screen.getByTestId("tombol-buat")).toBeDisabled();
  });

  it("menjadikan baris checkbox target sentuh minimal 44px dan label dapat diklik", () => {
    render(<FirstRunScreen />);
    const checkbox = screen.getByLabelText(
      "Saya mengerti kata sandi induk tidak bisa dipulihkan.",
    ) as HTMLInputElement;
    const row = checkbox.closest("label");
    expect(row).not.toBeNull();
    expect(row).toHaveClass("min-h-11");
    expect(checkbox).not.toBeChecked();

    fireEvent.click(
      screen.getByText("Saya mengerti kata sandi induk tidak bisa dipulihkan."),
    );
    expect(checkbox).toBeChecked();
  });

  it("menonaktifkan tombol saat ulangi berbeda", async () => {
    const user = userEvent.setup();
    render(<FirstRunScreen />);

    await isiForm(user, "kata sandi panjang", "kata sandi pendek");

    expect(screen.getByTestId("tombol-buat")).toBeDisabled();
  });

  it("menampilkan petunjuk saat tombol nonaktif lalu menghilang saat form valid", async () => {
    const user = userEvent.setup();
    render(<FirstRunScreen />);

    const tombol = screen.getByTestId("tombol-buat");
    const petunjuk = screen.getByTestId("petunjuk-buat");
    expect(petunjuk).toHaveTextContent(
      "Isi kata sandi minimal 12 karakter, samakan ulangan, lalu centang pernyataan.",
    );
    expect(tombol).toHaveAttribute("aria-describedby", petunjuk.id);

    await isiForm(user, "kata sandi panjang", "kata sandi panjang");

    expect(tombol).toBeEnabled();
    expect(tombol).not.toHaveAttribute("aria-describedby");
    expect(screen.queryByTestId("petunjuk-buat")).not.toBeInTheDocument();
  });

  it("menampilkan galat ulangi inline, menghubungkan aria, lalu menghapusnya saat cocok", async () => {
    const user = userEvent.setup();
    render(<FirstRunScreen />);

    const ulangi = screen.getByTestId("input-ulangi");
    await isiForm(user, "kata sandi panjang", "kata sandi pendek");

    const galat = screen.getByTestId("galat-ulangi");
    expect(galat).toHaveTextContent("Ulangan kata sandi belum cocok.");
    expect(ulangi).toHaveAttribute("aria-invalid", "true");
    expect(ulangi).toHaveAttribute("aria-describedby", galat.id);
    expect(screen.getByTestId("tombol-buat")).toBeDisabled();

    fireEvent.change(ulangi, { target: { value: "kata sandi panjang" } });

    expect(screen.queryByTestId("galat-ulangi")).not.toBeInTheDocument();
    expect(ulangi).not.toHaveAttribute("aria-invalid");
    expect(ulangi).not.toHaveAttribute("aria-describedby");
    expect(screen.getByTestId("tombol-buat")).toBeEnabled();
  });

  it("menonaktifkan tombol saat checkbox tidak dicentang", async () => {
    const user = userEvent.setup();
    render(<FirstRunScreen />);

    await isiForm(user, "kata sandi panjang", "kata sandi panjang", false);

    expect(screen.getByTestId("tombol-buat")).toBeDisabled();
  });

  it("menonaktifkan tombol saat 12 spasi", () => {
    render(<FirstRunScreen />);
    const spasi = "            ";

    fireEvent.change(screen.getByTestId("input-kata-sandi-induk"), {
      target: { value: spasi },
    });
    fireEvent.change(screen.getByTestId("input-ulangi"), {
      target: { value: spasi },
    });
    fireEvent.click(screen.getByTestId("cek-paham"));

    expect(screen.getByTestId("tombol-buat")).toBeDisabled();
  });

  it("mengaktifkan tombol untuk kata sandi panjang yang cocok dan dicentang", async () => {
    const user = userEvent.setup();
    render(<FirstRunScreen />);

    await isiForm(user, "kata sandi panjang", "kata sandi panjang");

    expect(screen.getByTestId("tombol-buat")).toBeEnabled();
  });

  it("menghitung panjang kata sandi dari code point", () => {
    render(<FirstRunScreen />);
    fireEvent.click(screen.getByTestId("cek-paham"));

    const sebelas = "😀".repeat(11);
    fireEvent.change(screen.getByTestId("input-kata-sandi-induk"), {
      target: { value: sebelas },
    });
    fireEvent.change(screen.getByTestId("input-ulangi"), {
      target: { value: sebelas },
    });
    expect(screen.getByTestId("tombol-buat")).toBeDisabled();

    const duaBelas = "😀".repeat(12);
    fireEvent.change(screen.getByTestId("input-kata-sandi-induk"), {
      target: { value: duaBelas },
    });
    fireEvent.change(screen.getByTestId("input-ulangi"), {
      target: { value: duaBelas },
    });
    expect(screen.getByTestId("tombol-buat")).toBeEnabled();
  });

  it("memanggil createVault dengan kata sandi saat tombol diklik", async () => {
    const mocks = installApiMock();
    const user = userEvent.setup();
    render(<FirstRunScreen />);

    await isiForm(user, "kata sandi panjang", "kata sandi panjang");
    await user.click(screen.getByTestId("tombol-buat"));

    await waitFor(() =>
      expect(mocks.createVault).toHaveBeenCalledWith("kata sandi panjang"),
    );
    expect(useVault.getState().phase).toBe("unlocked");
  });

  it("menampilkan status saat brankas sedang dibuat", async () => {
    let selesai: (status: StatusView) => void = () => {};
    installApiMock({
      createVault: () =>
        new Promise<StatusView>((resolve) => {
          selesai = resolve;
        }),
    });
    const user = userEvent.setup();
    render(<FirstRunScreen />);

    await isiForm(user, "kata sandi panjang", "kata sandi panjang");
    await user.click(screen.getByTestId("tombol-buat"));

    expect(screen.getByRole("status")).toHaveTextContent("Membuat brankas…");

    await act(async () => {
      selesai({ hasVault: true, unlocked: true, biometricUnlock: false });
    });

    await waitFor(() =>
      expect(screen.queryByRole("status")).not.toBeInTheDocument(),
    );
  });

  it("menampilkan pesan galat saat createVault ditolak", async () => {
    const pesan =
      "Kata sandi induk harus 12–1024 karakter dan tidak boleh hanya spasi.";
    installApiMock({
      createVault: async () => {
        throw new ApiError("INVALID_MASTER_PASSWORD", pesan);
      },
    });
    const user = userEvent.setup();
    render(<FirstRunScreen />);

    await isiForm(user, "kata sandi panjang", "kata sandi panjang");
    await user.click(screen.getByTestId("tombol-buat"));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveAttribute("data-testid", "galat");
    expect(alert).toHaveTextContent(pesan);
    expect(useVault.getState().phase).toBe("firstRun");
  });
});
