import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../lib/api";
import { DAY_MS } from "../lib/backupReminder";
import { SEARCH_DEBOUNCE_MS } from "../lib/constants";
import type { EntryMeta } from "../lib/types";
import { defaultPrefs, usePrefs } from "../store/usePrefs";
import { useVault } from "../store/useVault";
import { installApiMock, type ApiMock } from "../test/api.mock";
import { ConfirmDialog } from "./ConfirmDialog";
import { EntryCard } from "./EntryCard";
import { ExportBackupDialog } from "./ExportBackupDialog";
import { VaultScreen } from "./VaultScreen";

function resetStore() {
  useVault.setState({
    phase: "unlocked",
    capabilities: {
      biometric: true,
      autofill: true,
      nativeLanguage: true,
      sync: false,
    },
    biometricUnlock: false,
    biometricAvailable: true,
    error: null,
    entries: [],
    allEntries: [],
    query: "",
    entriesLoading: false,
    toast: null,
    idleLockMs: null,
    lastActivityAt: 0,
  });
}

const RECENT = Date.now();

const ENTRI: EntryMeta[] = [
  {
    id: "e1",
    kind: "login",
    title: "Bank",
    username: "budi",
    hasNotes: false,
    url: "",
    favorite: false,
    hasTotp: false,
    tags: [],
    historyCount: 0,
    createdAt: RECENT,
    updatedAt: null,
  },
  {
    id: "e2",
    kind: "login",
    title: "Surel",
    username: "budi@contoh.id",
    hasNotes: true,
    url: "",
    favorite: false,
    hasTotp: false,
    tags: [],
    historyCount: 0,
    createdAt: RECENT,
    updatedAt: null,
  },
];

function buatEntri(
  overrides: Partial<EntryMeta> & { id: string; title: string },
): EntryMeta {
  return {
    kind: "login",
    username: "",
    hasNotes: false,
    url: "",
    favorite: false,
    hasTotp: false,
    tags: [],
    historyCount: 0,
    createdAt: RECENT,
    updatedAt: null,
    ...overrides,
  };
}

let mocks: ApiMock;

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

