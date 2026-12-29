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
import { SEARCH_DEBOUNCE_MS } from "../lib/constants";
import type { EntryMeta } from "../lib/types";
import { useVault } from "../store/useVault";
import { installApiMock, type ApiMock } from "../test/api.mock";
import { EntryCard } from "./EntryCard";
import { VaultScreen } from "./VaultScreen";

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

const ENTRI: EntryMeta[] = [
  { id: "e1", title: "Bank", username: "budi", hasNotes: false },
  { id: "e2", title: "Surel", username: "budi@contoh.id", hasNotes: true },
];

let mocks: ApiMock;

beforeEach(() => {
  resetStore();
  mocks = installApiMock();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetStore();
});

describe("VaultScreen", () => {
  it("memuat daftar lewat listEntries saat mount dan menampilkan judul, nama pengguna, ikon catatan", async () => {
    mocks.listEntries.mockResolvedValue(ENTRI);
    render(<VaultScreen />);

    expect(screen.getByTestId("layar-brankas")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 1, name: "Brankas" }),
    ).toBeInTheDocument();
    expect(await screen.findByText("Bank")).toBeInTheDocument();

    expect(mocks.listEntries).toHaveBeenCalledTimes(1);
    expect(mocks.searchEntries).not.toHaveBeenCalled();
    expect(screen.getByTestId("daftar-entri")).toBeInTheDocument();
    expect(screen.getAllByTestId("kartu-entri")).toHaveLength(2);
    expect(screen.getByText("budi@contoh.id")).toBeInTheDocument();
    expect(screen.getByText("budi@contoh.id")).toHaveClass("font-mono");
    expect(screen.getAllByLabelText("Ada catatan")).toHaveLength(1);
  });

  it("menampilkan status memuat selama daftar diambil", async () => {
    let selesai!: (entries: EntryMeta[]) => void;
    mocks.listEntries.mockImplementation(
      () =>
        new Promise<EntryMeta[]>((resolve) => {
          selesai = resolve;
        }),
    );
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
    expect(mocks.copyPassword).not.toHaveBeenCalled();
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
      expect(mocks.listEntries).toHaveBeenCalledTimes(1);
      expect(screen.getByText("Bank")).toBeInTheDocument();
      expect(screen.getByText("Surel")).toBeInTheDocument();

      const input = screen.getByTestId("input-cari");
      expect(input).toHaveAttribute("type", "search");
      expect(
        screen.getByLabelText("Cari judul atau nama pengguna"),
      ).toBe(input);

      fireEvent.change(input, { target: { value: "bank" } });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS - 1);
      });
      expect(mocks.searchEntries).not.toHaveBeenCalled();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(mocks.searchEntries).toHaveBeenCalledWith("bank");
      expect(useVault.getState().query).toBe("bank");
      expect(screen.getByText("Bank")).toBeInTheDocument();
      expect(screen.queryByText("Surel")).not.toBeInTheDocument();

      fireEvent.change(input, { target: { value: "" } });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
      });
      expect(mocks.listEntries).toHaveBeenCalledTimes(2);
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
      expect(mocks.searchEntries).toHaveBeenCalledWith("tidakada");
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
      within(detail).queryByRole("button", { name: "Ubah" }),
    ).not.toBeInTheDocument();
    expect(
      within(detail).queryByRole("button", { name: "Hapus" }),
    ).not.toBeInTheDocument();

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
          { id: "e1", title: "Bank Baru", username: "budi.baru", hasNotes: true },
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
});
