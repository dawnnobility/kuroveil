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
import type { EntryMeta, HealthReport } from "../lib/types";
import { defaultPrefs, usePrefs } from "../store/usePrefs";
import { useVault } from "../store/useVault";
import { installApiMock, type ApiMock } from "../test/api.mock";
import { BrandHeader } from "./BrandHeader";
import { ChangePasswordDialog } from "./ChangePasswordDialog";
import { EntryDetail } from "./EntryDetail";
import { EntryForm } from "./EntryForm";
import { ExportBackupDialog } from "./ExportBackupDialog";
import { HealthCheckDialog } from "./HealthCheckDialog";
import { LockScreen } from "./LockScreen";
import { RestoreBackupDialog } from "./RestoreBackupDialog";
import { SettingsPanel } from "./SettingsPanel";
import { VaultScreen } from "./VaultScreen";

const ENTRY: EntryMeta = {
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
  createdAt: Date.now(),
  updatedAt: null,
};

const TOTP_ENTRY: EntryMeta = { ...ENTRY, hasTotp: true };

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
    retryUntil: null,
    entries: [],
    allEntries: [],
    query: "",
    entriesLoading: false,
    toast: null,
  });
}

const visibilityDescriptor = Object.getOwnPropertyDescriptor(
  document,
  "visibilityState",
);

function restoreDocumentVisibility() {
  if (visibilityDescriptor) {
    Object.defineProperty(document, "visibilityState", visibilityDescriptor);
  } else {
    delete (
      document as unknown as { visibilityState?: DocumentVisibilityState }
    ).visibilityState;
  }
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
  restoreDocumentVisibility();
});

