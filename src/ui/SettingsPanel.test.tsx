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
import { PASSWORD_DEFAULTS, type ImportPreview } from "../lib/types";
import { defaultPrefs, usePrefs } from "../store/usePrefs";
import { useVault } from "../store/useVault";
import { installApiMock, makeSyncStatus, type ApiMock } from "../test/api.mock";
import { SettingsPanel } from "./SettingsPanel";

const ORIGINAL_HANDLE_RESTORED = useVault.getState().handleRestored;
const ORIGINAL_HANDLE_LOCKED = useVault.getState().handleLocked;
const ORIGINAL_RELOAD = useVault.getState().reloadEntries;

const visibilityDescriptor = Object.getOwnPropertyDescriptor(
  document,
  "visibilityState",
);

function setDocumentVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => state,
  });
}

function restoreDocumentVisibility() {
  if (visibilityDescriptor) {
    Object.defineProperty(document, "visibilityState", visibilityDescriptor);
  } else {
    delete (
      document as unknown as { visibilityState?: DocumentVisibilityState }
    ).visibilityState;
  }
}

function resetPrefs() {
  usePrefs.setState(defaultPrefs());
  localStorage.clear();
}

function resetVault() {
  useVault.getState().stopSyncTimers();
  useVault.setState({
    phase: "loading",
    capabilities: {
      biometric: true,
      autofill: true,
      nativeLanguage: true,
      sync: false,
    },
    biometricUnlock: false,
    error: null,
    retryUntil: null,
    entries: [],
    allEntries: [],
    query: "",
    entriesLoading: false,
    toast: null,
    syncStatus: makeSyncStatus(),
    syncRunning: false,
    syncErrorCode: null,
    syncPrompt: null,
    handleRestored: ORIGINAL_HANDLE_RESTORED,
    handleLocked: ORIGINAL_HANDLE_LOCKED,
    reloadEntries: ORIGINAL_RELOAD,
  });
}

