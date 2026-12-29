import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../lib/api";
import type { EntryMeta } from "../lib/types";
import { installApiMock, type ApiMock } from "../test/api.mock";
import { useVault } from "./useVault";

function resetStore() {
  useVault.setState({
    phase: "loading",
    biometricUnlock: false,
    error: null,
    entries: [],
    query: "",
    entriesLoading: false,
    toast: null,
  });
}

const CONTOH_ENTRI: EntryMeta[] = [
  { id: "e1", title: "Bank", username: "budi", hasNotes: false },
  { id: "e2", title: "Surel", username: "budi@contoh.id", hasNotes: true },
];

let mocks: ApiMock;

beforeEach(() => {
  resetStore();
});

afterEach(() => {
  vi.restoreAllMocks();
  resetStore();
});

describe("useVault", () => {
  describe("bootstrap", () => {
    it("mengatur phase firstRun bila belum ada brankas", async () => {
      mocks = installApiMock({
        status: async () => ({
          hasVault: false,
          unlocked: false,
          biometricUnlock: true,
        }),
      });

      await useVault.getState().bootstrap();

      expect(mocks.status).toHaveBeenCalledTimes(1);
      expect(useVault.getState().phase).toBe("firstRun");
      expect(useVault.getState().biometricUnlock).toBe(true);
      expect(useVault.getState().error).toBeNull();
    });

    it("mengatur phase locked bila brankas ada dan terkunci", async () => {
      installApiMock({
        status: async () => ({
          hasVault: true,
          unlocked: false,
          biometricUnlock: false,
        }),
      });

      await useVault.getState().bootstrap();

      expect(useVault.getState().phase).toBe("locked");
      expect(useVault.getState().biometricUnlock).toBe(false);
    });

    it("mengatur phase unlocked bila brankas sudah terbuka", async () => {
      installApiMock({
        status: async () => ({
          hasVault: true,
          unlocked: true,
          biometricUnlock: true,
        }),
      });

      await useVault.getState().bootstrap();

      expect(useVault.getState().phase).toBe("unlocked");
      expect(useVault.getState().biometricUnlock).toBe(true);
    });

    it("terkunci dan menyimpan pesan galat bila status gagal", async () => {
      installApiMock({
        status: async () => {
          throw new ApiError("STORAGE_FAILED", "Berkas brankas tidak bisa dibaca.");
        },
      });

      await useVault.getState().bootstrap();

      expect(useVault.getState().phase).toBe("locked");
      expect(useVault.getState().error).toBe("Berkas brankas tidak bisa dibaca.");
    });

    it("menormalkan Error biasa lewat normalizeError", async () => {
      installApiMock({
        status: async () => {
          throw new Error("jaringan putus");
        },
      });

      await useVault.getState().bootstrap();

      expect(useVault.getState().phase).toBe("locked");
      expect(useVault.getState().error).toBe("jaringan putus");
    });
  });

  describe("createVault", () => {
    it("membuka brankas dan menyimpan status biometrik saat sukses", async () => {
      mocks = installApiMock({
        createVault: async () => ({
          hasVault: true,
          unlocked: true,
          biometricUnlock: true,
        }),
      });
      useVault.setState({ phase: "firstRun" });

      const ok = await useVault.getState().createVault("kata sandi panjang");

      expect(ok).toBe(true);
      expect(mocks.createVault).toHaveBeenCalledWith("kata sandi panjang");
      expect(useVault.getState()).toMatchObject({
        phase: "unlocked",
        biometricUnlock: true,
        error: null,
      });
    });

    it("tetap firstRun dan menyimpan pesan galat saat gagal", async () => {
      installApiMock({
        createVault: async () => {
          throw new ApiError(
            "INVALID_MASTER_PASSWORD",
            "Kata sandi induk harus 12–1024 karakter dan tidak boleh hanya spasi.",
          );
        },
      });
      useVault.setState({ phase: "firstRun" });

      const ok = await useVault.getState().createVault("pendek");

      expect(ok).toBe(false);
      expect(useVault.getState().phase).toBe("firstRun");
      expect(useVault.getState().error).toBe(
        "Kata sandi induk harus 12–1024 karakter dan tidak boleh hanya spasi.",
      );
    });
  });

  describe("unlock", () => {
    it("membuka brankas saat sukses", async () => {
      mocks = installApiMock({
        unlock: async () => ({ restoredFromBackup: false }),
      });
      useVault.setState({ phase: "locked", error: "galat lama" });

      const ok = await useVault.getState().unlock("kata sandi panjang");

      expect(ok).toBe(true);
      expect(mocks.unlock).toHaveBeenCalledWith("kata sandi panjang");
      expect(useVault.getState().phase).toBe("unlocked");
      expect(useVault.getState().error).toBeNull();
    });

    it("menampilkan toast bila brankas dipulihkan dari cadangan", async () => {
      installApiMock({
        unlock: async () => ({ restoredFromBackup: true }),
      });
      useVault.setState({ phase: "locked" });

      const ok = await useVault.getState().unlock("kata sandi panjang");

      expect(ok).toBe(true);
      expect(useVault.getState()).toMatchObject({
        phase: "unlocked",
        toast: { message: "Brankas dipulihkan dari cadangan." },
      });
    });

    it("tidak menampilkan toast bila brankas tidak dipulihkan dari cadangan", async () => {
      installApiMock({
        unlock: async () => ({ restoredFromBackup: false }),
      });
      useVault.setState({ phase: "locked" });

      await useVault.getState().unlock("kata sandi panjang");

      expect(useVault.getState().toast).toBeNull();
    });

    it("tetap terkunci dan menyimpan pesan galat saat gagal", async () => {
      installApiMock({
        unlock: async () => {
          throw new ApiError(
            "INVALID_CREDENTIALS",
            "Kata sandi induk salah atau berkas rusak.",
          );
        },
      });
      useVault.setState({ phase: "locked" });

      const ok = await useVault.getState().unlock("kata sandi salah");

      expect(ok).toBe(false);
      expect(useVault.getState().phase).toBe("locked");
      expect(useVault.getState().error).toBe(
        "Kata sandi induk salah atau berkas rusak.",
      );
    });
  });

  describe("unlockBiometric", () => {
    it("membuka brankas dan menandai biometrik aktif saat sukses", async () => {
      mocks = installApiMock({
        unlockBiometric: async () => ({ restoredFromBackup: false }),
      });
      useVault.setState({ phase: "locked", biometricUnlock: false });

      const ok = await useVault.getState().unlockBiometric();

      expect(ok).toBe(true);
      expect(mocks.unlockBiometric).toHaveBeenCalledTimes(1);
      expect(useVault.getState()).toMatchObject({
        phase: "unlocked",
        biometricUnlock: true,
        error: null,
      });
    });

    it("menampilkan toast bila brankas dipulihkan dari cadangan", async () => {
      installApiMock({
        unlockBiometric: async () => ({ restoredFromBackup: true }),
      });
      useVault.setState({ phase: "locked" });

      const ok = await useVault.getState().unlockBiometric();

      expect(ok).toBe(true);
      expect(useVault.getState()).toMatchObject({
        phase: "unlocked",
        biometricUnlock: true,
        toast: { message: "Brankas dipulihkan dari cadangan." },
      });
    });

    it("tetap terkunci dan menyimpan pesan galat saat gagal", async () => {
      installApiMock({
        unlockBiometric: async () => {
          throw new ApiError(
            "BIOMETRIC_FAILED",
            "Verifikasi sidik jari gagal atau dibatalkan.",
          );
        },
      });
      useVault.setState({ phase: "locked", biometricUnlock: true });

      const ok = await useVault.getState().unlockBiometric();

      expect(ok).toBe(false);
      expect(useVault.getState()).toMatchObject({
        phase: "locked",
        biometricUnlock: true,
        error: "Verifikasi sidik jari gagal atau dibatalkan.",
      });
    });
  });

  describe("lock", () => {
    it("mengunci brankas lewat api lock", async () => {
      mocks = installApiMock();
      useVault.setState({ phase: "unlocked", error: null });

      await useVault.getState().lock();

      expect(mocks.lock).toHaveBeenCalledTimes(1);
      expect(useVault.getState().phase).toBe("locked");
    });

    it("tetap mengunci walau api lock menolak", async () => {
      installApiMock({
        lock: async () => {
          throw new ApiError("STORAGE_FAILED", "Gagal mengunci brankas.");
        },
      });
      useVault.setState({ phase: "unlocked", error: null });

      await expect(useVault.getState().lock()).resolves.toBeUndefined();

      expect(useVault.getState().phase).toBe("locked");
    });
  });

  describe("checkSession", () => {
    it("mengunci brankas dan menyimpan flag saat sesi tidak lagi terbuka", async () => {
      mocks = installApiMock({
        checkSession: async () => ({
          hasVault: true,
          unlocked: false,
          biometricUnlock: true,
        }),
      });
      useVault.setState({
        phase: "unlocked",
        biometricUnlock: false,
        error: "galat lama",
      });

      await useVault.getState().checkSession();

      expect(mocks.checkSession).toHaveBeenCalledTimes(1);
      expect(useVault.getState()).toMatchObject({
        phase: "locked",
        biometricUnlock: true,
        error: null,
      });
    });

    it("memperbarui flag biometrik saat sesi masih terbuka", async () => {
      installApiMock({
        checkSession: async () => ({
          hasVault: true,
          unlocked: true,
          biometricUnlock: true,
        }),
      });
      useVault.setState({ phase: "unlocked", biometricUnlock: false });

      await useVault.getState().checkSession();

      expect(useVault.getState()).toMatchObject({
        phase: "unlocked",
        biometricUnlock: true,
        error: null,
      });
    });

    it("menangkap galat API tanpa mengubah phase", async () => {
      installApiMock({
        checkSession: async () => {
          throw new ApiError("INTERNAL", "Terjadi kesalahan internal.");
        },
      });
      useVault.setState({ phase: "unlocked", error: null });

      await useVault.getState().checkSession();

      expect(useVault.getState().phase).toBe("unlocked");
      expect(useVault.getState().error).toBe("Terjadi kesalahan internal.");
    });
  });

  describe("touch", () => {
    it("mengunci brankas saat sesi sentuh tidak lagi terbuka", async () => {
      mocks = installApiMock({
        touchSession: async () => ({
          hasVault: true,
          unlocked: false,
          biometricUnlock: false,
        }),
      });
      useVault.setState({
        phase: "unlocked",
        biometricUnlock: true,
        error: "galat lama",
      });

      await useVault.getState().touch();

      expect(mocks.touchSession).toHaveBeenCalledTimes(1);
      expect(useVault.getState()).toMatchObject({
        phase: "locked",
        biometricUnlock: false,
        error: null,
      });
    });

    it("memperbarui flag biometrik saat sesi masih terbuka", async () => {
      installApiMock({
        touchSession: async () => ({
          hasVault: true,
          unlocked: true,
          biometricUnlock: true,
        }),
      });
      useVault.setState({ phase: "unlocked", biometricUnlock: false });

      await useVault.getState().touch();

      expect(useVault.getState()).toMatchObject({
        phase: "unlocked",
        biometricUnlock: true,
      });
    });
  });

  describe("handleLocked dan clearError", () => {
    it("handleLocked mengunci, menghapus galat dan toast, serta menyimpan flag bila diberi", () => {
      useVault.setState({
        phase: "unlocked",
        biometricUnlock: true,
        error: "galat",
        toast: { id: 1, message: "pesan" },
        entriesLoading: true,
      });

      useVault.getState().handleLocked();

      expect(useVault.getState()).toMatchObject({
        phase: "locked",
        biometricUnlock: true,
        error: null,
        toast: null,
        entriesLoading: false,
      });

      useVault.setState({
        phase: "unlocked",
        biometricUnlock: true,
        error: "galat",
      });

      useVault.getState().handleLocked(false);

      expect(useVault.getState()).toMatchObject({
        phase: "locked",
        biometricUnlock: false,
        error: null,
      });
    });

    it("clearError menghapus pesan galat", () => {
      useVault.setState({ error: "galat" });

      useVault.getState().clearError();

      expect(useVault.getState().error).toBeNull();
    });
  });

  describe("reloadEntries", () => {
    beforeEach(() => {
      mocks = installApiMock();
    });

    it("memuat daftar lewat listEntries saat query kosong", async () => {
      mocks.listEntries.mockResolvedValue(CONTOH_ENTRI);

      await useVault.getState().reloadEntries();

      expect(mocks.listEntries).toHaveBeenCalledTimes(1);
      expect(mocks.searchEntries).not.toHaveBeenCalled();
      expect(useVault.getState().entries).toEqual(CONTOH_ENTRI);
      expect(useVault.getState().entriesLoading).toBe(false);
    });

    it("menandai entriesLoading selama permintaan berjalan", async () => {
      let selesai!: (entries: EntryMeta[]) => void;
      mocks.listEntries.mockImplementation(
        () =>
          new Promise<EntryMeta[]>((resolve) => {
            selesai = resolve;
          }),
      );

      const janji = useVault.getState().reloadEntries();
      expect(useVault.getState().entriesLoading).toBe(true);

      selesai(CONTOH_ENTRI);
      await janji;

      expect(useVault.getState().entriesLoading).toBe(false);
      expect(useVault.getState().entries).toEqual(CONTOH_ENTRI);
    });

    it("memakai searchEntries dengan query saat query terisi", async () => {
      useVault.setState({ query: " bank " });
      mocks.searchEntries.mockResolvedValue([CONTOH_ENTRI[0]]);

      await useVault.getState().reloadEntries();

      expect(mocks.searchEntries).toHaveBeenCalledWith(" bank ");
      expect(mocks.listEntries).not.toHaveBeenCalled();
      expect(useVault.getState().entries).toEqual([CONTOH_ENTRI[0]]);
    });

    it("mengunci dan mengosongkan toast bila galat LOCKED", async () => {
      useVault.setState({
        phase: "unlocked",
        error: "galat lama",
        toast: { id: 1, message: "pesan lama" },
      });
      mocks.listEntries.mockRejectedValue(
        new ApiError("LOCKED", "Brankas terkunci."),
      );

      await useVault.getState().reloadEntries();

      expect(useVault.getState()).toMatchObject({
        phase: "locked",
        error: null,
        toast: null,
        entriesLoading: false,
      });
    });

    it("menampilkan toast galat lain tanpa mengunci", async () => {
      useVault.setState({ phase: "unlocked" });
      mocks.listEntries.mockRejectedValue(
        new ApiError("STORAGE_FAILED", "Berkas brankas tidak bisa dibaca."),
      );

      await useVault.getState().reloadEntries();

      expect(useVault.getState()).toMatchObject({
        phase: "unlocked",
        entriesLoading: false,
        toast: { message: "Berkas brankas tidak bisa dibaca." },
      });
    });
  });

  describe("setQuery", () => {
    beforeEach(() => {
      mocks = installApiMock();
    });

    it("menyimpan query lalu memuat ulang dengan pencarian", async () => {
      mocks.searchEntries.mockResolvedValue([CONTOH_ENTRI[0]]);

      await useVault.getState().setQuery("bank");

      expect(useVault.getState().query).toBe("bank");
      expect(mocks.searchEntries).toHaveBeenCalledWith("bank");
      expect(useVault.getState().entries).toEqual([CONTOH_ENTRI[0]]);
    });

    it("kembali memakai listEntries saat query dikosongkan", async () => {
      useVault.setState({ query: "bank" });
      mocks.listEntries.mockResolvedValue(CONTOH_ENTRI);

      await useVault.getState().setQuery("");

      expect(useVault.getState().query).toBe("");
      expect(mocks.listEntries).toHaveBeenCalledTimes(1);
      expect(mocks.searchEntries).not.toHaveBeenCalled();
    });
  });

  describe("showToast dan clearToast", () => {
    beforeEach(() => {
      mocks = installApiMock();
    });

    it("memberi id berurutan pada tiap toast", () => {
      useVault.getState().showToast("Pesan satu");
      const idPertama = useVault.getState().toast?.id;
      useVault.getState().showToast("Pesan dua");
      const idKedua = useVault.getState().toast?.id;

      expect(useVault.getState().toast?.message).toBe("Pesan dua");
      expect(idPertama).toBeTypeOf("number");
      expect(idKedua).toBe((idPertama ?? 0) + 1);
    });

    it("clearToast hanya menghapus toast dengan id yang cocok", () => {
      useVault.getState().showToast("Pesan");
      const id = useVault.getState().toast!.id;

      useVault.getState().clearToast(id + 1);
      expect(useVault.getState().toast?.message).toBe("Pesan");

      useVault.getState().clearToast(id);
      expect(useVault.getState().toast).toBeNull();
    });
  });

  describe("setBiometricUnlock", () => {
    beforeEach(() => {
      mocks = installApiMock();
    });

    it("mengaktifkan biometrik dan menampilkan toast", async () => {
      useVault.setState({ phase: "unlocked", biometricUnlock: false });

      await useVault.getState().setBiometricUnlock(true);

      expect(mocks.enableBiometricUnlock).toHaveBeenCalledTimes(1);
      expect(mocks.disableBiometricUnlock).not.toHaveBeenCalled();
      expect(useVault.getState()).toMatchObject({
        biometricUnlock: true,
        toast: { message: "Buka dengan sidik jari diaktifkan." },
      });
    });

    it("menonaktifkan biometrik dan menampilkan toast", async () => {
      useVault.setState({ phase: "unlocked", biometricUnlock: true });

      await useVault.getState().setBiometricUnlock(false);

      expect(mocks.disableBiometricUnlock).toHaveBeenCalledTimes(1);
      expect(mocks.enableBiometricUnlock).not.toHaveBeenCalled();
      expect(useVault.getState()).toMatchObject({
        biometricUnlock: false,
        toast: { message: "Buka dengan sidik jari dimatikan." },
      });
    });

    it("mengunci bila galat LOCKED", async () => {
      useVault.setState({ phase: "unlocked", biometricUnlock: false });
      mocks.enableBiometricUnlock.mockRejectedValue(
        new ApiError("LOCKED", "Brankas terkunci."),
      );

      await useVault.getState().setBiometricUnlock(true);

      expect(useVault.getState()).toMatchObject({
        phase: "locked",
        biometricUnlock: false,
        error: null,
        toast: null,
      });
    });

    it("menampilkan toast galat lain tanpa mengubah biometricUnlock", async () => {
      useVault.setState({ phase: "unlocked", biometricUnlock: false });
      const pesan = "Verifikasi sidik jari gagal atau dibatalkan.";
      mocks.enableBiometricUnlock.mockRejectedValue(
        new ApiError("BIOMETRIC_FAILED", pesan),
      );

      await useVault.getState().setBiometricUnlock(true);

      expect(useVault.getState()).toMatchObject({
        phase: "unlocked",
        biometricUnlock: false,
        toast: { message: pesan },
      });
    });
  });
});