describe("VaultScreen", () => {
  it("memuat daftar lewat listEntries saat mount dan menampilkan judul, nama pengguna, ikon catatan", async () => {
    mocks.listEntries.mockResolvedValue(ENTRI);
    render(<VaultScreen />);

    expect(screen.getByTestId("layar-brankas")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 1, name: "Brankas" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("roda-kombinasi")).toBeInTheDocument();
    expect(await screen.findByText("Bank")).toBeInTheDocument();

    expect(mocks.listEntries).toHaveBeenCalledTimes(2);
    expect(mocks.listEntries).toHaveBeenCalledWith("all", "titleAsc");
    expect(mocks.searchEntries).not.toHaveBeenCalled();
    expect(useVault.getState().allEntries).toEqual(ENTRI);
    expect(screen.getByTestId("daftar-entri")).toBeInTheDocument();
    expect(screen.getAllByTestId("kartu-entri")).toHaveLength(2);
    expect(screen.getByText("budi@contoh.id")).toBeInTheDocument();
    expect(screen.getByText("budi@contoh.id")).toHaveClass("font-mono");
    expect(screen.getAllByLabelText("Ada catatan")).toHaveLength(1);
  });

  it("menampilkan teks brankas dalam bahasa Inggris", async () => {
    usePrefs.setState({ language: "en" });
    mocks.listEntries.mockResolvedValue(ENTRI);
    render(<VaultScreen />);

    expect(
      screen.getByRole("heading", { level: 1, name: "Vault" }),
    ).toBeInTheDocument();
    expect(await screen.findByText("2 entries")).toBeInTheDocument();
    expect(screen.getByTestId("tombol-tambah")).toHaveTextContent("Add entry");
    expect(screen.getByTestId("tombol-kunci")).toHaveTextContent("Lock");
    expect(
      screen.getByLabelText("Search titles, usernames, or URLs"),
    ).toBeInTheDocument();
  });

  it("menampilkan galat sesi sebagai alert lalu menghilang setelah checkSession sukses", async () => {
    useVault.setState({ error: "Gagal memeriksa sesi." });
    mocks.checkSession.mockResolvedValue({
      hasVault: true,
      unlocked: true,
      biometricUnlock: false,
    });
    render(<VaultScreen />);

    const alert = screen.getByRole("alert");
    expect(alert).toHaveAttribute("data-testid", "galat-sesi");
    expect(alert).toHaveTextContent("Gagal memeriksa sesi.");

    await act(async () => {
      await useVault.getState().checkSession();
    });

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(useVault.getState().error).toBeNull();
  });

  it("menampilkan status memuat selama daftar diambil", async () => {
    let selesai!: (entries: EntryMeta[]) => void;
    const pending = new Promise<EntryMeta[]>((resolve) => {
      selesai = resolve;
    });
    mocks.listEntries.mockReturnValue(pending);
    render(<VaultScreen />);

    expect(screen.getByText("Memuat…")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Memuat…");
    expect(screen.queryByTestId("daftar-kosong")).not.toBeInTheDocument();

    await act(async () => {
      selesai([ENTRI[0]]);
    });

    await waitFor(() =>
      expect(screen.queryByText("Memuat…")).not.toBeInTheDocument(),
    );
    expect(screen.getByText("Bank")).toBeInTheDocument();
  });

  it("menyalin nama pengguna lewat api.copyUsername dan menampilkan toast tanpa aksi rahasia lain", async () => {
    mocks.listEntries.mockResolvedValue([ENTRI[0]]);
    const user = userEvent.setup();
    render(<VaultScreen />);
    await screen.findByText("Bank");

    const tombol = screen.getByTestId("tombol-salin-username");
    expect(tombol).toHaveAttribute("aria-label", "Salin nama pengguna Bank");
    expect(tombol).toHaveAttribute("data-copied", "false");

    await user.click(tombol);

    expect(mocks.copyUsername).toHaveBeenCalledWith("e1");
    expect(useVault.getState().toast?.message).toBe("Nama pengguna disalin");
    expect(mocks.reveal).not.toHaveBeenCalled();
    expect(mocks.verifyBiometric).not.toHaveBeenCalled();
  });

  it("menandai tombol salin selama 1500 ms lalu mengembalikannya", async () => {
    vi.useFakeTimers();
    mocks.listEntries.mockResolvedValue([ENTRI[0]]);
    render(<VaultScreen />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    const tombol = screen.getByTestId("tombol-salin-username");
    expect(tombol).toHaveAttribute("data-copied", "false");

    await act(async () => {
      fireEvent.click(tombol);
      await Promise.resolve();
    });

    expect(tombol).toHaveAttribute("data-copied", "true");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1499);
    });
    expect(tombol).toHaveAttribute("data-copied", "true");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(tombol).toHaveAttribute("data-copied", "false");
  });

  it("mengunci brankas bila salin nama pengguna mendapat galat LOCKED", async () => {
    mocks.listEntries.mockResolvedValue([ENTRI[0]]);
    mocks.copyUsername.mockRejectedValue(
      new ApiError("LOCKED", "Brankas terkunci."),
    );
    const user = userEvent.setup();
    render(<VaultScreen />);
    await screen.findByText("Bank");

    await user.click(screen.getByTestId("tombol-salin-username"));

    await waitFor(() => expect(useVault.getState().phase).toBe("locked"));
    expect(useVault.getState()).toMatchObject({
      phase: "locked",
      error: null,
      toast: null,
    });
  });

  it("menampilkan toast bila salin nama pengguna gagal dengan galat lain", async () => {
    mocks.listEntries.mockResolvedValue([ENTRI[0]]);
    mocks.copyUsername.mockRejectedValue(
      new ApiError("CLIPBOARD_FAILED", "Papan klip tidak bisa ditulis."),
    );
    const user = userEvent.setup();
    render(<VaultScreen />);
    await screen.findByText("Bank");

    await user.click(screen.getByTestId("tombol-salin-username"));

    await waitFor(() =>
      expect(useVault.getState().toast?.message).toBe(
        "Papan klip tidak bisa ditulis.",
      ),
    );
    expect(useVault.getState().phase).toBe("unlocked");
  });

  describe("sakelar sidik jari", () => {
    it("mencerminkan biometricUnlock false lalu mengaktifkan lewat api", async () => {
      const user = userEvent.setup();
      render(<VaultScreen />);
      await screen.findByTestId("daftar-kosong");

      const sakelar = screen.getByTestId("sakelar-sidik-jari");
      expect(sakelar).toHaveAttribute("role", "switch");
      expect(sakelar).toHaveAttribute("aria-checked", "false");
      expect(sakelar).toHaveTextContent("Buka dengan sidik jari");
      expect(
        screen.getByRole("switch", { name: "Buka dengan sidik jari" }),
      ).toBe(sakelar);

      await user.click(sakelar);

      await waitFor(() =>
        expect(mocks.enableBiometricUnlock).toHaveBeenCalledTimes(1),
      );
      expect(mocks.disableBiometricUnlock).not.toHaveBeenCalled();
      expect(useVault.getState()).toMatchObject({
        biometricUnlock: true,
        toast: { message: "Buka dengan sidik jari diaktifkan." },
      });
      expect(sakelar).toHaveAttribute("aria-checked", "true");
    });

    it("mencerminkan biometricUnlock true lalu menonaktifkan lewat api", async () => {
      useVault.setState({ biometricUnlock: true });
      const user = userEvent.setup();
      render(<VaultScreen />);
      await screen.findByTestId("daftar-kosong");

      const sakelar = screen.getByTestId("sakelar-sidik-jari");
      expect(sakelar).toHaveAttribute("aria-checked", "true");

      await user.click(sakelar);

      await waitFor(() =>
        expect(mocks.disableBiometricUnlock).toHaveBeenCalledTimes(1),
      );
      expect(mocks.enableBiometricUnlock).not.toHaveBeenCalled();
      expect(useVault.getState()).toMatchObject({
        biometricUnlock: false,
        toast: { message: "Buka dengan sidik jari dimatikan." },
      });
      expect(sakelar).toHaveAttribute("aria-checked", "false");
    });

    it("menampilkan toast bila gagal mengubah biometrik", async () => {
      const pesan = "Verifikasi sidik jari gagal atau dibatalkan.";
      mocks.enableBiometricUnlock.mockRejectedValue(
        new ApiError("BIOMETRIC_FAILED", pesan),
      );
      const user = userEvent.setup();
      render(<VaultScreen />);
      await screen.findByTestId("daftar-kosong");

      await user.click(screen.getByTestId("sakelar-sidik-jari"));

      await waitFor(() =>
        expect(useVault.getState().toast?.message).toBe(pesan),
      );
      expect(useVault.getState().biometricUnlock).toBe(false);
      expect(screen.getByTestId("sakelar-sidik-jari")).toHaveAttribute(
        "aria-checked",
        "false",
      );
    });

    it("mengabaikan klik ganda saat menunggu, menonaktifkan tombol, lalu pulih setelah selesai", async () => {
      let resolveEnable!: () => void;
      mocks.enableBiometricUnlock.mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            resolveEnable = resolve;
          }),
      );
      render(<VaultScreen />);
      await screen.findByTestId("daftar-kosong");
      const sakelar = screen.getByTestId("sakelar-sidik-jari");

      await act(async () => {
        fireEvent.click(sakelar);
        fireEvent.click(sakelar);
      });

      expect(mocks.enableBiometricUnlock).toHaveBeenCalledTimes(1);
      expect(mocks.disableBiometricUnlock).not.toHaveBeenCalled();
      expect(sakelar).toBeDisabled();
      expect(sakelar).toHaveAttribute("aria-busy", "true");

      await act(async () => {
        resolveEnable();
        await Promise.resolve();
      });
      await waitFor(() => expect(sakelar).toBeEnabled());

      expect(sakelar).not.toHaveAttribute("aria-busy");
      expect(sakelar).toHaveAttribute("aria-checked", "true");
      expect(useVault.getState()).toMatchObject({
        biometricUnlock: true,
        toast: { message: "Buka dengan sidik jari diaktifkan." },
      });
    });

    it("menonaktifkan sakelar dan menjelaskan bila sidik jari tidak tersedia", async () => {
      useVault.setState({ biometricUnlock: false, biometricAvailable: false });
      render(<VaultScreen />);
      await screen.findByTestId("daftar-kosong");

      const sakelar = screen.getByTestId("sakelar-sidik-jari");
      const info = screen.getByTestId("info-sidik-jari");
      expect(sakelar).toBeDisabled();
      expect(info).toHaveTextContent(
        "Sidik jari tidak tersedia atau belum terdaftar di perangkat ini. Atur di pengaturan sistem, lalu coba lagi.",
      );
      expect(sakelar).toHaveAttribute("aria-describedby", info.id);
    });

    it("tetap bisa mematikan sidik jari yang sudah aktif saat sensor tidak tersedia", async () => {
      useVault.setState({ biometricUnlock: true, biometricAvailable: false });
      const user = userEvent.setup();
      render(<VaultScreen />);
      await screen.findByTestId("daftar-kosong");

      const sakelar = screen.getByTestId("sakelar-sidik-jari");
      expect(sakelar).toBeEnabled();
      expect(sakelar).toHaveAttribute("aria-checked", "true");

      await user.click(sakelar);

      await waitFor(() =>
        expect(mocks.disableBiometricUnlock).toHaveBeenCalledTimes(1),
      );
      expect(useVault.getState().biometricUnlock).toBe(false);
    });

    it("menyembunyikan info saat sidik jari tersedia", async () => {
      render(<VaultScreen />);
      await screen.findByTestId("daftar-kosong");

      expect(screen.getByTestId("sakelar-sidik-jari")).toBeEnabled();
      expect(screen.queryByTestId("info-sidik-jari")).not.toBeInTheDocument();
    });
  });

  describe("pencarian", () => {
    it("mencari setelah debounce 120 ms lalu kembali ke listEntries saat query dihapus", async () => {
      vi.useFakeTimers();
      mocks.listEntries.mockResolvedValue(ENTRI);
      mocks.searchEntries.mockResolvedValue([ENTRI[0]]);
      render(<VaultScreen />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(mocks.listEntries).toHaveBeenCalledTimes(2);
      expect(screen.getByText("Bank")).toBeInTheDocument();
      expect(screen.getByText("Surel")).toBeInTheDocument();

      const input = screen.getByTestId("input-cari");
      expect(input).toHaveAttribute("type", "search");
      expect(
        screen.getByLabelText("Cari judul, nama pengguna, atau URL"),
      ).toBe(input);

      fireEvent.change(input, { target: { value: "bank" } });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS - 1);
      });
      expect(mocks.searchEntries).not.toHaveBeenCalled();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(mocks.searchEntries).toHaveBeenCalledWith("bank", "all", "titleAsc");
      expect(useVault.getState().query).toBe("bank");
      expect(screen.getByText("Bank")).toBeInTheDocument();
      expect(screen.queryByText("Surel")).not.toBeInTheDocument();

      fireEvent.change(input, { target: { value: "" } });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
      });
      expect(mocks.listEntries).toHaveBeenCalledTimes(5);
      expect(useVault.getState().query).toBe("");
      expect(screen.getByText("Bank")).toBeInTheDocument();
      expect(screen.getByText("Surel")).toBeInTheDocument();
    });

    it("membatalkan pencarian tertunda saat unmount", async () => {
      vi.useFakeTimers();
      const { unmount } = render(<VaultScreen />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });

      fireEvent.change(screen.getByTestId("input-cari"), {
        target: { value: "bank" },
      });
      unmount();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
      });
      expect(mocks.searchEntries).not.toHaveBeenCalled();
    });

    it("menampilkan teks kosong saat belum ada entri", async () => {
      render(<VaultScreen />);

      const kosong = await screen.findByTestId("daftar-kosong");
      expect(kosong).toHaveTextContent(
        "Belum ada entri. Tambahkan akun pertama.",
      );
      expect(screen.queryByText("Memuat…")).not.toBeInTheDocument();
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });

    it("menampilkan teks tidak cocok saat pencarian kosong dan memakai query store", async () => {
      vi.useFakeTimers();
      render(<VaultScreen />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.getByTestId("daftar-kosong")).toHaveTextContent(
        "Belum ada entri. Tambahkan akun pertama.",
      );

      fireEvent.change(screen.getByTestId("input-cari"), {
        target: { value: "tidakada" },
      });
      expect(screen.getByTestId("daftar-kosong")).toHaveTextContent(
        "Belum ada entri. Tambahkan akun pertama.",
      );

      await act(async () => {
        await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
      });
      expect(mocks.searchEntries).toHaveBeenCalledWith("tidakada", "all", "titleAsc");
      expect(screen.getByTestId("daftar-kosong")).toHaveTextContent(
        "Tidak ada entri yang cocok.",
      );
    });
  });

  it("mengunci brankas saat tombol Kunci diklik", async () => {
    const user = userEvent.setup();
    render(<VaultScreen />);
    await screen.findByTestId("daftar-kosong");

    const tombol = screen.getByTestId("tombol-kunci");
    expect(tombol).toHaveTextContent("Kunci");
    await user.click(tombol);

    await waitFor(() => expect(mocks.lock).toHaveBeenCalledTimes(1));
    expect(useVault.getState().phase).toBe("locked");
  });

  it("membuka detail saat kartu diklik dan menutupnya saat Kembali diklik", async () => {
    mocks.listEntries.mockResolvedValue(ENTRI);
    const user = userEvent.setup();
    render(<VaultScreen />);
    await screen.findByText("Bank");

    const kartu = screen.getAllByTestId("kartu-entri")[0];
    const tombolBuka = within(kartu).getAllByRole("button")[0];
    tombolBuka.focus();
    await user.click(tombolBuka);

    const detail = screen.getByTestId("detail-entri");
    expect(detail).toBeInTheDocument();
    expect(
      within(detail).getByRole("heading", { level: 2, name: "Bank" }),
    ).toBeInTheDocument();
    const kembali = within(detail).getByRole("button", { name: "Kembali" });
    expect(kembali).toHaveFocus();
    expect(
      within(detail).getByRole("button", { name: "Ubah" }),
    ).toBeInTheDocument();
    expect(
      within(detail).getByRole("button", { name: "Hapus" }),
    ).toBeInTheDocument();

    await user.click(kembali);

    expect(screen.queryByTestId("detail-entri")).not.toBeInTheDocument();
    expect(screen.getByTestId("daftar-entri")).toBeInTheDocument();
    expect(tombolBuka).toHaveFocus();
  });

  it("menyegarkan detail dari entries terbaru dan menutupnya bila entri hilang", async () => {
    mocks.listEntries.mockResolvedValue(ENTRI);
    const user = userEvent.setup();
    render(<VaultScreen />);
    await screen.findByText("Bank");

    const kartu = screen.getAllByTestId("kartu-entri")[0];
    await user.click(within(kartu).getAllByRole("button")[0]);

    act(() => {
      useVault.setState({
        entries: [
          {
            id: "e1",
            kind: "login",
            title: "Bank Baru",
            username: "budi.baru",
            hasNotes: true,
            url: "",
            favorite: false,
            hasTotp: false,
            tags: [],
            historyCount: 0,
            createdAt: RECENT,
            updatedAt: null,
          },
          ENTRI[1],
        ],
      });
    });

    const detail = screen.getByTestId("detail-entri");
    expect(
      within(detail).getByRole("heading", { level: 2, name: "Bank Baru" }),
    ).toBeInTheDocument();
    expect(within(detail).getByText("budi.baru")).toHaveClass("font-mono");
    expect(
      within(detail).getByRole("region", { name: "Catatan" }),
    ).toBeInTheDocument();

    act(() => {
      useVault.setState({ entries: [ENTRI[1]] });
    });

    expect(screen.queryByTestId("detail-entri")).not.toBeInTheDocument();
    expect(screen.getByTestId("daftar-entri")).toBeInTheDocument();
  });

  it("mengosongkan pilihan detail saat entri hilang agar tidak terbuka lagi bila entri kembali", async () => {
    mocks.listEntries.mockResolvedValue(ENTRI);
    const user = userEvent.setup();
    render(<VaultScreen />);
    await screen.findByText("Bank");

    const kartu = screen.getAllByTestId("kartu-entri")[0];
    await user.click(within(kartu).getAllByRole("button")[0]);
    expect(screen.getByTestId("detail-entri")).toBeInTheDocument();

    act(() => {
      useVault.setState({ entries: [ENTRI[1]] });
    });
    expect(screen.queryByTestId("detail-entri")).not.toBeInTheDocument();

    act(() => {
      useVault.setState({ entries: ENTRI });
    });
    expect(screen.queryByTestId("detail-entri")).not.toBeInTheDocument();
  });
});

