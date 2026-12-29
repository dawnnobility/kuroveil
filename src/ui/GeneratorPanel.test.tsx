import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../lib/api";
import { PASSWORD_DEFAULTS } from "../lib/types";
import { defaultPrefs, usePrefs } from "../store/usePrefs";
import { useVault } from "../store/useVault";
import { installApiMock, type ApiMock } from "../test/api.mock";
import { GeneratorPanel } from "./GeneratorPanel";

function resetStore() {
  useVault.setState({
    phase: "unlocked",
    biometricUnlock: false,
    error: null,
    entries: [],
    query: "",
    entriesLoading: false,
    toast: null,
  });
}

let mocks: ApiMock;

beforeEach(() => {
  resetStore();
  usePrefs.setState(defaultPrefs());
  localStorage.clear();
  mocks = installApiMock();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetStore();
  usePrefs.setState(defaultPrefs());
  localStorage.clear();
});

describe("GeneratorPanel", () => {
  it("memanggil generatePassword dengan PASSWORD_DEFAULTS dan menampilkan hasil", async () => {
    const onUse = vi.fn();
    render(<GeneratorPanel onUse={onUse} />);

    const hasil = screen.getByTestId("hasil-generator");
    await waitFor(() =>
      expect(hasil).toHaveTextContent("Aa1!Aa1!Aa1!Aa1!Aa1!"),
    );
    expect(mocks.generatePassword).toHaveBeenCalledWith(PASSWORD_DEFAULTS);
    expect(hasil).toHaveClass("font-mono");
    expect(
      screen.getByRole("button", { name: "Kata sandi" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("button", { name: "Frasa sandi" }),
    ).toHaveAttribute("aria-pressed", "false");

    const slider = screen.getByTestId("slider-panjang");
    expect(slider).toHaveAttribute("type", "range");
    expect(slider).toHaveAttribute("min", "12");
    expect(slider).toHaveAttribute("max", "128");
    expect(slider).toHaveValue("20");
    expect(slider).toHaveAccessibleName("Panjang");
    expect(slider).toHaveClass("min-h-11");

    for (const label of ["Huruf kecil", "Huruf besar", "Angka", "Simbol"]) {
      expect(screen.getByLabelText(label)).toBeChecked();
    }
  });

  it("mengubah slider ke 32 memanggil ulang tanpa debounce dengan length 32", async () => {
    render(<GeneratorPanel onUse={vi.fn()} />);
    await waitFor(() =>
      expect(screen.getByTestId("hasil-generator")).toHaveTextContent(
        "Aa1!Aa1!Aa1!Aa1!Aa1!",
      ),
    );

    fireEvent.change(screen.getByTestId("slider-panjang"), {
      target: { value: "32" },
    });

    await waitFor(() =>
      expect(mocks.generatePassword).toHaveBeenCalledWith({
        ...PASSWORD_DEFAULTS,
        length: 32,
      }),
    );
  });

  it("mematikan checkbox Simbol mengirim symbols false", async () => {
    const user = userEvent.setup();
    render(<GeneratorPanel onUse={vi.fn()} />);
    await waitFor(() =>
      expect(mocks.generatePassword).toHaveBeenCalledTimes(1),
    );

    await user.click(screen.getByLabelText("Simbol"));

    await waitFor(() =>
      expect(mocks.generatePassword).toHaveBeenLastCalledWith({
        ...PASSWORD_DEFAULTS,
        symbols: false,
      }),
    );
  });

  it("Acak ulang memanggil generator lagi dengan opsi yang sama", async () => {
    const user = userEvent.setup();
    render(<GeneratorPanel onUse={vi.fn()} />);
    await waitFor(() =>
      expect(mocks.generatePassword).toHaveBeenCalledTimes(1),
    );

    await user.click(screen.getByRole("button", { name: "Acak ulang" }));

    await waitFor(() =>
      expect(mocks.generatePassword).toHaveBeenCalledTimes(2),
    );
    expect(mocks.generatePassword).toHaveBeenLastCalledWith(PASSWORD_DEFAULTS);
  });

  it("Pakai memanggil onUse dengan hasil", async () => {
    const user = userEvent.setup();
    const onUse = vi.fn();
    render(<GeneratorPanel onUse={onUse} />);
    await waitFor(() =>
      expect(screen.getByTestId("hasil-generator")).toHaveTextContent(
        "Aa1!Aa1!Aa1!Aa1!Aa1!",
      ),
    );

    await user.click(screen.getByRole("button", { name: "Pakai" }));
    expect(onUse).toHaveBeenCalledWith("Aa1!Aa1!Aa1!Aa1!Aa1!");
  });

  it("Salin memanggil copyGenerated dan menampilkan toast", async () => {
    const user = userEvent.setup();
    render(<GeneratorPanel onUse={vi.fn()} />);
    await waitFor(() =>
      expect(screen.getByTestId("hasil-generator")).toHaveTextContent(
        "Aa1!Aa1!Aa1!Aa1!Aa1!",
      ),
    );

    await user.click(screen.getByRole("button", { name: "Salin" }));

    expect(mocks.copyGenerated).toHaveBeenCalledWith("Aa1!Aa1!Aa1!Aa1!Aa1!");
    expect(useVault.getState().toast?.message).toBe(
      "Teks disalin. Papan klip dikosongkan dalam 20 detik.",
    );
  });

  it("Salin dengan LOCKED mengunci brankas", async () => {
    const user = userEvent.setup();
    mocks.copyGenerated.mockRejectedValue(
      new ApiError("LOCKED", "Brankas terkunci."),
    );
    render(<GeneratorPanel onUse={vi.fn()} />);
    await waitFor(() =>
      expect(screen.getByTestId("hasil-generator")).toHaveTextContent(
        "Aa1!Aa1!Aa1!Aa1!Aa1!",
      ),
    );

    await user.click(screen.getByRole("button", { name: "Salin" }));

    await waitFor(() => expect(useVault.getState().phase).toBe("locked"));
  });

  it("Salin dengan galat lain menampilkan toast pesan galat", async () => {
    const user = userEvent.setup();
    mocks.copyGenerated.mockRejectedValue(
      new ApiError("CLIPBOARD_FAILED", "Papan klip gagal ditulis."),
    );
    render(<GeneratorPanel onUse={vi.fn()} />);
    await waitFor(() =>
      expect(screen.getByTestId("hasil-generator")).toHaveTextContent(
        "Aa1!Aa1!Aa1!Aa1!Aa1!",
      ),
    );

    await user.click(screen.getByRole("button", { name: "Salin" }));

    await waitFor(() =>
      expect(useVault.getState().toast?.message).toBe(
        "Papan klip gagal ditulis.",
      ),
    );
    expect(useVault.getState().phase).toBe("unlocked");
  });

  it("tab Frasa sandi memanggil generatePassphrase(6) lalu (8) saat jumlah kata diubah", async () => {
    const user = userEvent.setup();
    const onUse = vi.fn();
    render(<GeneratorPanel onUse={onUse} />);
    await waitFor(() =>
      expect(mocks.generatePassword).toHaveBeenCalledTimes(1),
    );

    await user.click(screen.getByRole("button", { name: "Frasa sandi" }));

    await waitFor(() => expect(mocks.generatePassphrase).toHaveBeenCalledWith(6));
    expect(
      screen.getByRole("button", { name: "Frasa sandi" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("button", { name: "Kata sandi" }),
    ).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByTestId("slider-panjang")).not.toBeInTheDocument();

    const input = screen.getByTestId("input-jumlah-kata");
    expect(input).toHaveAttribute("min", "4");
    expect(input).toHaveAttribute("max", "12");
    expect(input).toHaveValue(6);
    expect(input).toHaveAccessibleName("Jumlah kata");

    await waitFor(() =>
      expect(screen.getByTestId("hasil-generator")).toHaveTextContent(
        "kata-kata-enam-kata-acak-sekali",
      ),
    );

    await user.clear(input);
    await user.type(input, "8");

    await waitFor(() => expect(mocks.generatePassphrase).toHaveBeenCalledWith(8));

    await user.click(screen.getByRole("button", { name: "Pakai" }));
    expect(onUse).toHaveBeenCalledWith("kata-kata-enam-kata-acak-sekali");
  });

  it("API menolak mengosongkan hasil dan menampilkan alert", async () => {
    mocks.generatePassword.mockRejectedValue(
      new ApiError("INTERNAL", "Generator gagal."),
    );
    render(<GeneratorPanel onUse={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Generator gagal.",
    );
    expect(screen.getByTestId("hasil-generator")).toHaveTextContent("");
    expect(screen.getByRole("button", { name: "Pakai" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Salin" })).toBeDisabled();
  });

  it("input jumlah kata tidak valid mengosongkan hasil dan menonaktifkan Pakai serta Salin", async () => {
    const user = userEvent.setup();
    render(<GeneratorPanel onUse={vi.fn()} />);
    await waitFor(() =>
      expect(screen.getByTestId("hasil-generator")).toHaveTextContent(
        "Aa1!Aa1!Aa1!Aa1!Aa1!",
      ),
    );

    await user.click(screen.getByRole("button", { name: "Frasa sandi" }));
    await waitFor(() =>
      expect(screen.getByTestId("hasil-generator")).toHaveTextContent(
        "kata-kata-enam-kata-acak-sekali",
      ),
    );

    const input = screen.getByTestId("input-jumlah-kata");
    await user.clear(input);
    expect(screen.getByTestId("hasil-generator")).toHaveTextContent("");
    expect(screen.getByRole("button", { name: "Pakai" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Salin" })).toBeDisabled();

    fireEvent.change(input, { target: { value: "13" } });
    expect(screen.getByTestId("hasil-generator")).toHaveTextContent("");
    expect(mocks.generatePassphrase).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Kata sandi" }));
    await waitFor(() =>
      expect(screen.getByTestId("hasil-generator")).toHaveTextContent(
        "Aa1!Aa1!Aa1!Aa1!Aa1!",
      ),
    );

    await user.click(screen.getByRole("button", { name: "Frasa sandi" }));
    expect(screen.getByTestId("hasil-generator")).toHaveTextContent("");
    expect(screen.getByRole("button", { name: "Pakai" })).toBeDisabled();
    expect(mocks.generatePassphrase).toHaveBeenCalledTimes(1);
  });

  it("respons lama tidak menimpa hasil terbaru", async () => {
    const pending: Array<(value: string) => void> = [];
    mocks.generatePassword.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          pending.push(resolve);
        }),
    );
    render(<GeneratorPanel onUse={vi.fn()} />);
    await waitFor(() => expect(pending).toHaveLength(1));

    fireEvent.change(screen.getByTestId("slider-panjang"), {
      target: { value: "32" },
    });
    await waitFor(() => expect(pending).toHaveLength(2));

    await act(async () => {
      pending[1]("hasil-baru");
    });
    await waitFor(() =>
      expect(screen.getByTestId("hasil-generator")).toHaveTextContent(
        "hasil-baru",
      ),
    );

    await act(async () => {
      pending[0]("hasil-lama");
    });
    expect(screen.getByTestId("hasil-generator")).toHaveTextContent(
      "hasil-baru",
    );
  });

  it("memulai dari generator bawaan di prefs lalu menyimpan perubahan opsi", async () => {
    usePrefs.setState({
      generator: {
        mode: "passphrase",
        options: {
          ...PASSWORD_DEFAULTS,
          length: 24,
          symbols: false,
        },
        words: 9,
      },
    });
    const user = userEvent.setup();
    render(<GeneratorPanel onUse={vi.fn()} />);

    await waitFor(() => expect(mocks.generatePassphrase).toHaveBeenCalledWith(9));
    expect(mocks.generatePassword).not.toHaveBeenCalled();
    expect(screen.getByTestId("input-jumlah-kata")).toHaveValue(9);
    expect(
      screen.getByRole("button", { name: "Frasa sandi" }),
    ).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getByRole("button", { name: "Kata sandi" }));

    await waitFor(() =>
      expect(mocks.generatePassword).toHaveBeenCalledWith({
        ...PASSWORD_DEFAULTS,
        length: 24,
        symbols: false,
      }),
    );
    expect(usePrefs.getState().generator.mode).toBe("password");
    expect(screen.getByTestId("slider-panjang")).toHaveValue("24");
    expect(screen.getByLabelText("Simbol")).not.toBeChecked();

    fireEvent.change(screen.getByTestId("slider-panjang"), {
      target: { value: "36" },
    });
    await waitFor(() =>
      expect(usePrefs.getState().generator.options.length).toBe(36),
    );

    await user.click(screen.getByLabelText("Simbol"));
    expect(usePrefs.getState().generator.options.symbols).toBe(true);
    expect(usePrefs.getState().generator.mode).toBe("password");
  });

  it("jumlah kata di luar 4–12 tidak mengubah prefs", async () => {
    usePrefs.getState().setGeneratorMode("passphrase");
    const user = userEvent.setup();
    render(<GeneratorPanel onUse={vi.fn()} />);
    await waitFor(() => expect(mocks.generatePassphrase).toHaveBeenCalledWith(6));

    const input = screen.getByTestId("input-jumlah-kata");
    await user.clear(input);
    fireEvent.change(input, { target: { value: "13" } });
    expect(usePrefs.getState().generator.words).toBe(6);

    fireEvent.change(input, { target: { value: "8" } });
    expect(usePrefs.getState().generator.words).toBe(8);
    await waitFor(() => expect(mocks.generatePassphrase).toHaveBeenCalledWith(8));
  });

  it("opsi karakter terakhir yang aktif tidak bisa dimatikan", async () => {
    usePrefs.getState().setGeneratorOptions({
      ...PASSWORD_DEFAULTS,
      lowercase: true,
      uppercase: false,
      digits: false,
      symbols: false,
    });
    const user = userEvent.setup();
    render(<GeneratorPanel onUse={vi.fn()} />);
    await waitFor(() =>
      expect(mocks.generatePassword).toHaveBeenCalledWith({
        ...PASSWORD_DEFAULTS,
        lowercase: true,
        uppercase: false,
        digits: false,
        symbols: false,
      }),
    );

    const lowercase = screen.getByLabelText("Huruf kecil");
    expect(lowercase).toBeDisabled();

    await user.click(screen.getByLabelText("Huruf besar"));
    expect(usePrefs.getState().generator.options.uppercase).toBe(true);
    expect(lowercase).toBeEnabled();

    await user.click(lowercase);
    expect(usePrefs.getState().generator.options.lowercase).toBe(false);
    expect(lowercase).not.toBeChecked();
  });
});