describe("ganti kata sandi induk", () => {
  it("menolak ulangan yang tidak cocok lalu menyimpan dan menutup dialog", async () => {
    const onClose = vi.fn();
    render(<ChangePasswordDialog onClose={onClose} />);

    fireEvent.change(screen.getByTestId("input-sandi-sekarang"), {
      target: { value: "sandi-lama-panjang" },
    });
    fireEvent.change(screen.getByTestId("input-sandi-baru"), {
      target: { value: "sandi-baru-panjang" },
    });
    fireEvent.change(screen.getByTestId("input-sandi-ulang"), {
      target: { value: "beda-panjang" },
    });
    fireEvent.click(screen.getByTestId("tombol-simpan-sandi-baru"));

    expect(
      await screen.findByTestId("galat-ganti-sandi"),
    ).toHaveTextContent("Ulangan kata sandi baru tidak cocok.");
    expect(mocks.changeMasterPassword).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId("input-sandi-ulang"), {
      target: { value: "sandi-baru-panjang" },
    });
    fireEvent.click(screen.getByTestId("tombol-simpan-sandi-baru"));

    await waitFor(() =>
      expect(mocks.changeMasterPassword).toHaveBeenCalledWith(
        "sandi-lama-panjang",
        "sandi-baru-panjang",
      ),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(useVault.getState().toast?.message).toBe(
      "Kata sandi induk diperbarui.",
    );
  });

  it("menandai field ulangi, menghubungkan galat, dan memfokuskan ulangi saat tidak cocok", async () => {
    render(<ChangePasswordDialog onClose={vi.fn()} />);

    fireEvent.change(screen.getByTestId("input-sandi-sekarang"), {
      target: { value: "sandi-lama-panjang" },
    });
    fireEvent.change(screen.getByTestId("input-sandi-baru"), {
      target: { value: "sandi-baru-panjang" },
    });
    const ulang = screen.getByTestId("input-sandi-ulang");
    fireEvent.change(ulang, { target: { value: "beda-panjang" } });
    fireEvent.click(screen.getByTestId("tombol-simpan-sandi-baru"));

    const galat = await screen.findByTestId("galat-ganti-sandi");
    expect(ulang).toHaveAttribute("aria-invalid", "true");
    expect(ulang).toHaveAttribute("aria-describedby", galat.id);
    expect(ulang).toHaveFocus();
    expect(screen.getByTestId("input-sandi-sekarang")).not.toHaveAttribute(
      "aria-invalid",
    );
    expect(screen.getByTestId("input-sandi-baru")).not.toHaveAttribute(
      "aria-invalid",
    );

    fireEvent.change(ulang, { target: { value: "sandi-baru-panjang" } });

    expect(screen.queryByTestId("galat-ganti-sandi")).not.toBeInTheDocument();
    expect(ulang).not.toHaveAttribute("aria-invalid");
    expect(ulang).not.toHaveAttribute("aria-describedby");
  });

  it("menandai dan memfokuskan sandi sekarang saat server menolak kredensial", async () => {
    const pesan = "Kata sandi induk salah atau berkas rusak.";
    mocks.changeMasterPassword.mockRejectedValue(
      new ApiError("INVALID_CREDENTIALS", pesan),
    );
    render(<ChangePasswordDialog onClose={vi.fn()} />);

    const sekarang = screen.getByTestId("input-sandi-sekarang");
    const baru = screen.getByTestId("input-sandi-baru");
    fireEvent.change(sekarang, { target: { value: "sandi-lama-salah" } });
    fireEvent.change(baru, { target: { value: "sandi-baru-panjang" } });
    fireEvent.change(screen.getByTestId("input-sandi-ulang"), {
      target: { value: "sandi-baru-panjang" },
    });
    fireEvent.click(screen.getByTestId("tombol-simpan-sandi-baru"));

    const galat = await screen.findByTestId("galat-ganti-sandi");
    expect(galat).toHaveTextContent(pesan);
    expect(sekarang).toHaveAttribute("aria-invalid", "true");
    expect(sekarang).toHaveAttribute("aria-describedby", galat.id);
    expect(sekarang).toHaveFocus();
    expect(baru).not.toHaveAttribute("aria-invalid");
    expect(screen.getByTestId("input-sandi-ulang")).not.toHaveAttribute(
      "aria-invalid",
    );

    fireEvent.change(sekarang, { target: { value: "sandi-lama-benar" } });

    expect(screen.queryByTestId("galat-ganti-sandi")).not.toBeInTheDocument();
    expect(sekarang).not.toHaveAttribute("aria-invalid");
  });

  it("menandai dan memfokuskan sandi baru saat server menolak kata sandi baru", async () => {
    const pesan =
      "Kata sandi induk harus 12–1024 karakter dan tidak boleh hanya spasi.";
    mocks.changeMasterPassword.mockRejectedValue(
      new ApiError("INVALID_MASTER_PASSWORD", pesan),
    );
    render(<ChangePasswordDialog onClose={vi.fn()} />);

    fireEvent.change(screen.getByTestId("input-sandi-sekarang"), {
      target: { value: "sandi-lama-panjang" },
    });
    const baru = screen.getByTestId("input-sandi-baru");
    fireEvent.change(baru, { target: { value: "sandi-baru-panjang" } });
    fireEvent.change(screen.getByTestId("input-sandi-ulang"), {
      target: { value: "sandi-baru-panjang" },
    });
    fireEvent.click(screen.getByTestId("tombol-simpan-sandi-baru"));

    const galat = await screen.findByTestId("galat-ganti-sandi");
    expect(galat).toHaveTextContent(pesan);
    expect(baru).toHaveAttribute("aria-invalid", "true");
    expect(baru.getAttribute("aria-describedby")).toContain(galat.id);
    expect(baru).toHaveFocus();
    expect(screen.getByTestId("input-sandi-sekarang")).not.toHaveAttribute(
      "aria-invalid",
    );

    fireEvent.change(baru, { target: { value: "sandi-baru-lebih-panjang" } });

    expect(screen.queryByTestId("galat-ganti-sandi")).not.toBeInTheDocument();
    expect(baru).not.toHaveAttribute("aria-invalid");
  });
});