describe("EntryCard", () => {
  it("memanggil onOpen saat tombol utama diklik dan tidak saat tombol salin diklik", async () => {
    const onOpen = vi.fn();
    const entry = ENTRI[0];
    const user = userEvent.setup();
    render(
      <ul>
        <EntryCard entry={entry} index={0} onOpen={onOpen} />
      </ul>,
    );

    const kartu = screen.getByTestId("kartu-entri");
    const tombol = within(kartu).getAllByRole("button");
    expect(tombol).toHaveLength(2);

    await user.click(tombol[0]);
    expect(onOpen).toHaveBeenCalledWith("e1");

    onOpen.mockClear();
    await user.click(tombol[1]);
    expect(onOpen).not.toHaveBeenCalled();
    expect(mocks.copyUsername).toHaveBeenCalledWith("e1");
    expect(useVault.getState().toast?.message).toBe("Nama pengguna disalin");
  });

  it("tidak menampilkan toast bila salin selesai setelah unmount", async () => {
    let resolveCopy!: () => void;
    mocks.copyUsername.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveCopy = resolve;
        }),
    );
    const { unmount } = render(
      <ul>
        <EntryCard entry={ENTRI[0]} index={0} onOpen={vi.fn()} />
      </ul>,
    );
    fireEvent.click(screen.getByTestId("tombol-salin-username"));
    expect(mocks.copyUsername).toHaveBeenCalledWith("e1");

    unmount();
    await act(async () => {
      resolveCopy();
      await Promise.resolve();
    });

    expect(useVault.getState().toast).toBeNull();
  });

  it("tidak menampilkan toast bila salin selesai setelah brankas terkunci", async () => {
    let resolveCopy!: () => void;
    mocks.copyUsername.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveCopy = resolve;
        }),
    );
    render(
      <ul>
        <EntryCard entry={ENTRI[0]} index={0} onOpen={vi.fn()} />
      </ul>,
    );
    fireEvent.click(screen.getByTestId("tombol-salin-username"));

    await act(async () => {
      useVault.setState({ phase: "locked" });
    });
    await act(async () => {
      resolveCopy();
      await Promise.resolve();
    });

    expect(useVault.getState().toast).toBeNull();
    expect(screen.getByTestId("tombol-salin-username")).toHaveAttribute(
      "data-copied",
      "false",
    );
  });

  it("tetap menampilkan toast galat saat masih terpasang", async () => {
    mocks.copyUsername.mockRejectedValue(
      new ApiError("CLIPBOARD_FAILED", "Papan klip tidak bisa ditulis."),
    );
    render(
      <ul>
        <EntryCard entry={ENTRI[0]} index={0} onOpen={vi.fn()} />
      </ul>,
    );

    fireEvent.click(screen.getByTestId("tombol-salin-username"));

    await waitFor(() =>
      expect(useVault.getState().toast?.message).toBe(
        "Papan klip tidak bisa ditulis.",
      ),
    );
    expect(useVault.getState().phase).toBe("unlocked");
  });

  it("menampilkan favorit, domain URL, dan menyalin URL tanpa membuka detail", async () => {
    const onOpen = vi.fn();
    const entry: EntryMeta = {
      ...ENTRI[0],
      url: "https://www.bank.contoh.id/masuk",
      favorite: true,
    };
    const user = userEvent.setup();
    render(
      <ul>
        <EntryCard entry={entry} index={0} onOpen={onOpen} />
      </ul>,
    );

    expect(screen.getByRole("img", { name: "Favorit" })).toBeInTheDocument();
    expect(screen.getByText("bank.contoh.id")).toBeInTheDocument();
    const kartu = screen.getByTestId("kartu-entri");
    const tombol = within(kartu).getAllByRole("button");
    expect(tombol).toHaveLength(3);
    expect(tombol[0]).toHaveAccessibleName(/Bank/);
    const tombolUrl = screen.getByTestId("tombol-salin-url");
    expect(tombolUrl).toHaveAccessibleName("Salin URL Bank");
    expect(tombolUrl).toHaveAttribute("data-copied", "false");

    await user.click(tombolUrl);

    expect(onOpen).not.toHaveBeenCalled();
    expect(mocks.copyUrl).toHaveBeenCalledWith("e1");
    expect(mocks.copyUsername).not.toHaveBeenCalled();
    expect(useVault.getState().toast?.message).toBe("URL disalin");
    expect(tombolUrl).toHaveAttribute("data-copied", "true");
  });

  it("tanpa URL tidak menampilkan tombol salin URL maupun ikon favorit", () => {
    render(
      <ul>
        <EntryCard entry={ENTRI[0]} index={0} onOpen={vi.fn()} />
      </ul>,
    );

    expect(screen.queryByTestId("tombol-salin-url")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("img", { name: "Favorit" }),
    ).not.toBeInTheDocument();
    expect(within(screen.getByTestId("kartu-entri")).getAllByRole("button")).toHaveLength(2);
  });

  it("salin URL dengan LOCKED mengunci brankas dan galat lain menampilkan toast", async () => {
    const entry: EntryMeta = { ...ENTRI[0], url: "https://contoh.id" };
    mocks.copyUrl.mockRejectedValueOnce(
      new ApiError("LOCKED", "Brankas terkunci."),
    );
    const { unmount } = render(
      <ul>
        <EntryCard entry={entry} index={0} onOpen={vi.fn()} />
      </ul>,
    );

    fireEvent.click(screen.getByTestId("tombol-salin-url"));
    await waitFor(() => expect(useVault.getState().phase).toBe("locked"));
    unmount();
    resetStore();

    mocks.copyUrl.mockRejectedValueOnce(
      new ApiError("CLIPBOARD_FAILED", "Papan klip tidak bisa ditulis."),
    );
    render(
      <ul>
        <EntryCard entry={entry} index={0} onOpen={vi.fn()} />
      </ul>,
    );

    fireEvent.click(screen.getByTestId("tombol-salin-url"));
    await waitFor(() =>
      expect(useVault.getState().toast?.message).toBe(
        "Papan klip tidak bisa ditulis.",
      ),
    );
    expect(useVault.getState().phase).toBe("unlocked");
    expect(screen.getByTestId("tombol-salin-url")).toHaveAttribute(
      "data-copied",
      "false",
    );
  });
});