beforeEach(() => {
  resetPrefs();
  resetVault();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  restoreDocumentVisibility();
  resetPrefs();
  resetVault();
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
    expect(screen.getByTestId("pilih-tema-tinta")).not.toBeChecked();
    expect(screen.getByTestId("pilih-tema-fajar")).not.toBeChecked();
    expect(screen.getByTestId("pilih-tema-kabut")).not.toBeChecked();
    expect(screen.getByTestId("pilih-aksen-emas")).toBeChecked();
    expect(screen.getByTestId("pilih-aksen-kecubung")).not.toBeChecked();
    expect(screen.getByTestId("pilih-aksen-perak")).not.toBeChecked();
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

  it("menyediakan tema Tinta dan Kabut serta empat aksen tambahan", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel onClose={vi.fn()} />);

    await user.click(screen.getByTestId("pilih-tema-tinta"));
    expect(usePrefs.getState().theme).toBe("tinta");
    expect(document.documentElement.dataset.theme).toBe("tinta");
    expect(screen.getByText("Biru dawat")).toBeInTheDocument();

    await user.click(screen.getByTestId("pilih-tema-kabut"));
    expect(usePrefs.getState().theme).toBe("kabut");
    expect(document.documentElement.dataset.theme).toBe("kabut");
    expect(screen.getByText("Embun dingin")).toBeInTheDocument();

    for (const [id, label] of [
      ["kecubung", "Kecubung"],
      ["pirus", "Pirus"],
      ["koral", "Koral"],
      ["perak", "Perak"],
    ] as const) {
      await user.click(screen.getByTestId(`pilih-aksen-${id}`));
      expect(screen.getByTestId(`pilih-aksen-${id}`)).toBeChecked();
      expect(usePrefs.getState().accent).toBe(id);
      expect(document.documentElement.dataset.accent).toBe(id);
      expect(screen.getByText(label)).toBeInTheDocument();
    }

    expect(screen.getByTestId("footer-suite")).toHaveTextContent(
      "Argon2id · AES-256-GCM",
    );
    expect(screen.getByText("Kuroveil 0.1.0")).toBeInTheDocument();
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

describe("SettingsPanel isi otomatis, impor, uji, dan pulihkan cadangan", () => {
  let mocks: ApiMock;

  const PREVIEW: ImportPreview = {
    token: "tok-1",
    totalRows: 8,
    importable: 5,
    duplicates: 1,
    skipped: 1,
    totpSkipped: 1,
  };

  beforeEach(() => {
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
    mocks = installApiMock({
      autofillStatus: async () => ({ available: true, enabled: true }),
      openAutofillSettings: async () => {},
    });
  });

  it("menampilkan status loading lalu Aktif, membuka pengaturan, dan menyegarkan saat tab terlihat", async () => {
    const user = userEvent.setup();
    let resolveStatus: (value: { available: boolean; enabled: boolean }) => void =
      () => {};
    mocks.autofillStatus.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveStatus = resolve;
        }),
    );
    render(<SettingsPanel onClose={vi.fn()} />);

    expect(
      await screen.findByText("Memeriksa isi otomatis…"),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("status-autofill")).not.toBeInTheDocument();

    resolveStatus({ available: true, enabled: true });
    expect(await screen.findByTestId("status-autofill")).toHaveTextContent(
      "Aktif",
    );
    expect(mocks.autofillStatus).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId("tombol-pengaturan-autofill"));
    await waitFor(() => expect(mocks.openAutofillSettings).toHaveBeenCalledTimes(1));

    setDocumentVisibility("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(mocks.autofillStatus).toHaveBeenCalledTimes(1);

    setDocumentVisibility("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() => expect(mocks.autofillStatus).toHaveBeenCalledTimes(2));
  });

  it("menampilkan Belum diaktifkan dengan tombol pengaturan", async () => {
    mocks.autofillStatus.mockResolvedValue({ available: true, enabled: false });
    render(<SettingsPanel onClose={vi.fn()} />);

    expect(await screen.findByTestId("status-autofill")).toHaveTextContent(
      "Belum diaktifkan",
    );
    expect(screen.getByTestId("tombol-pengaturan-autofill")).toBeInTheDocument();
  });

  it("menampilkan Tidak tersedia tanpa tombol pengaturan", async () => {
    mocks.autofillStatus.mockResolvedValue({ available: false, enabled: false });
    render(<SettingsPanel onClose={vi.fn()} />);

    expect(await screen.findByTestId("status-autofill")).toHaveTextContent(
      "Tidak tersedia",
    );
    expect(
      screen.queryByTestId("tombol-pengaturan-autofill"),
    ).not.toBeInTheDocument();
  });

  it("galat membuka pengaturan isi otomatis tampil sebagai toast", async () => {
    const user = userEvent.setup();
    mocks.openAutofillSettings.mockRejectedValue(
      new ApiError(
        "AUTOFILL_SETTINGS_FAILED",
        "Tidak bisa membuka pengaturan isi otomatis.",
      ),
    );
    render(<SettingsPanel onClose={vi.fn()} />);

    await user.click(
      await screen.findByTestId("tombol-pengaturan-autofill"),
    );

    await waitFor(() =>
      expect(useVault.getState().toast?.message).toBe(
        "Tidak bisa membuka pengaturan isi otomatis.",
      ),
    );
  });

  it("Uji cadangan mengabaikan pilihan null dan membuka dialog untuk JSON", async () => {
    const user = userEvent.setup();
    mocks.pickBackup
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('{"versi":3}');
    render(<SettingsPanel onClose={vi.fn()} />);

    await user.click(screen.getByTestId("tombol-uji-cadangan"));
    await waitFor(() => expect(mocks.pickBackup).toHaveBeenCalledTimes(1));
    expect(mocks.pickBackup).toHaveBeenCalledWith("id");
    expect(
      screen.queryByTestId("dialog-uji-cadangan"),
    ).not.toBeInTheDocument();

    await user.click(screen.getByTestId("tombol-uji-cadangan"));
    expect(
      await screen.findByTestId("dialog-uji-cadangan"),
    ).toBeInTheDocument();
  });

  it("galat memilih berkas cadangan tampil sebagai toast", async () => {
    const user = userEvent.setup();
    mocks.pickBackup.mockRejectedValue(
      new ApiError("BACKUP_READ_FAILED", "Gagal membaca berkas cadangan."),
    );
    render(<SettingsPanel onClose={vi.fn()} />);

    await user.click(screen.getByTestId("tombol-uji-cadangan"));

    await waitFor(() =>
      expect(useVault.getState().toast?.message).toBe(
        "Gagal membaca berkas cadangan.",
      ),
    );
  });

  it("Impor mengabaikan pratinjau null dan membuka dialog untuk pratinjau berisi", async () => {
    const user = userEvent.setup();
    mocks.importPreview
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(PREVIEW);
    render(<SettingsPanel onClose={vi.fn()} />);

    await user.click(screen.getByTestId("tombol-impor"));
    await waitFor(() => expect(mocks.importPreview).toHaveBeenCalledTimes(1));
    expect(mocks.importPreview).toHaveBeenCalledWith("id");
    expect(screen.queryByTestId("dialog-impor")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("tombol-impor"));
    expect(await screen.findByTestId("dialog-impor")).toBeInTheDocument();
    expect(screen.getByTestId("impor-bisa")).toHaveTextContent("5");
  });

  it("galat IMPORT_UNSUPPORTED tampil sebagai toast", async () => {
    const user = userEvent.setup();
    mocks.importPreview.mockRejectedValue(
      new ApiError(
        "IMPORT_UNSUPPORTED",
        "Format berkas impor tidak didukung.",
      ),
    );
    render(<SettingsPanel onClose={vi.fn()} />);

    await user.click(screen.getByTestId("tombol-impor"));

    await waitFor(() =>
      expect(useVault.getState().toast?.message).toBe(
        "Format berkas impor tidak didukung.",
      ),
    );
  });

  it("Pulihkan menampilkan pilihan mode dan mode gabung menampilkan hasil lalu memanggil reloadEntries", async () => {
    const user = userEvent.setup();
    const reloadSpy = vi.fn(async () => {});
    useVault.setState({ reloadEntries: reloadSpy });
    mocks.pickBackup.mockResolvedValue('{"versi":3}');
    mocks.restoreBackup.mockResolvedValue({
      mode: "merge",
      added: 2,
      updated: 1,
      unchanged: 3,
      removed: 0,
    });
    render(<SettingsPanel onClose={vi.fn()} />);

    await user.click(
      screen.getByTestId("tombol-pulihkan-cadangan-pengaturan"),
    );
    expect(
      screen.getByTestId("dialog-pulihkan-cadangan"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("mode-pulihkan-replace")).toBeChecked();
    expect(screen.getByTestId("mode-pulihkan-merge")).not.toBeChecked();

    await user.click(screen.getByTestId("tombol-pilih-cadangan"));
    const input = await screen.findByTestId("input-sandi-pulihkan");
    fireEvent.change(input, { target: { value: "sandi-cadangan" } });
    await user.click(screen.getByTestId("mode-pulihkan-merge"));
    await user.click(
      screen.getByTestId("tombol-pulihkan-cadangan-submit"),
    );

    await waitFor(() =>
      expect(mocks.restoreBackup).toHaveBeenCalledWith(
        '{"versi":3}',
        "sandi-cadangan",
        "merge",
      ),
    );
    const summary = await screen.findByTestId("hasil-gabung");
    expect(summary).toHaveTextContent("2 ditambah");
    expect(summary).toHaveTextContent("1 diperbarui");
    expect(summary).toHaveTextContent("3 tetap");
    expect(summary).not.toHaveTextContent("dihapus");
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(
      screen.getByTestId("dialog-pulihkan-cadangan"),
    ).toBeInTheDocument();

    await user.click(screen.getByTestId("tombol-tutup-hasil-gabung"));
    expect(
      screen.queryByTestId("dialog-pulihkan-cadangan"),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("panel-pengaturan")).toBeInTheDocument();
  });

  it("Pulihkan mode replace menutup dialog setelah berhasil", async () => {
    const user = userEvent.setup();
    mocks.pickBackup.mockResolvedValue('{"versi":3}');
    mocks.restoreBackup.mockResolvedValue({
      mode: "replace",
      status: {
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      },
    });
    render(<SettingsPanel onClose={vi.fn()} />);

    await user.click(
      screen.getByTestId("tombol-pulihkan-cadangan-pengaturan"),
    );
    await user.click(screen.getByTestId("tombol-pilih-cadangan"));
    const input = await screen.findByTestId("input-sandi-pulihkan");
    fireEvent.change(input, { target: { value: "sandi-cadangan" } });
    await user.click(
      screen.getByTestId("tombol-pulihkan-cadangan-submit"),
    );

    await waitFor(() =>
      expect(
        screen.queryByTestId("dialog-pulihkan-cadangan"),
      ).not.toBeInTheDocument(),
    );
    expect(mocks.restoreBackup).toHaveBeenCalledWith(
      '{"versi":3}',
      "sandi-cadangan",
      "replace",
    );
  });
});

describe("SettingsPanel kapabilitas", () => {
  it("menyembunyikan bagian isi otomatis saat kapabilitas autofill mati", () => {
    const mocks = installApiMock();
    useVault.setState({
      phase: "unlocked",
      capabilities: {
        biometric: false,
        autofill: false,
        nativeLanguage: false,
        sync: false,
      },
    });

    render(<SettingsPanel onClose={vi.fn()} />);

    expect(screen.queryByTestId("bagian-autofill")).not.toBeInTheDocument();
    expect(screen.getByTestId("pilih-bahasa-en")).toBeInTheDocument();
    expect(mocks.autofillStatus).not.toHaveBeenCalled();
    expect(screen.queryByTestId("bagian-sinkronisasi")).not.toBeInTheDocument();
  });

  it("menampilkan bagian sinkronisasi saat kapabilitas sync dan menahan Escape untuk dialognya", async () => {
    installApiMock();
    const onClose = vi.fn();
    useVault.setState({
      phase: "unlocked",
      capabilities: {
        biometric: false,
        autofill: false,
        nativeLanguage: false,
        sync: true,
      },
      syncStatus: makeSyncStatus(),
    });
    const user = userEvent.setup();

    render(<SettingsPanel onClose={onClose} />);

    expect(screen.getByTestId("bagian-sinkronisasi")).toBeInTheDocument();
    await user.click(screen.getByTestId("tombol-aktifkan-sinkronisasi"));
    expect(screen.getByTestId("dialog-kata-sandi-induk")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() =>
      expect(
        screen.queryByTestId("dialog-kata-sandi-induk"),
      ).not.toBeInTheDocument(),
    );
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