describe("ekspor cadangan", () => {
  it("mengirim nama berkas, menampilkan toast, lalu menutup dialog", async () => {
    const onClose = vi.fn();
    mocks.exportBackup.mockResolvedValue(
      "kuroveil-cadangan-20261229-143005.json",
    );
    render(<ExportBackupDialog onClose={onClose} />);

    fireEvent.change(screen.getByTestId("input-sandi-ekspor"), {
      target: { value: "induk-panjang-sekali" },
    });
    fireEvent.click(screen.getByTestId("tombol-ekspor-cadangan"));

    await waitFor(() =>
      expect(mocks.exportBackup).toHaveBeenCalledWith(
        "induk-panjang-sekali",
        expect.stringMatching(
          /^kuroveil-cadangan-\d{8}-\d{6}\.json$/,
        ),
        "id",
      ),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(useVault.getState().toast?.message).toBe(
      "Cadangan disimpan: kuroveil-cadangan-20261229-143005.json",
    );
  });

  it("menampilkan hitung mundur jeda dan menonaktifkan tombol", async () => {
    mocks.exportBackup.mockRejectedValue(
      new ApiError(
        "TOO_MANY_ATTEMPTS",
        "Terlalu banyak percobaan. Coba lagi dalam 4 detik.",
        4,
      ),
    );
    render(<ExportBackupDialog onClose={vi.fn()} />);

    fireEvent.change(screen.getByTestId("input-sandi-ekspor"), {
      target: { value: "salah" },
    });
    fireEvent.click(screen.getByTestId("tombol-ekspor-cadangan"));

    expect(
      await screen.findByTestId("galat-ekspor-cadangan"),
    ).toHaveTextContent("Terlalu banyak percobaan. Coba lagi dalam 4 detik.");
    expect(screen.getByTestId("tombol-ekspor-cadangan")).toBeDisabled();
  });
});

describe("pulihkan cadangan", () => {
  it("memilih berkas, memulihkan brankas, dan memuat ulang daftar entri", async () => {
    const onClose = vi.fn();
    const onRestored = vi.fn();
    mocks.pickBackup.mockResolvedValue('{"versi":2}');
    mocks.restoreBackup.mockResolvedValue({
      mode: "replace",
      status: {
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      },
    });
    render(<RestoreBackupDialog onClose={onClose} onRestored={onRestored} />);

    fireEvent.click(screen.getByTestId("tombol-pilih-cadangan"));
    const input = await screen.findByTestId("input-sandi-pulihkan");
    fireEvent.change(input, { target: { value: "sandi-brankas-panjang" } });
    fireEvent.click(screen.getByTestId("tombol-pulihkan-cadangan-submit"));

    await waitFor(() =>
      expect(mocks.restoreBackup).toHaveBeenCalledWith(
        '{"versi":2}',
        "sandi-brankas-panjang",
        "replace",
      ),
    );
    await waitFor(() => expect(onRestored).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(useVault.getState().phase).toBe("unlocked");
    expect(useVault.getState().toast?.message).toBe(
      "Brankas dipulihkan dari cadangan.",
    );
    await waitFor(() => expect(mocks.listEntries).toHaveBeenCalled());
  });
});

describe("jeda setelah salah di layar kunci", () => {
  it("menampilkan hitung mundur dan menonaktifkan tombol buka", async () => {
    useVault.setState({ phase: "locked" });
    installApiMock({
      unlock: async () => {
        throw new ApiError(
          "TOO_MANY_ATTEMPTS",
          "Terlalu banyak percobaan. Coba lagi dalam 7 detik.",
          7,
        );
      },
    });
    render(<LockScreen />);

    fireEvent.change(screen.getByTestId("input-buka"), {
      target: { value: "sandi-salah-sekali" },
    });
    fireEvent.click(screen.getByTestId("tombol-buka"));

    expect(await screen.findByTestId("galat")).toHaveTextContent(
      "Terlalu banyak percobaan. Coba lagi dalam 7 detik.",
    );
    expect(screen.getByTestId("tombol-buka")).toBeDisabled();
    expect(useVault.getState().error).toBeNull();
    expect(useVault.getState().retryUntil).not.toBeNull();
  });
});

describe("kode 2FA di detail entri", () => {
  it("menandai entri berkode 2FA di daftar brankas", async () => {
    mocks.listEntries.mockResolvedValue([{ ...ENTRY, hasTotp: true }]);
    render(<VaultScreen />);
    expect(await screen.findByLabelText("Ada kode 2FA")).toBeInTheDocument();
  });

  it("menampilkan kode, hitung mundur, menyalin, dan menyembunyikan saat tab tersembunyi", async () => {
    mocks.entryTotp.mockResolvedValue({ code: "123456", secondsRemaining: 30 });
    render(<EntryDetail entry={TOTP_ENTRY} onClose={vi.fn()} />);

    const region = screen.getByRole("region", { name: "Kode 2FA" });
    expect(within(region).queryByTestId("nilai-totp")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("tombol-tampilkan-totp"));
    await waitFor(() =>
      expect(screen.getByTestId("nilai-totp")).toHaveTextContent("123456"),
    );
    expect(mocks.entryTotp).toHaveBeenCalledWith("e1");
    expect(screen.getByTestId("sisa-totp")).toHaveTextContent(/\d+ dtk/);

    fireEvent.click(screen.getByTestId("tombol-salin-totp"));
    await waitFor(() =>
      expect(mocks.copyGenerated).toHaveBeenCalledWith("123456"),
    );
    expect(screen.getByTestId("tombol-salin-totp")).toHaveAttribute(
      "data-copied",
      "true",
    );
    expect(useVault.getState().toast?.message).toBe(
      "Kode 2FA disalin. Papan klip dikosongkan dalam 20 detik.",
    );

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "hidden",
    });
    await act(async () => {
      fireEvent(document, new Event("visibilitychange"));
    });
    expect(screen.queryByTestId("nilai-totp")).not.toBeInTheDocument();
    expect(screen.getByTestId("tombol-tampilkan-totp")).toBeInTheDocument();
  });

  it("melewati lembar verifikasi sebelum kode tampil", async () => {
    mocks.entryTotp
      .mockRejectedValueOnce(
        new ApiError("VERIFICATION_REQUIRED", "Verifikasi diperlukan."),
      )
      .mockResolvedValueOnce({ code: "654321", secondsRemaining: 30 });
    const user = userEvent.setup();
    render(<EntryDetail entry={TOTP_ENTRY} onClose={vi.fn()} />);

    await user.click(screen.getByTestId("tombol-tampilkan-totp"));
    expect(await screen.findByTestId("lembar-verifikasi")).toBeInTheDocument();
    expect(screen.queryByTestId("nilai-totp")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("tombol-gunakan-sidik-jari"));
    await waitFor(() =>
      expect(mocks.verifyBiometric).toHaveBeenCalledWith("e1"),
    );
    await waitFor(() =>
      expect(screen.getByTestId("nilai-totp")).toHaveTextContent("654321"),
    );
    expect(mocks.entryTotp).toHaveBeenCalledTimes(2);
  });

  it("menyembunyikan kode kedaluwarsa dan menunggu kode baru", async () => {
    vi.useFakeTimers();
    let resolveSecond!: (value: {
      code: string;
      secondsRemaining: number;
    }) => void;
    const second = new Promise<{ code: string; secondsRemaining: number }>(
      (resolve) => {
        resolveSecond = resolve;
      },
    );
    mocks.entryTotp
      .mockResolvedValueOnce({ code: "123456", secondsRemaining: 2 })
      .mockReturnValueOnce(second);
    render(<EntryDetail entry={TOTP_ENTRY} onClose={vi.fn()} />);

    await act(async () => {
      fireEvent.click(screen.getByTestId("tombol-tampilkan-totp"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId("nilai-totp")).toHaveTextContent("123456");
    expect(screen.getByTestId("sisa-totp")).toHaveTextContent("2 dtk");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(mocks.entryTotp).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("nilai-totp")).not.toBeInTheDocument();
    expect(screen.queryByTestId("tombol-salin-totp")).not.toBeInTheDocument();
    expect(screen.getByTestId("tombol-tampilkan-totp")).toBeInTheDocument();

    await act(async () => {
      resolveSecond({ code: "654321", secondsRemaining: 30 });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId("nilai-totp")).toHaveTextContent("654321");
    expect(screen.getByTestId("tombol-salin-totp")).toBeInTheDocument();
  });

  it("mengabaikan kode lama yang tiba setelah permintaan baru", async () => {
    vi.useFakeTimers();
    let resolveStale!: (value: {
      code: string;
      secondsRemaining: number;
    }) => void;
    const stale = new Promise<{ code: string; secondsRemaining: number }>(
      (resolve) => {
        resolveStale = resolve;
      },
    );
    mocks.entryTotp
      .mockResolvedValueOnce({ code: "111111", secondsRemaining: 2 })
      .mockReturnValueOnce(stale)
      .mockResolvedValueOnce({ code: "333333", secondsRemaining: 30 });
    render(<EntryDetail entry={TOTP_ENTRY} onClose={vi.fn()} />);

    await act(async () => {
      fireEvent.click(screen.getByTestId("tombol-tampilkan-totp"));
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(mocks.entryTotp).toHaveBeenCalledTimes(2);

    await act(async () => {
      fireEvent.click(screen.getByTestId("tombol-tampilkan-totp"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mocks.entryTotp).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId("nilai-totp")).toHaveTextContent("333333");

    await act(async () => {
      resolveStale({ code: "222222", secondsRemaining: 1 });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId("nilai-totp")).toHaveTextContent("333333");
  });
});

describe("pengaturan kode 2FA di formulir entri", () => {
  it("menyimpan kode 2FA baru dengan algoritma dan digit pilihan", async () => {
    const user = userEvent.setup();
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    fireEvent.change(screen.getByTestId("input-judul"), {
      target: { value: "Bank" },
    });
    fireEvent.change(screen.getByTestId("input-password"), {
      target: { value: "rahasia" },
    });
    fireEvent.click(screen.getByTestId("input-totp-aktif"));
    fireEvent.change(screen.getByTestId("input-totp-rahasia"), {
      target: { value: "  JBSWY3DPEHPK3PXP  " },
    });
    fireEvent.change(screen.getByTestId("input-totp-algoritma"), {
      target: { value: "SHA256" },
    });
    fireEvent.change(screen.getByTestId("input-totp-digit"), {
      target: { value: "8" },
    });
    await user.click(screen.getByTestId("tombol-simpan"));

    await waitFor(() =>
      expect(mocks.saveEntry).toHaveBeenCalledWith({
        id: null,
        kind: "login",
        tags: [],
        card: null,
        title: "Bank",
        username: "",
        password: "rahasia",
        notes: "",
        url: "",
        favorite: false,
        totp: {
          action: "set",
          value: {
            secret: "JBSWY3DPEHPK3PXP",
            algorithm: "SHA256",
            digits: 8,
            period: 30,
          },
        },
      }),
    );
  });

  it("menolak rahasia 2FA kosong dan menghapus kode pada entri lama", async () => {
    const user = userEvent.setup();
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    fireEvent.change(screen.getByTestId("input-judul"), {
      target: { value: "Bank" },
    });
    fireEvent.change(screen.getByTestId("input-password"), {
      target: { value: "rahasia" },
    });
    fireEvent.click(screen.getByTestId("input-totp-aktif"));
    fireEvent.click(screen.getByTestId("tombol-simpan"));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Rahasia 2FA wajib diisi.",
    );
    expect(mocks.saveEntry).not.toHaveBeenCalled();
    expect(screen.getByTestId("input-totp-rahasia")).toHaveFocus();

    cleanup();
    mocks.reveal.mockResolvedValue("rahasia");
    render(<EntryForm entry={TOTP_ENTRY} onClose={vi.fn()} onSaved={vi.fn()} />);
    await waitFor(() =>
      expect(screen.queryByRole("status")).not.toBeInTheDocument(),
    );
    fireEvent.click(screen.getByTestId("pilih-totp-remove"));
    await user.click(screen.getByTestId("tombol-simpan"));

    await waitFor(() =>
      expect(mocks.saveEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "e1",
          title: "Bank",
          username: "budi",
          password: "rahasia",
          totp: { action: "remove" },
        }),
      ),
    );
  });
});

describe("buku periksa brankas", () => {
  it("membuka laporan dari bilah merek dan membuka entri bermasalah", async () => {
    const onOpenEntry = vi.fn();
    mocks.healthReport.mockResolvedValue({
      total: 3,
      weak: [{ id: "e1", title: "Bank" }],
      reused: [],
      stale: [{ id: "e2", title: "Surel" }],
      no2fa: [],
    });
    render(
      <BrandHeader status="Terbuka" tone="open" onOpenEntry={onOpenEntry} />,
    );

    await userEvent.click(screen.getByTestId("tombol-buku-periksa"));
    expect(await screen.findByTestId("dialog-buku-periksa")).toBeInTheDocument();
    expect(await screen.findByTestId("ringkasan-periksa")).toHaveTextContent(
      "3 entri diperiksa",
    );
    expect(screen.getByTestId("temuan-weak")).toHaveTextContent("Bank");
    expect(screen.getByTestId("temuan-stale")).toHaveTextContent("Surel");
    expect(screen.queryByTestId("temuan-reused")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("buka-entri-e1"));
    expect(onOpenEntry).toHaveBeenCalledWith("e1");
    expect(screen.queryByTestId("dialog-buku-periksa")).not.toBeInTheDocument();
  });

  it("menampilkan pesan rapi, kosong, dan menangani brankas terkunci", async () => {
    const onClose = vi.fn();
    const clean: HealthReport = {
      total: 2,
      weak: [],
      reused: [],
      stale: [],
      no2fa: [],
    };
    mocks.healthReport.mockResolvedValueOnce(clean);
    render(<HealthCheckDialog onClose={onClose} />);
    expect(await screen.findByTestId("periksa-aman")).toHaveTextContent(
      "Tidak ada temuan. Brankas rapi.",
    );

    cleanup();
    mocks.healthReport.mockResolvedValueOnce({
      total: 0,
      weak: [],
      reused: [],
      stale: [],
      no2fa: [],
    });
    render(<HealthCheckDialog onClose={vi.fn()} />);
    expect(await screen.findByTestId("periksa-kosong")).toHaveTextContent(
      "Belum ada entri untuk diperiksa.",
    );

    cleanup();
    const lockedClose = vi.fn();
    installApiMock({
      healthReport: async () => {
        throw new ApiError("LOCKED", "Brankas terkunci.");
      },
    });
    render(<HealthCheckDialog onClose={lockedClose} />);
    await waitFor(() => expect(lockedClose).toHaveBeenCalled());
    expect(useVault.getState().phase).toBe("locked");
  });
});

describe("kunci otomatis di pengaturan", () => {
  it("memuat pilihan lalu menyimpan jeda diam dan jeda latar", async () => {
    mocks.lockSettings.mockResolvedValue({
      idleLockMs: 120_000,
      backgroundGraceMs: 30_000,
    });
    mocks.saveSettings.mockImplementation(async (settings) => settings);
    render(<SettingsPanel onClose={vi.fn()} />);

    await waitFor(() =>
      expect(screen.getByTestId("pilih-kunci-diam-120000")).toBeChecked(),
    );
    expect(screen.getByTestId("pilih-kunci-latar-30000")).toBeChecked();

    fireEvent.click(screen.getByTestId("pilih-kunci-diam-300000"));
    await waitFor(() =>
      expect(mocks.saveSettings).toHaveBeenCalledWith({
        idleLockMs: 300_000,
        backgroundGraceMs: 30_000,
      }),
    );
    await waitFor(() =>
      expect(screen.getByTestId("pilih-kunci-diam-300000")).toBeChecked(),
    );

    fireEvent.click(screen.getByTestId("pilih-kunci-latar-60000"));
    await waitFor(() =>
      expect(mocks.saveSettings).toHaveBeenLastCalledWith({
        idleLockMs: 300_000,
        backgroundGraceMs: 60_000,
      }),
    );
    await waitFor(() =>
      expect(useVault.getState().toast?.message).toBe(
        "Kunci otomatis diperbarui.",
      ),
    );
  });
});

describe("favorit kapan saja", () => {
  it("mengubah favorit dari detail tanpa verifikasi lalu memuat ulang daftar", async () => {
    let favorite = false;
    mocks.listEntries.mockImplementation(async () => [
      { ...ENTRY, favorite },
    ]);
    mocks.setFavorite.mockImplementation(async (id, next) => {
      favorite = next;
      return { ...ENTRY, id, favorite: next };
    });
    const user = userEvent.setup();
    render(<VaultScreen />);
    await screen.findByText("Bank");

    const kartu = screen.getByTestId("kartu-entri");
    await user.click(within(kartu).getAllByRole("button")[0]);
    const tombol = await screen.findByTestId("tombol-favorit-detail");
    expect(tombol).toHaveTextContent("Jadikan favorit");
    expect(tombol).toHaveAttribute("aria-pressed", "false");

    await user.click(tombol);
    await waitFor(() =>
      expect(mocks.setFavorite).toHaveBeenCalledWith("e1", true),
    );
    await waitFor(() =>
      expect(screen.getByTestId("tombol-favorit-detail")).toHaveTextContent(
        "Hapus dari favorit",
      ),
    );
    expect(screen.getByTestId("tombol-favorit-detail")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(useVault.getState().toast?.message).toBe(
      "Ditandai sebagai favorit.",
    );
    expect(mocks.verifyBiometric).not.toHaveBeenCalled();
    expect(mocks.reveal).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(mocks.listEntries).toHaveBeenLastCalledWith("all", "titleAsc"),
    );

    await user.click(screen.getByTestId("tombol-favorit-detail"));
    await waitFor(() =>
      expect(mocks.setFavorite).toHaveBeenLastCalledWith("e1", false),
    );
    await waitFor(() =>
      expect(screen.getByTestId("tombol-favorit-detail")).toHaveTextContent(
        "Jadikan favorit",
      ),
    );
    expect(useVault.getState().toast?.message).toBe("Dihapus dari favorit.");
  });
});

describe("saring dan urutkan daftar", () => {
  it("tidak menampilkan indikator memuat saat mengganti saringan", async () => {
    let selesai!: (entries: EntryMeta[]) => void;
    mocks.listEntries.mockResolvedValueOnce([ENTRY]);
    render(<VaultScreen />);
    await screen.findByText("Bank");
    mocks.listEntries.mockImplementationOnce(
      () =>
        new Promise<EntryMeta[]>((resolve) => {
          selesai = resolve;
        }),
    );

    fireEvent.click(screen.getByTestId("chip-favorit"));
    await waitFor(() =>
      expect(mocks.listEntries).toHaveBeenCalledWith(
        "favorite",
        "titleAsc",
      ),
    );
    expect(useVault.getState().entriesLoading).toBe(false);
    expect(screen.queryByText("Memuat…")).not.toBeInTheDocument();
    expect(screen.getByText("Bank")).toBeInTheDocument();

    await act(async () => {
      selesai([]);
    });
    expect(
      await screen.findByText("Belum ada entri favorit."),
    ).toBeInTheDocument();
  });

  it("mengirim saringan dan urutan ke daftar entri", async () => {
    mocks.listEntries.mockResolvedValue([ENTRY]);
    render(<VaultScreen />);
    await screen.findByText("Bank");
    expect(mocks.listEntries).toHaveBeenLastCalledWith("all", "titleAsc");

    fireEvent.click(screen.getByTestId("chip-favorit"));
    await waitFor(() =>
      expect(mocks.listEntries).toHaveBeenCalledWith(
        "favorite",
        "titleAsc",
      ),
    );
    expect(usePrefs.getState().entryFilter).toBe("favorite");

    fireEvent.change(screen.getByTestId("pilih-urutan"), {
      target: { value: "updatedDesc" },
    });
    await waitFor(() =>
      expect(mocks.listEntries).toHaveBeenCalledWith(
        "favorite",
        "updatedDesc",
      ),
    );
    expect(usePrefs.getState().entrySort).toBe("updatedDesc");
  });

  it("menampilkan pesan kosong khusus saat saringan favorit aktif", async () => {
    mocks.listEntries.mockResolvedValue([]);
    render(<VaultScreen />);
    expect(
      await screen.findByText("Belum ada entri. Tambahkan akun pertama."),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("chip-favorit"));
    expect(
      await screen.findByText("Belum ada entri favorit."),
    ).toBeInTheDocument();
  });
});