describe("ConfirmDialog", () => {
  it("menampilkan alertdialog dengan judul dan pesan, fokus awal ke Batal, lalu mengembalikan fokus saat unmount", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const trigger = document.createElement("button");
    trigger.textContent = "Pemicu";
    document.body.appendChild(trigger);
    trigger.focus();

    const { unmount } = render(
      <ConfirmDialog
        title="Hapus entri?"
        message='Entri "Bank" akan dihapus dari brankas.'
        confirmLabel="Hapus"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(
      within(dialog).getByRole("heading", { level: 2, name: "Hapus entri?" }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText('Entri "Bank" akan dihapus dari brankas.'),
    ).toBeInTheDocument();

    const batal = within(dialog).getByRole("button", { name: "Batal" });
    expect(batal).toHaveFocus();

    await user.click(batal);
    expect(onCancel).toHaveBeenCalledTimes(1);

    const konfirmasi = within(dialog).getByRole("button", { name: "Hapus" });
    expect(konfirmasi.className).toContain("kv-btn-solid-danger");
    await user.click(konfirmasi);
    expect(onConfirm).toHaveBeenCalledTimes(1);

    unmount();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });

  it("menonaktifkan konfirmasi saat sibuk dan mengabaikan Escape saat sibuk", async () => {
    const onCancel = vi.fn();
    const { rerender } = render(
      <ConfirmDialog
        title="Hapus entri?"
        message="Pesan"
        confirmLabel="Hapus"
        onConfirm={vi.fn()}
        onCancel={onCancel}
        busy
      />,
    );

    expect(screen.getByRole("button", { name: "Hapus" })).toBeDisabled();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onCancel).not.toHaveBeenCalled();

    rerender(
      <ConfirmDialog
        title="Hapus entri?"
        message="Pesan"
        confirmLabel="Hapus"
        onConfirm={vi.fn()}
        onCancel={onCancel}
        busy={false}
      />,
    );
    expect(screen.getByRole("button", { name: "Hapus" })).toBeEnabled();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

describe("VaultScreen alur tambah, ubah, hapus", () => {
  async function openFirstCard(user: ReturnType<typeof userEvent.setup>) {
    const kartu = screen.getAllByTestId("kartu-entri")[0];
    await user.click(within(kartu).getAllByRole("button")[0]);
  }

  it("Tambah entri membuka form, simpan memanggil saveEntry id null, menampilkan toast, memilih entri, dan memuat ulang daftar", async () => {
    const user = userEvent.setup();
    const metaBaru: EntryMeta = {
      id: "e3",
      kind: "login",
      title: "Baru",
      username: "sari",
      hasNotes: false,
      url: "",
      favorite: false,
      hasTotp: false,
      tags: [],
      historyCount: 0,
      createdAt: RECENT,
      updatedAt: null,
    };
    mocks.listEntries.mockResolvedValue(ENTRI);
    mocks.saveEntry.mockResolvedValue(metaBaru);
    render(<VaultScreen />);
    await screen.findByText("Bank");

    await user.click(screen.getByTestId("tombol-tambah"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByTestId("detail-entri")).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId("input-judul"), {
      target: { value: "Baru" },
    });
    fireEvent.change(screen.getByTestId("input-username"), {
      target: { value: "sari" },
    });
    fireEvent.change(screen.getByTestId("input-password"), {
      target: { value: "rahasia" },
    });
    await user.click(screen.getByTestId("tombol-simpan"));

    await waitFor(() =>
      expect(mocks.saveEntry).toHaveBeenCalledWith({
        id: null,
        kind: "login",
        tags: [],
        card: null,
        title: "Baru",
        username: "sari",
        password: "rahasia",
        notes: "",
        url: "",
        favorite: false,
        totp: { action: "keep" },
      }),
    );
    await waitFor(() =>
      expect(useVault.getState().toast?.message).toBe("Entri disimpan."),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    const detail = await screen.findByTestId("detail-entri");
    expect(
      within(detail).getByRole("heading", { level: 2, name: "Baru" }),
    ).toBeInTheDocument();
    await waitFor(() => expect(mocks.listEntries).toHaveBeenCalledTimes(4));
  });

  it("metadata terbaru hasil simpan tetap tampil walau daftar yang dimuat belum memuatnya", async () => {
    const user = userEvent.setup();
    const metaBaru: EntryMeta = {
      id: "e9",
      kind: "login",
      title: "Segar",
      username: "sari",
      hasNotes: true,
      url: "",
      favorite: false,
      hasTotp: false,
      tags: [],
      historyCount: 0,
      createdAt: RECENT,
      updatedAt: null,
    };
    mocks.listEntries.mockResolvedValue([]);
    mocks.saveEntry.mockResolvedValue(metaBaru);
    render(<VaultScreen />);
    await screen.findByTestId("daftar-kosong");

    await user.click(screen.getByTestId("tombol-tambah"));
    fireEvent.change(screen.getByTestId("input-judul"), {
      target: { value: "Segar" },
    });
    fireEvent.change(screen.getByTestId("input-password"), {
      target: { value: "rahasia" },
    });
    await user.click(screen.getByTestId("tombol-simpan"));

    const detail = await screen.findByTestId("detail-entri");
    expect(
      within(detail).getByRole("heading", { level: 2, name: "Segar" }),
    ).toBeInTheDocument();
    expect(mocks.listEntries).toHaveBeenCalledTimes(4);
    expect(useVault.getState().toast?.message).toBe("Entri disimpan.");
  });

  it("Ubah memverifikasi lebih dulu, batal tidak membuka form, lalu setelah sidik jari form terisi dan simpan mengirim id entri", async () => {
    const user = userEvent.setup();
    const entry = ENTRI[1];
    const metaBaru: EntryMeta = {
      id: "e2",
      kind: "login",
      title: "Surel Baru",
      username: "budi@contoh.id",
      hasNotes: true,
      url: "",
      favorite: false,
      hasTotp: false,
      tags: [],
      historyCount: 0,
      createdAt: RECENT,
      updatedAt: null,
    };
    let daftar = ENTRI;
    mocks.listEntries.mockImplementation(async () => daftar);
    mocks.reveal.mockImplementation((_id, field) =>
      Promise.resolve(field === "password" ? "rahasia" : "catatan"),
    );
    mocks.saveEntry.mockImplementation(async () => {
      daftar = [ENTRI[0], metaBaru];
      return metaBaru;
    });
    render(<VaultScreen />);
    await screen.findByText("Surel");

    const kartu = screen.getAllByTestId("kartu-entri")[1];
    await user.click(within(kartu).getAllByRole("button")[0]);
    expect(
      within(screen.getByTestId("detail-entri")).getByRole("heading", {
        level: 2,
        name: "Surel",
      }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Ubah" }));
    const sheet = await screen.findByTestId("lembar-verifikasi");
    expect(screen.queryByTestId("detail-entri")).not.toBeInTheDocument();
    expect(screen.queryByTestId("formulir-entri")).not.toBeInTheDocument();

    await user.click(within(sheet).getByRole("button", { name: "Batal" }));
    await waitFor(() =>
      expect(screen.queryByTestId("lembar-verifikasi")).not.toBeInTheDocument(),
    );
    expect(screen.queryByTestId("formulir-entri")).not.toBeInTheDocument();
    expect(mocks.reveal).not.toHaveBeenCalled();
    expect(screen.getByTestId("detail-entri")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Ubah" }));
    await screen.findByTestId("lembar-verifikasi");
    await user.click(screen.getByTestId("tombol-gunakan-sidik-jari"));

    await screen.findByRole("dialog");
    await waitFor(() =>
      expect(screen.getByTestId("input-password")).toHaveValue("rahasia"),
    );
    expect(screen.getByTestId("input-notes")).toHaveValue("catatan");
    expect(screen.getByTestId("input-judul")).toHaveValue("Surel");
    expect(screen.getByTestId("input-username")).toHaveValue(
      "budi@contoh.id",
    );
    expect(mocks.verifyBiometric).toHaveBeenCalledWith("e2");
    expect(mocks.reveal).toHaveBeenCalledWith("e2", "password");
    expect(mocks.reveal).toHaveBeenCalledWith("e2", "notes");
    expect(screen.queryByTestId("detail-entri")).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId("input-judul"), {
      target: { value: "Surel Baru" },
    });
    await user.click(screen.getByTestId("tombol-simpan"));

    await waitFor(() =>
      expect(mocks.saveEntry).toHaveBeenCalledWith({
        id: "e2",
        kind: "login",
        tags: [],
        card: null,
        title: "Surel Baru",
        username: "budi@contoh.id",
        password: "rahasia",
        notes: "catatan",
        url: "",
        favorite: false,
        totp: { action: "keep" },
      }),
    );
    await waitFor(() =>
      expect(useVault.getState().toast?.message).toBe("Entri diperbarui."),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    const detail = await screen.findByTestId("detail-entri");
    expect(
      within(detail).getByRole("heading", { level: 2, name: "Surel Baru" }),
    ).toBeInTheDocument();
    await waitFor(() => expect(mocks.listEntries).toHaveBeenCalledTimes(4));
  });

  it("Hapus membuka dialog konfirmasi; Batal menutup tanpa memanggil deleteEntry", async () => {
    const user = userEvent.setup();
    mocks.listEntries.mockResolvedValue(ENTRI);
    render(<VaultScreen />);
    await screen.findByText("Bank");
    await openFirstCard(user);

    await user.click(
      within(screen.getByTestId("detail-entri")).getByRole("button", {
        name: "Hapus",
      }),
    );

    const dialog = screen.getByRole("alertdialog");
    expect(
      within(dialog).getByRole("heading", { level: 2, name: "Hapus entri?" }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText('Entri "Bank" akan dihapus dari brankas.'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("detail-entri")).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Batal" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(mocks.deleteEntry).not.toHaveBeenCalled();
    expect(screen.getByTestId("detail-entri")).toBeInTheDocument();
  });

  it("konfirmasi Hapus memanggil deleteEntry, menutup detail dan dialog, toast, lalu memuat ulang", async () => {
    const user = userEvent.setup();
    mocks.listEntries.mockResolvedValue(ENTRI);
    render(<VaultScreen />);
    await screen.findByText("Bank");
    await openFirstCard(user);

    await user.click(
      within(screen.getByTestId("detail-entri")).getByRole("button", {
        name: "Hapus",
      }),
    );
    const dialog = screen.getByRole("alertdialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Hapus" }),
    );

    await waitFor(() => expect(mocks.deleteEntry).toHaveBeenCalledWith("e1"));
    await waitFor(() =>
      expect(useVault.getState().toast?.message).toBe("Entri dihapus."),
    );
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.queryByTestId("detail-entri")).not.toBeInTheDocument();
    await waitFor(() => expect(mocks.listEntries).toHaveBeenCalledTimes(4));
  });

  it("deleteEntry VERIFICATION_REQUIRED membuka VerifySheet lalu mengulang deleteEntry setelah sidik jari", async () => {
    const user = userEvent.setup();
    mocks.listEntries.mockResolvedValue(ENTRI);
    mocks.deleteEntry
      .mockRejectedValueOnce(
        new ApiError("VERIFICATION_REQUIRED", "Verifikasi diperlukan."),
      )
      .mockResolvedValueOnce(undefined);
    render(<VaultScreen />);
    await screen.findByText("Bank");
    await openFirstCard(user);

    await user.click(
      within(screen.getByTestId("detail-entri")).getByRole("button", {
        name: "Hapus",
      }),
    );
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Hapus",
      }),
    );

    expect(await screen.findByTestId("lembar-verifikasi")).toBeInTheDocument();
    expect(screen.queryByTestId("dialog-konfirmasi")).not.toBeInTheDocument();
    await user.click(screen.getByTestId("tombol-gunakan-sidik-jari"));

    await waitFor(() => expect(mocks.deleteEntry).toHaveBeenCalledTimes(2));
    expect(mocks.verifyBiometric).toHaveBeenCalledWith("e1");
    await waitFor(() =>
      expect(useVault.getState().toast?.message).toBe("Entri dihapus."),
    );
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
    expect(screen.queryByTestId("detail-entri")).not.toBeInTheDocument();
    expect(screen.queryByTestId("lembar-verifikasi")).not.toBeInTheDocument();
    await waitFor(() => expect(mocks.listEntries).toHaveBeenCalledTimes(4));
  });

  it("Escape saat verifikasi hapus tidak pending menutup VerifySheet dan mengembalikan dialog tanpa deleteEntry lagi", async () => {
    const user = userEvent.setup();
    mocks.listEntries.mockResolvedValue(ENTRI);
    mocks.deleteEntry.mockRejectedValueOnce(
      new ApiError("VERIFICATION_REQUIRED", "Verifikasi diperlukan."),
    );
    render(<VaultScreen />);
    await screen.findByText("Bank");
    await openFirstCard(user);

    await user.click(
      within(screen.getByTestId("detail-entri")).getByRole("button", {
        name: "Hapus",
      }),
    );
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Hapus",
      }),
    );

    expect(await screen.findByTestId("lembar-verifikasi")).toBeInTheDocument();
    expect(screen.queryByTestId("dialog-konfirmasi")).not.toBeInTheDocument();
    expect(mocks.deleteEntry).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: "Escape" });

    await waitFor(() =>
      expect(screen.queryByTestId("lembar-verifikasi")).not.toBeInTheDocument(),
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Hapus entri?");
    expect(mocks.deleteEntry).toHaveBeenCalledTimes(1);
  });

  it("Escape saat verifikasi hapus pending tidak menutup VerifySheet maupun menampilkan dialog", async () => {
    const user = userEvent.setup();
    mocks.listEntries.mockResolvedValue(ENTRI);
    mocks.deleteEntry.mockRejectedValueOnce(
      new ApiError("VERIFICATION_REQUIRED", "Verifikasi diperlukan."),
    );
    mocks.verifyBiometric.mockImplementation(
      () => new Promise<void>(() => {}),
    );
    render(<VaultScreen />);
    await screen.findByText("Bank");
    await openFirstCard(user);

    await user.click(
      within(screen.getByTestId("detail-entri")).getByRole("button", {
        name: "Hapus",
      }),
    );
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Hapus",
      }),
    );

    const sheet = await screen.findByTestId("lembar-verifikasi");
    expect(screen.queryByTestId("dialog-konfirmasi")).not.toBeInTheDocument();
    await user.click(
      within(sheet).getByTestId("tombol-gunakan-sidik-jari"),
    );
    expect(mocks.verifyBiometric).toHaveBeenCalledWith("e1");

    fireEvent.keyDown(window, { key: "Escape" });
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByTestId("lembar-verifikasi")).toBeInTheDocument();
    expect(screen.queryByTestId("dialog-konfirmasi")).not.toBeInTheDocument();
    expect(mocks.deleteEntry).toHaveBeenCalledTimes(1);
  });

  it("deleteEntry dengan galat lain menampilkan toast dan dialog boleh tetap terbuka", async () => {
    const user = userEvent.setup();
    mocks.listEntries.mockResolvedValue(ENTRI);
    mocks.deleteEntry.mockRejectedValue(
      new ApiError("STORAGE_FAILED", "Gagal menghapus entri."),
    );
    render(<VaultScreen />);
    await screen.findByText("Bank");
    await openFirstCard(user);

    await user.click(
      within(screen.getByTestId("detail-entri")).getByRole("button", {
        name: "Hapus",
      }),
    );
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Hapus",
      }),
    );

    await waitFor(() =>
      expect(useVault.getState().toast?.message).toBe(
        "Gagal menghapus entri.",
      ),
    );
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(mocks.listEntries).toHaveBeenCalledTimes(2);
  });
});

