import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PASSWORD_DEFAULTS } from "../lib/types";
import { defaultPrefs, usePrefs } from "../store/usePrefs";
import { SettingsPanel } from "./SettingsPanel";

function resetPrefs() {
  usePrefs.setState(defaultPrefs());
  localStorage.clear();
}

beforeEach(() => {
  resetPrefs();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  resetPrefs();
});

describe("SettingsPanel", () => {
  it("merender dialog modal dengan judul, pilihan bawaan, dan fokus awal ke tombol tutup", () => {
    render(<SettingsPanel onClose={vi.fn()} />);

    const dialog = screen.getByRole("dialog");
    expect(dialog).toBe(screen.getByTestId("panel-pengaturan"));
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveClass("kv-panel", "kv-brackets");
    const heading = screen.getByRole("heading", {
      level: 2,
      name: "Pengaturan",
    });
    expect(dialog).toHaveAttribute("aria-labelledby", heading.id);
    expect(screen.getByTestId("tombol-tutup-pengaturan")).toHaveFocus();
    expect(screen.getByTestId("pilih-tema-malam")).toBeChecked();
    expect(screen.getByTestId("pilih-tema-fajar")).not.toBeChecked();
    expect(screen.getByTestId("pilih-aksen-emas")).toBeChecked();
    expect(screen.getByTestId("pilih-gerakan-system")).toBeChecked();
    expect(screen.getByTestId("pilih-bahasa-id")).toBeChecked();
    expect(screen.getByTestId("pilih-bahasa-en")).not.toBeChecked();
  });

  it("mengganti bahasa ke Inggris memperbarui store, teks panel, dan atribut html lang", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel onClose={vi.fn()} />);

    await user.click(screen.getByTestId("pilih-bahasa-en"));

    expect(usePrefs.getState().language).toBe("en");
    expect(document.documentElement.lang).toBe("en");
    expect(screen.getByTestId("pilih-bahasa-en")).toBeChecked();
    expect(
      screen.getByRole("heading", { level: 2, name: "Settings" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Night")).toBeInTheDocument();
    expect(screen.getByText("Velvet green")).toBeInTheDocument();
    expect(screen.getByTestId("tombol-selesai-pengaturan")).toHaveTextContent(
      "Done",
    );

    await user.click(screen.getByTestId("tombol-reset-pengaturan"));

    expect(usePrefs.getState().language).toBe("id");
    expect(document.documentElement.lang).toBe("id");
    expect(
      screen.getByRole("heading", { level: 2, name: "Pengaturan" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("tombol-selesai-pengaturan")).toHaveTextContent(
      "Selesai",
    );
  });

  it("mengganti tema, aksen, dan gerakan langsung memperbarui store serta atribut html", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel onClose={vi.fn()} />);

    await user.click(screen.getByTestId("pilih-tema-fajar"));
    expect(screen.getByTestId("pilih-tema-fajar")).toBeChecked();
    expect(screen.getByTestId("pilih-tema-malam")).not.toBeChecked();
    expect(usePrefs.getState().theme).toBe("fajar");
    expect(document.documentElement.dataset.theme).toBe("fajar");

    await user.click(screen.getByTestId("pilih-aksen-zamrud"));
    expect(screen.getByTestId("pilih-aksen-zamrud")).toBeChecked();
    expect(usePrefs.getState().accent).toBe("zamrud");
    expect(document.documentElement.dataset.accent).toBe("zamrud");

    await user.click(screen.getByTestId("pilih-gerakan-reduced"));
    expect(screen.getByTestId("pilih-gerakan-reduced")).toBeChecked();
    expect(usePrefs.getState().motion).toBe("reduced");
    expect(document.documentElement.dataset.motion).toBe("reduced");
  });

  it("mengubah bawaan generator: panjang, checkbox, mode frasa, dan jumlah kata", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel onClose={vi.fn()} />);

    expect(screen.getByTestId("mode-bawaan-password")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByTestId("bawaan-panjang")).toHaveValue("20");
    for (const key of ["lowercase", "uppercase", "digits", "symbols"]) {
      expect(screen.getByTestId(`bawaan-${key}`)).toBeChecked();
    }

    fireEvent.change(screen.getByTestId("bawaan-panjang"), {
      target: { value: "32" },
    });
    expect(usePrefs.getState().generator.options.length).toBe(32);

    await user.click(screen.getByTestId("bawaan-symbols"));
    expect(screen.getByTestId("bawaan-symbols")).not.toBeChecked();
    expect(usePrefs.getState().generator.options.symbols).toBe(false);

    await user.click(screen.getByTestId("mode-bawaan-passphrase"));
    expect(screen.getByTestId("mode-bawaan-passphrase")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(usePrefs.getState().generator.mode).toBe("passphrase");
    expect(screen.queryByTestId("bawaan-panjang")).not.toBeInTheDocument();

    const words = screen.getByTestId("bawaan-jumlah-kata");
    expect(words).toHaveValue(6);
    fireEvent.change(words, { target: { value: "9" } });
    expect(usePrefs.getState().generator.words).toBe(9);
  });

  it("jumlah kata di luar 4–12 ditolak, menampilkan pesan, dan kembali saat blur", () => {
    usePrefs.getState().setGeneratorMode("passphrase");
    render(<SettingsPanel onClose={vi.fn()} />);

    const input = screen.getByTestId("bawaan-jumlah-kata");
    expect(input).toHaveValue(6);
    expect(input).not.toHaveAttribute("aria-invalid");

    fireEvent.change(input, { target: { value: "13" } });
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("Masukkan angka 4–12.");
    expect(usePrefs.getState().generator.words).toBe(6);

    fireEvent.blur(input);
    expect(input).toHaveValue(6);
    expect(input).not.toHaveAttribute("aria-invalid");
    expect(input).toHaveAccessibleDescription("Antara 4 dan 12 kata.");

    fireEvent.change(input, { target: { value: "" } });
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(usePrefs.getState().generator.words).toBe(6);

    fireEvent.change(input, { target: { value: "12" } });
    expect(input).not.toHaveAttribute("aria-invalid");
    expect(usePrefs.getState().generator.words).toBe(12);
  });

  it("tidak mengizinkan semua opsi karakter dimatikan", () => {
    usePrefs.getState().setGeneratorOptions({
      ...PASSWORD_DEFAULTS,
      lowercase: true,
      uppercase: false,
      digits: false,
      symbols: false,
    });
    render(<SettingsPanel onClose={vi.fn()} />);

    const lowercase = screen.getByTestId("bawaan-lowercase");
    expect(lowercase).toBeChecked();
    expect(lowercase).toBeDisabled();
    expect(screen.getByTestId("bawaan-symbols")).toBeEnabled();
  });

  it("Kembalikan bawaan memulihkan tema, aksen, gerakan, dan generator", async () => {
    const user = userEvent.setup();
    usePrefs.setState({
      theme: "fajar",
      accent: "delima",
      motion: "reduced",
      generator: {
        mode: "passphrase",
        options: { ...PASSWORD_DEFAULTS, length: 40 },
        words: 10,
      },
    });
    render(<SettingsPanel onClose={vi.fn()} />);

    await user.click(screen.getByTestId("tombol-reset-pengaturan"));

    expect(usePrefs.getState()).toMatchObject(defaultPrefs());
    expect(screen.getByTestId("pilih-tema-malam")).toBeChecked();
    expect(screen.getByTestId("pilih-aksen-emas")).toBeChecked();
    expect(screen.getByTestId("pilih-gerakan-system")).toBeChecked();
    expect(screen.getByTestId("mode-bawaan-password")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByTestId("bawaan-panjang")).toHaveValue("20");
    expect(document.documentElement.dataset.theme).toBe("malam");
    expect(document.documentElement.dataset.accent).toBe("emas");
  });

  it("menutup lewat tombol tutup, Selesai, dan Escape, lalu mengembalikan fokus", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    trigger.focus();

    const { unmount } = render(<SettingsPanel onClose={onClose} />);
    expect(screen.getByTestId("tombol-tutup-pengaturan")).toHaveFocus();

    await user.click(screen.getByTestId("tombol-tutup-pengaturan"));
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId("tombol-selesai-pengaturan"));
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(3);

    unmount();
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    trigger.remove();
  });
});