describe("chip filter tag dan metadata semua entri", () => {
  it("menampilkan chip tag dari metadata semua entri walau filter favorit atau pencarian menyaring daftar", async () => {
    const favorit = buatEntri({
      id: "f1",
      title: "Bank",
      favorite: true,
      tags: ["Pribadi"],
    });
    const lain = buatEntri({
      id: "f2",
      title: "Kantor",
      favorite: false,
      tags: ["Kerja", "pribadi"],
    });
    usePrefs.setState({ entryFilter: "favorite" });
    mocks.listEntries.mockImplementation(async (filter) =>
      filter === "favorite" ? [favorit] : [favorit, lain],
    );
    render(<VaultScreen />);
    await screen.findByText("Bank");

    expect(screen.getByTestId("chip-semua")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByTestId("chip-favorit")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByTestId("chip-tag-kerja")).toHaveTextContent("Kerja");
    expect(screen.getByTestId("chip-tag-pribadi")).toHaveTextContent("Pribadi");
    expect(screen.queryByTestId("chip-tag-Pribadi")).not.toBeInTheDocument();
    expect(screen.queryByText("Kantor")).not.toBeInTheDocument();

    mocks.searchEntries.mockResolvedValue([]);
    fireEvent.change(screen.getByTestId("input-cari"), {
      target: { value: "tidakada" },
    });
    await waitFor(
      () => expect(mocks.searchEntries).toHaveBeenCalledTimes(1),
      { timeout: 2000 },
    );
    expect(screen.getByTestId("chip-tag-kerja")).toBeInTheDocument();
    expect(screen.getByTestId("chip-tag-pribadi")).toBeInTheDocument();
  });

  it("mengklik chip tag menyimpan filter { tag } dan memuat daftar tersaring dengan urutan aktif", async () => {
    const kerja = buatEntri({ id: "k1", title: "Kantor", tags: ["Kerja"] });
    const bank = buatEntri({ id: "k2", title: "Bank", tags: ["Bank"] });
    usePrefs.setState({ entrySort: "titleDesc" });
    mocks.listEntries.mockImplementation(async (filter) =>
      typeof filter === "object" && filter.tag.toLowerCase() === "kerja"
        ? [kerja]
        : [bank, kerja],
    );
    render(<VaultScreen />);
    await screen.findByText("Kantor");
    expect(screen.getAllByTestId("kartu-entri")).toHaveLength(2);
    expect(screen.getByTestId("chip-semua")).toBeInTheDocument();
    expect(screen.getByTestId("chip-favorit")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("chip-tag-kerja"));

    await waitFor(() =>
      expect(usePrefs.getState().entryFilter).toEqual({ tag: "Kerja" }),
    );
    await waitFor(() =>
      expect(mocks.listEntries).toHaveBeenCalledWith(
        { tag: "Kerja" },
        "titleDesc",
      ),
    );
    await waitFor(() =>
      expect(screen.queryByText("Bank")).not.toBeInTheDocument(),
    );
    expect(screen.getByTestId("chip-tag-kerja")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByTestId("chip-semua")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("chip favorit dan semua mengganti filter lalu memuat ulang", async () => {
    mocks.listEntries.mockResolvedValue([ENTRI[0]]);
    render(<VaultScreen />);
    await screen.findByText("Bank");

    fireEvent.click(screen.getByTestId("chip-favorit"));
    await waitFor(() =>
      expect(usePrefs.getState().entryFilter).toBe("favorite"),
    );
    await waitFor(() =>
      expect(mocks.listEntries).toHaveBeenCalledWith("favorite", "titleAsc"),
    );

    fireEvent.click(screen.getByTestId("chip-semua"));
    await waitFor(() => expect(usePrefs.getState().entryFilter).toBe("all"));
    expect(screen.getByTestId("chip-semua")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("menampilkan teks kosong khusus tag saat daftar tersaring kosong padahal metadata berisi entri", async () => {
    const entri = buatEntri({ id: "a1", title: "Bank", tags: ["Kerja"] });
    usePrefs.setState({ entryFilter: { tag: "kerja" } });
    mocks.listEntries.mockImplementation(async (filter) =>
      typeof filter === "object" ? [] : [entri],
    );
    render(<VaultScreen />);

    const kosong = await screen.findByTestId("daftar-kosong");
    await waitFor(() =>
      expect(kosong).toHaveTextContent("Belum ada entri dengan tag ini."),
    );
  });
});

describe("banner pengingat cadangan", () => {
  it("muncul saat entri tertua berumur lebih dari 7 hari tanpa cadangan, membuka dialog ekspor, dan bisa ditunda", async () => {
    const lama = buatEntri({
      id: "lama",
      title: "Lama",
      createdAt: Date.now() - 8 * DAY_MS,
    });
    mocks.listEntries.mockResolvedValue([lama]);
    render(<VaultScreen />);

    const banner = await screen.findByTestId("banner-cadangan");
    expect(banner).toHaveTextContent("Sudah saatnya mencadangkan brankas.");

    fireEvent.click(screen.getByTestId("tombol-banner-ekspor"));
    expect(
      await screen.findByTestId("dialog-ekspor-cadangan"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("tombol-batal-ekspor"));
    await waitFor(() =>
      expect(
        screen.queryByTestId("dialog-ekspor-cadangan"),
      ).not.toBeInTheDocument(),
    );

    fireEvent.click(screen.getByTestId("tombol-banner-nanti"));
    expect(usePrefs.getState().backupSnoozeUntil).toBeGreaterThan(
      Date.now() + 6 * DAY_MS,
    );
    await waitFor(() =>
      expect(screen.queryByTestId("banner-cadangan")).not.toBeInTheDocument(),
    );
  });

  it("tidak muncul saat belum ada entri", async () => {
    render(<VaultScreen />);
    await screen.findByTestId("daftar-kosong");
    expect(screen.queryByTestId("banner-cadangan")).not.toBeInTheDocument();
  });

  it("memakai ambang 30 hari setelah cadangan terakhir", async () => {
    const lama = buatEntri({
      id: "lama",
      title: "Lama",
      createdAt: Date.now() - 8 * DAY_MS,
    });
    mocks.listEntries.mockResolvedValue([lama]);
    usePrefs.setState({ lastBackupAt: Date.now() - 29 * DAY_MS });
    const { unmount } = render(<VaultScreen />);
    await screen.findByText("Lama");
    expect(screen.queryByTestId("banner-cadangan")).not.toBeInTheDocument();
    unmount();

    usePrefs.setState({
      lastBackupAt: Date.now() - 31 * DAY_MS,
      backupSnoozeUntil: null,
    });
    render(<VaultScreen />);
    expect(await screen.findByTestId("banner-cadangan")).toBeInTheDocument();
  });

  it("tetap memakai metadata semua entri saat filter favorit mengosongkan daftar", async () => {
    const lama = buatEntri({
      id: "lama",
      title: "Lama",
      favorite: false,
      createdAt: Date.now() - 8 * DAY_MS,
    });
    usePrefs.setState({ entryFilter: "favorite" });
    mocks.listEntries.mockImplementation(async (filter) =>
      filter === "favorite" ? [] : [lama],
    );
    render(<VaultScreen />);

    expect(await screen.findByTestId("banner-cadangan")).toBeInTheDocument();
    expect(await screen.findByTestId("daftar-kosong")).toHaveTextContent(
      "Belum ada entri favorit.",
    );
  });
});

describe("EntryCard berjenis", () => {
  it("menyusun nama pengguna dan URL situs dalam baris terpisah tanpa pemisah titik tengah", () => {
    const entry = buatEntri({
      id: "u1",
      title: "GitHub",
      username: "budi@example.id",
      url: "https://github.com/login",
    });
    render(
      <ul>
        <EntryCard entry={entry} index={0} onOpen={vi.fn()} />
      </ul>,
    );

    const username = screen.getByText("budi@example.id");
    const url = screen.getByText("github.com", { selector: "span.truncate" });
    const usernameRow = username.closest("span");
    const urlRow = url.closest("span");
    expect(usernameRow).toHaveClass("truncate");
    expect(urlRow).toHaveClass("truncate");
    const stack = usernameRow?.parentElement;
    expect(stack).toHaveClass("flex-col", "gap-0.5");
    expect(urlRow?.parentElement?.parentElement).toBe(stack);
    expect(stack).not.toHaveTextContent("·");
  });

  it("kartu menampilkan lencana Kartu dan tag tanpa nama pengguna maupun tombol salin nama pengguna", () => {
    const entry = buatEntri({
      id: "c1",
      kind: "card",
      title: "Visa",
      username: "budi",
      tags: ["Bank", "Belanja"],
      historyCount: 0,
    });
    render(
      <ul>
        <EntryCard entry={entry} index={0} onOpen={vi.fn()} />
      </ul>,
    );

    expect(screen.getByTestId("lencana-jenis")).toHaveTextContent("Kartu");
    expect(screen.getByText("Bank")).toBeInTheDocument();
    expect(screen.getByText("Belanja")).toBeInTheDocument();
    expect(screen.queryByText("budi")).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("tombol-salin-username"),
    ).not.toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  it("catatan menampilkan lencana Catatan dan tag tanpa nama pengguna maupun tombol salin", () => {
    const entry = buatEntri({
      id: "n1",
      kind: "note",
      title: "Ide",
      username: "budi",
      tags: ["Pribadi"],
      hasNotes: true,
    });
    render(
      <ul>
        <EntryCard entry={entry} index={0} onOpen={vi.fn()} />
      </ul>,
    );

    expect(screen.getByTestId("lencana-jenis")).toHaveTextContent("Catatan");
    expect(screen.getByText("Pribadi")).toBeInTheDocument();
    expect(screen.queryByText("budi")).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("tombol-salin-username"),
    ).not.toBeInTheDocument();
  });

  it("login tetap menampilkan lencana Login, nama pengguna, dan tombol salin nama pengguna", () => {
    render(
      <ul>
        <EntryCard
          entry={buatEntri({
            id: "l1",
            kind: "login",
            title: "Bank",
            username: "budi",
          })}
          index={0}
          onOpen={vi.fn()}
        />
      </ul>,
    );

    expect(screen.getByTestId("lencana-jenis")).toHaveTextContent("Login");
    expect(screen.getByText("budi")).toBeInTheDocument();
    expect(screen.getByTestId("tombol-salin-username")).toBeInTheDocument();
  });

  it("menaruh penanda catatan dan 2FA di baris tag dan menyembunyikan indeks di layar sempit", () => {
    const entry = buatEntri({
      id: "p1",
      title: "GitHub",
      hasNotes: true,
      hasTotp: true,
      tags: ["Kerja"],
    });
    render(
      <ul>
        <EntryCard entry={entry} index={0} onOpen={vi.fn()} />
      </ul>,
    );

    const titleRow = screen.getByText("GitHub").parentElement;
    expect(titleRow).not.toBeNull();
    expect(within(titleRow!).queryByLabelText("Ada catatan")).not.toBeInTheDocument();
    expect(within(titleRow!).queryByLabelText("Ada kode 2FA")).not.toBeInTheDocument();

    const metaRow = screen.getByText("Kerja").parentElement;
    expect(metaRow).not.toBeNull();
    expect(within(metaRow!).getByLabelText("Ada catatan")).toBeInTheDocument();
    expect(within(metaRow!).getByLabelText("Ada kode 2FA")).toBeInTheDocument();
    expect(screen.getByText("01")).toHaveClass("hidden", "min-[380px]:flex");
  });
});

describe("ExportBackupDialog preferensi cadangan", () => {
  it("mengirim bahasa aktif, menandai cadangan diekspor saat berkas tersimpan, lalu menampilkan toast", async () => {
    usePrefs.setState({ language: "en" });
    mocks.exportBackup.mockResolvedValue("kuroveil-cadangan-uji.json");
    const onClose = vi.fn();
    render(<ExportBackupDialog onClose={onClose} />);

    fireEvent.change(screen.getByTestId("input-sandi-ekspor"), {
      target: { value: "sandi-induk-panjang" },
    });
    fireEvent.click(screen.getByTestId("tombol-ekspor-cadangan"));

    await waitFor(() =>
      expect(mocks.exportBackup).toHaveBeenCalledWith(
        "sandi-induk-panjang",
        expect.stringMatching(
          /^kuroveil-cadangan-\d{8}-\d{6}\.json$/,
        ),
        "en",
      ),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(usePrefs.getState().lastBackupAt).toEqual(expect.any(Number));
    expect(usePrefs.getState().backupSnoozeUntil).toBeNull();
    expect(useVault.getState().toast?.message).toBe(
      "Backup saved: kuroveil-cadangan-uji.json",
    );
  });

  it("tidak menandai cadangan saat ekspor dibatalkan (saved null)", async () => {
    mocks.exportBackup.mockResolvedValue(null);
    const onClose = vi.fn();
    render(<ExportBackupDialog onClose={onClose} />);

    fireEvent.change(screen.getByTestId("input-sandi-ekspor"), {
      target: { value: "sandi-induk-panjang" },
    });
    fireEvent.click(screen.getByTestId("tombol-ekspor-cadangan"));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(usePrefs.getState().lastBackupAt).toBeNull();
    expect(usePrefs.getState().backupSnoozeUntil).toBeNull();
    expect(useVault.getState().toast).toBeNull();
  });

  it("tidak menandai cadangan saat ekspor gagal", async () => {
    mocks.exportBackup.mockRejectedValue(
      new ApiError("BACKUP_WRITE_FAILED", "Gagal menyimpan cadangan."),
    );
    render(<ExportBackupDialog onClose={vi.fn()} />);

    fireEvent.change(screen.getByTestId("input-sandi-ekspor"), {
      target: { value: "sandi-induk-panjang" },
    });
    fireEvent.click(screen.getByTestId("tombol-ekspor-cadangan"));

    expect(
      await screen.findByTestId("galat-ekspor-cadangan"),
    ).toHaveTextContent("Gagal menyimpan cadangan.");
    expect(usePrefs.getState().lastBackupAt).toBeNull();
    expect(usePrefs.getState().backupSnoozeUntil).toBeNull();
  });

  it("tetap mencatat cadangan dan menampilkan toast walau dialog dilepas sebelum ekspor selesai", async () => {
    let resolveExport!: (value: string | null) => void;
    mocks.exportBackup.mockImplementation(
      () =>
        new Promise<string | null>((resolve) => {
          resolveExport = resolve;
        }),
    );
    const onClose = vi.fn();
    const { unmount } = render(<ExportBackupDialog onClose={onClose} />);

    fireEvent.change(screen.getByTestId("input-sandi-ekspor"), {
      target: { value: "sandi-induk-panjang" },
    });
    fireEvent.click(screen.getByTestId("tombol-ekspor-cadangan"));
    await waitFor(() => expect(mocks.exportBackup).toHaveBeenCalledTimes(1));

    unmount();

    await act(async () => {
      resolveExport("kuroveil-cadangan-uji.json");
      await Promise.resolve();
    });

    expect(usePrefs.getState().lastBackupAt).toEqual(expect.any(Number));
    expect(useVault.getState().toast?.message).toBe(
      "Cadangan disimpan: kuroveil-cadangan-uji.json",
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it("menyembunyikan sakelar sidik jari saat kapabilitas biometric mati", async () => {
    useVault.setState({
      capabilities: {
        biometric: false,
        autofill: false,
        nativeLanguage: false,
        sync: false,
      },
    });
    render(<VaultScreen />);
    await screen.findByTestId("daftar-kosong");

    expect(screen.queryByTestId("sakelar-sidik-jari")).not.toBeInTheDocument();
    expect(screen.queryByTestId("info-sidik-jari")).not.toBeInTheDocument();
  });
});
