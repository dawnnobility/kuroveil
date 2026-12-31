import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../lib/api";
import type { EntryInput, EntryMeta, StatusView } from "../lib/types";
import { installApiMock, makeSyncStatus, type ApiMock } from "../test/api.mock";
import { defaultPrefs, usePrefs } from "./usePrefs";
import { useVault } from "./useVault";

function resetStore() {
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
    biometricAvailable: true,
    error: null,
    entries: [],
    allEntries: [],
    query: "",
    entriesLoading: false,
    toast: null,
    idleLockMs: null,
    lastActivityAt: 0,
    syncStatus: makeSyncStatus(),
    syncRunning: false,
    syncErrorCode: null,
    syncPrompt: null,
  });
}

const CONTOH_ENTRI: EntryMeta[] = [
  {
    id: "e1",
    kind: "login",
    title: "Bank",
    username: "budi",
    hasNotes: false,
    url: "",
    favorite: false,
    hasTotp: false,
    tags: ["Keuangan"],
    historyCount: 0,
    createdAt: null,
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
    tags: ["Pribadi"],
    historyCount: 0,
    createdAt: null,
    updatedAt: null,
  },
];

let mocks: ApiMock;

beforeEach(() => {
  resetStore();
  usePrefs.setState(defaultPrefs());
});

afterEach(() => {
  vi.restoreAllMocks();
  resetStore();
  usePrefs.setState(defaultPrefs());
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

    it("menyimpan ketersediaan sidik jari dari api saat bootstrap", async () => {
      mocks = installApiMock({
        status: async () => ({
          hasVault: true,
          unlocked: false,
          biometricUnlock: true,
        }),
        biometricAvailable: async () => false,
      });

      await useVault.getState().bootstrap();

      expect(mocks.biometricAvailable).toHaveBeenCalledTimes(1);
      expect(useVault.getState()).toMatchObject({
        phase: "locked",
        biometricUnlock: true,
        biometricAvailable: false,
      });
    });

    it("menganggap sidik jari tidak tersedia saat perintah ketersediaan gagal", async () => {
      installApiMock({
        status: async () => ({
          hasVault: true,
          unlocked: false,
          biometricUnlock: true,
        }),
        biometricAvailable: async () => {
          throw new Error("plugin tidak tersedia");
        },
      });

      await useVault.getState().bootstrap();

      expect(useVault.getState()).toMatchObject({
        phase: "locked",
        biometricAvailable: false,
        error: null,
      });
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
    it("sukses membarui biometricUnlock dan menghapus galat sesi", async () => {
      installApiMock({
        checkSession: async () => ({
          hasVault: true,
          unlocked: true,
          biometricUnlock: false,
        }),
      });
      useVault.setState({
        phase: "unlocked",
        biometricUnlock: true,
        error: "Gagal memeriksa sesi.",
      });

      await useVault.getState().checkSession();

      expect(useVault.getState()).toMatchObject({
        phase: "unlocked",
        biometricUnlock: false,
        error: null,
      });
    });

    it("galat non-LOCKED yang sama berulang tidak menulis state lagi", async () => {
      installApiMock({
        checkSession: async () => {
          throw new ApiError("INTERNAL", "Gagal memeriksa sesi.");
        },
      });
      useVault.setState({ phase: "unlocked", error: null });

      await useVault.getState().checkSession();
      expect(useVault.getState().error).toBe("Gagal memeriksa sesi.");

      const listener = vi.fn();
      const unsubscribe = useVault.subscribe(listener);
      await useVault.getState().checkSession();

      expect(listener).not.toHaveBeenCalled();
      expect(useVault.getState().error).toBe("Gagal memeriksa sesi.");
      unsubscribe();
    });

    it("LOCKED memanggil handleLocked tanpa menyimpan galat", async () => {
      installApiMock({
        checkSession: async () => {
          throw new ApiError("LOCKED", "Brankas terkunci.");
        },
      });
      useVault.setState({
        phase: "unlocked",
        biometricUnlock: true,
        error: null,
        toast: { id: 1, message: "pesan" },
        entries: CONTOH_ENTRI,
        query: "bank",
        entriesLoading: true,
      });

      await useVault.getState().checkSession();

      expect(useVault.getState()).toMatchObject({
        phase: "locked",
        biometricUnlock: true,
        error: null,
        toast: null,
        entries: [],
        query: "",
        entriesLoading: false,
      });
    });

    it("mengabaikan hasil bila phase sudah locked", async () => {
      let resolveCheck!: (status: StatusView) => void;
      installApiMock({
        checkSession: () =>
          new Promise<StatusView>((resolve) => {
            resolveCheck = resolve;
          }),
      });
      useVault.setState({
        phase: "unlocked",
        biometricUnlock: false,
        error: null,
      });

      const janji = useVault.getState().checkSession();
      useVault.getState().handleLocked();
      const listener = vi.fn();
      const unsubscribe = useVault.subscribe(listener);
      resolveCheck({ hasVault: true, unlocked: true, biometricUnlock: true });
      await janji;

      expect(listener).not.toHaveBeenCalled();
      expect(useVault.getState()).toMatchObject({
        phase: "locked",
        biometricUnlock: false,
        error: null,
      });
      unsubscribe();
    });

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
    it("sukses membarui biometricUnlock dan menghapus galat sesi", async () => {
      installApiMock({
        touchSession: async () => ({
          hasVault: true,
          unlocked: true,
          biometricUnlock: false,
        }),
      });
      useVault.setState({
        phase: "unlocked",
        biometricUnlock: true,
        error: "Gagal memperbarui sesi.",
      });

      await useVault.getState().touch();

      expect(useVault.getState()).toMatchObject({
        phase: "unlocked",
        biometricUnlock: false,
        error: null,
      });
    });

    it("galat non-LOCKED disimpan tanpa menimpa galat yang sama", async () => {
      installApiMock({
        touchSession: async () => {
          throw new ApiError("INTERNAL", "Gagal memperbarui sesi.");
        },
      });
      useVault.setState({ phase: "unlocked", error: null });

      await useVault.getState().touch();
      expect(useVault.getState().error).toBe("Gagal memperbarui sesi.");

      const listener = vi.fn();
      const unsubscribe = useVault.subscribe(listener);
      await useVault.getState().touch();
      expect(listener).not.toHaveBeenCalled();
      unsubscribe();
    });

    it("LOCKED memanggil handleLocked tanpa error dan hasil saat locked diabaikan", async () => {
      installApiMock({
        touchSession: async () => {
          throw new ApiError("LOCKED", "Brankas terkunci.");
        },
      });
      useVault.setState({ phase: "unlocked", error: null, toast: null });
      await useVault.getState().touch();
      expect(useVault.getState()).toMatchObject({
        phase: "locked",
        error: null,
        toast: null,
      });

      useVault.setState({ phase: "locked", error: null });
      await useVault.getState().touch();
      expect(useVault.getState()).toMatchObject({
        phase: "locked",
        error: null,
      });
    });

    it("mengabaikan hasil saat phase sudah locked", async () => {
      let rejectTouch!: (err: unknown) => void;
      installApiMock({
        touchSession: () =>
          new Promise<StatusView>((_resolve, reject) => {
            rejectTouch = reject;
          }),
      });
      useVault.setState({ phase: "unlocked", error: null });

      const janji = useVault.getState().touch();
      useVault.setState({ phase: "locked", error: null });
      const listener = vi.fn();
      const unsubscribe = useVault.subscribe(listener);
      rejectTouch(new ApiError("INTERNAL", "Gagal memperbarui sesi."));
      await janji;

      expect(listener).not.toHaveBeenCalled();
      expect(useVault.getState().error).toBeNull();
      unsubscribe();
    });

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
    it("handleLocked mengunci, menghapus galat dan toast, mengosongkan daftar, serta menyimpan flag bila diberi", () => {
      useVault.setState({
        phase: "unlocked",
        biometricUnlock: true,
        error: "galat",
        toast: { id: 1, message: "pesan" },
        entries: CONTOH_ENTRI,
        allEntries: CONTOH_ENTRI,
        query: "bank",
        entriesLoading: true,
      });

      useVault.getState().handleLocked();

      expect(useVault.getState()).toMatchObject({
        phase: "locked",
        biometricUnlock: true,
        error: null,
        toast: null,
        entries: [],
        allEntries: [],
        query: "",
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

    it("handleRestored mengosongkan allEntries lalu memuat ulang saat brankas terbuka", async () => {
      mocks = installApiMock();
      mocks.listEntries.mockResolvedValue(CONTOH_ENTRI);
      useVault.setState({
        phase: "unlocked",
        entries: CONTOH_ENTRI,
        allEntries: CONTOH_ENTRI,
        query: "bank",
      });

      useVault.getState().handleRestored({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      });

      expect(useVault.getState().allEntries).toEqual([]);
      await vi.waitFor(() =>
        expect(useVault.getState().allEntries).toEqual(CONTOH_ENTRI),
      );
    });

    it("handleRestored saat terkunci mengosongkan allEntries tanpa memuat daftar", () => {
      mocks = installApiMock();
      useVault.setState({
        phase: "unlocked",
        entries: CONTOH_ENTRI,
        allEntries: CONTOH_ENTRI,
      });

      useVault.getState().handleRestored({
        hasVault: true,
        unlocked: false,
        biometricUnlock: false,
      });

      expect(useVault.getState()).toMatchObject({
        phase: "locked",
        entries: [],
        allEntries: [],
      });
      expect(mocks.listEntries).not.toHaveBeenCalled();
    });
  });

  describe("reloadEntries", () => {
    beforeEach(() => {
      mocks = installApiMock();
      useVault.setState({ phase: "unlocked" });
    });

    it("memuat daftar lewat listEntries dan metadata semua entri secara paralel saat query kosong", async () => {
      mocks.listEntries.mockResolvedValue(CONTOH_ENTRI);

      await useVault.getState().reloadEntries();

      expect(mocks.listEntries).toHaveBeenCalledTimes(2);
      expect(mocks.listEntries).toHaveBeenNthCalledWith(1, "all", "titleAsc");
      expect(mocks.listEntries).toHaveBeenNthCalledWith(2, "all", "titleAsc");
      expect(mocks.searchEntries).not.toHaveBeenCalled();
      expect(useVault.getState().entries).toEqual(CONTOH_ENTRI);
      expect(useVault.getState().allEntries).toEqual(CONTOH_ENTRI);
      expect(useVault.getState().entriesLoading).toBe(false);
    });

    it("menandai entriesLoading selama permintaan berjalan", async () => {
      let selesai!: (entries: EntryMeta[]) => void;
      const pending = new Promise<EntryMeta[]>((resolve) => {
        selesai = resolve;
      });
      mocks.listEntries.mockReturnValue(pending);

      const janji = useVault.getState().reloadEntries();
      expect(useVault.getState().entriesLoading).toBe(true);

      selesai(CONTOH_ENTRI);
      await janji;

      expect(useVault.getState().entriesLoading).toBe(false);
      expect(useVault.getState().entries).toEqual(CONTOH_ENTRI);
      expect(useVault.getState().allEntries).toEqual(CONTOH_ENTRI);
    });

    it("memakai searchEntries dengan query dan tetap memuat metadata semua entri", async () => {
      useVault.setState({ query: " bank " });
      mocks.searchEntries.mockResolvedValue([CONTOH_ENTRI[0]]);
      mocks.listEntries.mockResolvedValue(CONTOH_ENTRI);

      await useVault.getState().reloadEntries();

      expect(mocks.searchEntries).toHaveBeenCalledWith(" bank ", "all", "titleAsc");
      expect(mocks.listEntries).toHaveBeenCalledTimes(1);
      expect(mocks.listEntries).toHaveBeenCalledWith("all", "titleAsc");
      expect(useVault.getState().entries).toEqual([CONTOH_ENTRI[0]]);
      expect(useVault.getState().allEntries).toEqual(CONTOH_ENTRI);
    });

    it("memuat metadata semua entri walau filter favorit atau tag aktif", async () => {
      usePrefs.getState().setEntryFilter("favorite");
      mocks.listEntries.mockImplementation(async (filter) =>
        filter === "favorite" ? [CONTOH_ENTRI[1]] : CONTOH_ENTRI,
      );

      await useVault.getState().reloadEntries();

      expect(mocks.listEntries).toHaveBeenCalledWith("favorite", "titleAsc");
      expect(mocks.listEntries).toHaveBeenCalledWith("all", "titleAsc");
      expect(useVault.getState().entries).toEqual([CONTOH_ENTRI[1]]);
      expect(useVault.getState().allEntries).toEqual(CONTOH_ENTRI);

      usePrefs.getState().setEntryFilter({ tag: "Keuangan" });
      mocks.listEntries.mockClear();
      mocks.listEntries.mockImplementation(async (filter) =>
        typeof filter === "object" && filter.tag === "Keuangan"
          ? [CONTOH_ENTRI[0]]
          : CONTOH_ENTRI,
      );

      await useVault.getState().reloadEntries();

      expect(mocks.listEntries).toHaveBeenCalledWith(
        { tag: "Keuangan" },
        "titleAsc",
      );
      expect(mocks.listEntries).toHaveBeenCalledWith("all", "titleAsc");
      expect(useVault.getState().entries).toEqual([CONTOH_ENTRI[0]]);
      expect(useVault.getState().allEntries).toEqual(CONTOH_ENTRI);
    });

    it("mereset filter tag yang hilang ke all lalu memuat ulang sekali dengan query tetap", async () => {
      usePrefs.getState().setEntryFilter({ tag: "Hilang" });
      useVault.setState({ query: "bank" });
      mocks.searchEntries.mockImplementation(async (_query, filter) =>
        typeof filter === "object" ? [] : [CONTOH_ENTRI[0]],
      );
      mocks.listEntries.mockResolvedValue(CONTOH_ENTRI);

      await useVault.getState().reloadEntries();

      expect(mocks.searchEntries).toHaveBeenNthCalledWith(
        1,
        "bank",
        { tag: "Hilang" },
        "titleAsc",
      );
      expect(mocks.listEntries).toHaveBeenCalledWith("all", "titleAsc");
      expect(usePrefs.getState().entryFilter).toBe("all");
      expect(useVault.getState().query).toBe("bank");
      expect(mocks.searchEntries).toHaveBeenNthCalledWith(
        2,
        "bank",
        "all",
        "titleAsc",
      );
      expect(mocks.listEntries).toHaveBeenCalledTimes(2);
      expect(useVault.getState().entries).toEqual([CONTOH_ENTRI[0]]);
      expect(useVault.getState().allEntries).toEqual(CONTOH_ENTRI);
    });

    it("tidak mereset filter tag yang masih ada di metadata", async () => {
      usePrefs.getState().setEntryFilter({ tag: "keuangan" });
      mocks.listEntries.mockImplementation(async (filter) =>
        typeof filter === "object" ? [] : CONTOH_ENTRI,
      );

      await useVault.getState().reloadEntries();

      expect(usePrefs.getState().entryFilter).toEqual({ tag: "keuangan" });
      expect(mocks.listEntries).toHaveBeenCalledTimes(2);
      expect(mocks.listEntries).toHaveBeenCalledWith(
        { tag: "keuangan" },
        "titleAsc",
      );
      expect(mocks.listEntries).toHaveBeenCalledWith("all", "titleAsc");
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

    it("mengabaikan hasil permintaan lama yang selesai belakangan dan memakai hasil terbaru", async () => {
      const resolvers: Array<(entries: EntryMeta[]) => void> = [];
      mocks.listEntries.mockImplementation(
        () =>
          new Promise<EntryMeta[]>((resolve) => {
            resolvers.push(resolve);
          }),
      );

      const first = useVault.getState().reloadEntries();
      expect(useVault.getState().entriesLoading).toBe(true);
      const second = useVault.getState().reloadEntries();
      expect(resolvers).toHaveLength(4);

      resolvers[2]([CONTOH_ENTRI[1]]);
      resolvers[3]([CONTOH_ENTRI[1]]);
      await second;
      expect(useVault.getState().entries).toEqual([CONTOH_ENTRI[1]]);
      expect(useVault.getState().allEntries).toEqual([CONTOH_ENTRI[1]]);
      expect(useVault.getState().entriesLoading).toBe(false);

      resolvers[0](CONTOH_ENTRI);
      resolvers[1](CONTOH_ENTRI);
      await first;
      expect(useVault.getState().entries).toEqual([CONTOH_ENTRI[1]]);
      expect(useVault.getState().allEntries).toEqual([CONTOH_ENTRI[1]]);
      expect(useVault.getState().entriesLoading).toBe(false);
    });

    it("mengabaikan hasil list lama setelah query berubah menjadi pencarian", async () => {
      let resolveList!: (entries: EntryMeta[]) => void;
      let calls = 0;
      mocks.listEntries.mockImplementation(() => {
        calls += 1;
        if (calls === 1) {
          return new Promise<EntryMeta[]>((resolve) => {
            resolveList = resolve;
          });
        }
        return Promise.resolve(CONTOH_ENTRI);
      });
      mocks.searchEntries.mockResolvedValue([CONTOH_ENTRI[0]]);

      const listRequest = useVault.getState().reloadEntries();
      await useVault.getState().setQuery("bank");

      expect(useVault.getState().entries).toEqual([CONTOH_ENTRI[0]]);
      expect(useVault.getState().allEntries).toEqual(CONTOH_ENTRI);
      expect(useVault.getState().entriesLoading).toBe(false);

      resolveList(CONTOH_ENTRI);
      await listRequest;
      expect(useVault.getState().entries).toEqual([CONTOH_ENTRI[0]]);
      expect(useVault.getState().entriesLoading).toBe(false);
    });

    it("handleLocked saat permintaan terbang membuang hasil dan mengosongkan entries, allEntries, serta query", async () => {
      let resolveEntries!: (entries: EntryMeta[]) => void;
      useVault.setState({
        query: "bank",
        entries: CONTOH_ENTRI,
        allEntries: CONTOH_ENTRI,
      });
      mocks.searchEntries.mockImplementation(
        () =>
          new Promise<EntryMeta[]>((resolve) => {
            resolveEntries = resolve;
          }),
      );

      const janji = useVault.getState().reloadEntries();
      expect(useVault.getState().entriesLoading).toBe(true);
      useVault.getState().handleLocked();

      expect(useVault.getState()).toMatchObject({
        phase: "locked",
        entries: [],
        allEntries: [],
        query: "",
        entriesLoading: false,
      });

      resolveEntries(CONTOH_ENTRI);
      await janji;
      expect(useVault.getState()).toMatchObject({
        phase: "locked",
        entries: [],
        allEntries: [],
        query: "",
        entriesLoading: false,
        toast: null,
      });
    });

    it("tidak memanggil API saat phase bukan unlocked", async () => {
      useVault.setState({ phase: "locked", query: "bank" });

      await useVault.getState().reloadEntries();
      await useVault.getState().setQuery("lain");

      expect(mocks.listEntries).not.toHaveBeenCalled();
      expect(mocks.searchEntries).not.toHaveBeenCalled();
      expect(useVault.getState()).toMatchObject({
        phase: "locked",
        query: "bank",
        entriesLoading: false,
      });
    });

    it("mengabaikan galat permintaan basi termasuk LOCKED tanpa toast atau mengunci", async () => {
      let rejectFirst!: (err: unknown) => void;
      let calls = 0;
      mocks.listEntries.mockImplementation(() => {
        calls += 1;
        if (calls === 1) {
          return new Promise<EntryMeta[]>((_resolve, reject) => {
            rejectFirst = reject;
          });
        }
        return Promise.resolve([CONTOH_ENTRI[0]]);
      });

      const first = useVault.getState().reloadEntries();
      const second = useVault.getState().reloadEntries();
      await second;
      expect(useVault.getState().entries).toEqual([CONTOH_ENTRI[0]]);

      rejectFirst(new ApiError("LOCKED", "Brankas terkunci."));
      await first;

      expect(useVault.getState()).toMatchObject({
        phase: "unlocked",
        toast: null,
        entries: [CONTOH_ENTRI[0]],
        allEntries: [CONTOH_ENTRI[0]],
        entriesLoading: false,
      });
    });

    it("mengabaikan galat non-LOCKED dari permintaan basi tanpa toast", async () => {
      let rejectFirst!: (err: unknown) => void;
      let calls = 0;
      mocks.listEntries.mockImplementation(() => {
        calls += 1;
        if (calls === 1) {
          return new Promise<EntryMeta[]>((_resolve, reject) => {
            rejectFirst = reject;
          });
        }
        return Promise.resolve([CONTOH_ENTRI[1]]);
      });

      const first = useVault.getState().reloadEntries();
      const second = useVault.getState().reloadEntries();
      await second;

      rejectFirst(
        new ApiError("STORAGE_FAILED", "Berkas brankas tidak bisa dibaca."),
      );
      await first;

      expect(useVault.getState()).toMatchObject({
        phase: "unlocked",
        toast: null,
        entries: [CONTOH_ENTRI[1]],
        allEntries: [CONTOH_ENTRI[1]],
        entriesLoading: false,
      });
    });
  });

  describe("setQuery", () => {
    beforeEach(() => {
      mocks = installApiMock();
      useVault.setState({ phase: "unlocked" });
    });

    it("menyimpan query lalu memuat ulang dengan pencarian", async () => {
      mocks.searchEntries.mockResolvedValue([CONTOH_ENTRI[0]]);
      mocks.listEntries.mockResolvedValue(CONTOH_ENTRI);

      await useVault.getState().setQuery("bank");

      expect(useVault.getState().query).toBe("bank");
      expect(mocks.searchEntries).toHaveBeenCalledWith("bank", "all", "titleAsc");
      expect(mocks.listEntries).toHaveBeenCalledWith("all", "titleAsc");
      expect(useVault.getState().entries).toEqual([CONTOH_ENTRI[0]]);
      expect(useVault.getState().allEntries).toEqual(CONTOH_ENTRI);
    });

    it("kembali memakai listEntries saat query dikosongkan", async () => {
      useVault.setState({ query: "bank" });
      mocks.listEntries.mockResolvedValue(CONTOH_ENTRI);

      await useVault.getState().setQuery("");

      expect(useVault.getState().query).toBe("");
      expect(mocks.listEntries).toHaveBeenCalledTimes(2);
      expect(mocks.listEntries).toHaveBeenCalledWith("all", "titleAsc");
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

    it("mengabaikan panggilan kedua selama panggilan pertama belum selesai", async () => {
      let resolveEnable!: () => void;
      mocks.enableBiometricUnlock.mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            resolveEnable = resolve;
          }),
      );
      useVault.setState({ phase: "unlocked", biometricUnlock: false });

      const first = useVault.getState().setBiometricUnlock(true);
      const second = useVault.getState().setBiometricUnlock(false);

      expect(mocks.enableBiometricUnlock).toHaveBeenCalledTimes(1);
      expect(mocks.disableBiometricUnlock).not.toHaveBeenCalled();

      resolveEnable();
      await second;
      await first;

      expect(useVault.getState()).toMatchObject({
        phase: "unlocked",
        biometricUnlock: true,
        toast: { message: "Buka dengan sidik jari diaktifkan." },
      });
    });

    it("tidak menulis state bila hasil selesai setelah brankas terkunci", async () => {
      let resolveEnable!: () => void;
      mocks.enableBiometricUnlock.mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            resolveEnable = resolve;
          }),
      );
      useVault.setState({
        phase: "unlocked",
        biometricUnlock: false,
        toast: null,
      });

      const janji = useVault.getState().setBiometricUnlock(true);
      useVault.getState().handleLocked();
      resolveEnable();
      await janji;

      expect(useVault.getState()).toMatchObject({
        phase: "locked",
        biometricUnlock: false,
        toast: null,
      });
    });
  });

  describe("refreshBiometricAvailability", () => {
    it("memperbarui ketersediaan sidik jari dari api", async () => {
      mocks = installApiMock({ biometricAvailable: async () => true });
      useVault.setState({ biometricAvailable: false });

      await useVault.getState().refreshBiometricAvailability();

      expect(mocks.biometricAvailable).toHaveBeenCalledTimes(1);
      expect(useVault.getState().biometricAvailable).toBe(true);
    });

    it("menandai tidak tersedia saat perintah gagal", async () => {
      installApiMock({
        biometricAvailable: async () => {
          throw new ApiError("INTERNAL", "Terjadi kesalahan internal.");
        },
      });
      useVault.setState({ biometricAvailable: true });

      await useVault.getState().refreshBiometricAvailability();

      expect(useVault.getState().biometricAvailable).toBe(false);
    });
  });

  describe("cincin kunci otomatis", () => {
    it("membaca setelan kunci otomatis saat brankas terbuka", async () => {
      mocks = installApiMock({
        lockSettings: async () => ({
          idleLockMs: 120_000,
          backgroundGraceMs: 30_000,
        }),
      });
      useVault.setState({ phase: "unlocked" });

      await useVault.getState().loadIdleLockMs();

      expect(mocks.lockSettings).toHaveBeenCalledTimes(1);
      expect(useVault.getState().idleLockMs).toBe(120_000);
    });

    it("tidak membaca atau mengubah setelan saat brankas terkunci", async () => {
      mocks = installApiMock();
      useVault.setState({
        phase: "locked",
        idleLockMs: 60_000,
        lastActivityAt: 5,
      });

      await useVault.getState().loadIdleLockMs();
      useVault.getState().setIdleLockMs(30_000);

      expect(mocks.lockSettings).not.toHaveBeenCalled();
      expect(useVault.getState()).toMatchObject({
        idleLockMs: 60_000,
        lastActivityAt: 5,
      });
    });

    it("menyimpan durasi baru dan mengisi ulang aktivitas", () => {
      vi.spyOn(Date, "now").mockReturnValue(1_700_000);
      useVault.setState({
        phase: "unlocked",
        idleLockMs: 120_000,
        lastActivityAt: 1,
      });

      useVault.getState().setIdleLockMs(30_000);

      expect(useVault.getState()).toMatchObject({
        idleLockMs: 30_000,
        lastActivityAt: 1_700_000,
      });
    });

    it("menggeser aktivitas saat touch berhasil dan membiarkannya saat gagal", async () => {
      const now = vi.spyOn(Date, "now").mockReturnValue(2_000);
      mocks = installApiMock({
        touchSession: async () => ({
          hasVault: true,
          unlocked: true,
          biometricUnlock: false,
        }),
      });
      useVault.setState({ phase: "unlocked", lastActivityAt: 1_000 });

      await useVault.getState().touch();
      expect(useVault.getState().lastActivityAt).toBe(2_000);

      now.mockReturnValue(3_000);
      mocks.touchSession.mockRejectedValueOnce(
        new ApiError("INTERNAL", "Gagal memperbarui sesi."),
      );
      await useVault.getState().touch();
      expect(useVault.getState().lastActivityAt).toBe(2_000);
    });

    it("mengosongkan cincin saat brankas terkunci", () => {
      useVault.setState({
        phase: "unlocked",
        idleLockMs: 120_000,
        lastActivityAt: 1_000,
      });

      useVault.getState().handleLocked();

      expect(useVault.getState()).toMatchObject({
        phase: "locked",
        idleLockMs: null,
        lastActivityAt: 0,
      });
    });
  });

  describe("kapabilitas dan lifecycle", () => {
    it("menyimpan kapabilitas platform saat bootstrap", async () => {
      mocks = installApiMock({
        capabilities: async () => ({
          biometric: true,
          autofill: false,
          nativeLanguage: false,
          sync: false,
        }),
      });

      await useVault.getState().bootstrap();

      expect(useVault.getState().capabilities).toEqual({
        biometric: true,
        autofill: false,
        nativeLanguage: false,
        sync: false,
      });
      expect(mocks.biometricAvailable).toHaveBeenCalledTimes(1);
    });

    it("melewati pemeriksaan sidik jari dan memakai kapabilitas web saat bootstrap", async () => {
      mocks = installApiMock({
        capabilities: async () => ({
          biometric: false,
          autofill: false,
          nativeLanguage: false,
          sync: false,
        }),
      });

      await useVault.getState().bootstrap();

      expect(mocks.capabilities).toHaveBeenCalledTimes(1);
      expect(mocks.biometricAvailable).not.toHaveBeenCalled();
      expect(useVault.getState().capabilities).toEqual({
        biometric: false,
        autofill: false,
        nativeLanguage: false,
        sync: false,
      });
      expect(useVault.getState().biometricAvailable).toBe(false);
    });

    it("tidak memanggil biometricAvailable saat kapabilitas biometric mati", async () => {
      mocks = installApiMock();
      useVault.setState({
        capabilities: {
          biometric: false,
          autofill: false,
          nativeLanguage: false,
          sync: false,
        },
        biometricAvailable: true,
      });

      await useVault.getState().refreshBiometricAvailability();

      expect(mocks.biometricAvailable).not.toHaveBeenCalled();
      expect(useVault.getState().biometricAvailable).toBe(false);
    });

    it("applyLifecycle mengabaikan null dan status yang tetap terbuka", () => {
      useVault.setState({
        phase: "unlocked",
        entries: CONTOH_ENTRI,
        allEntries: CONTOH_ENTRI,
        query: "bank",
      });

      useVault.getState().applyLifecycle(null);
      useVault.getState().applyLifecycle({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      });

      expect(useVault.getState()).toMatchObject({
        phase: "unlocked",
        entries: CONTOH_ENTRI,
        allEntries: CONTOH_ENTRI,
        query: "bank",
      });
    });

    it("applyLifecycle mengunci dan membersihkan data sesi saat status terkunci", () => {
      useVault.setState({
        phase: "unlocked",
        biometricUnlock: true,
        entries: CONTOH_ENTRI,
        allEntries: CONTOH_ENTRI,
        query: "bank",
        entriesLoading: true,
        toast: { id: 1, message: "Nama pengguna disalin" },
        idleLockMs: 60_000,
        lastActivityAt: 5_000,
        error: "galat",
        retryUntil: 10_000,
      });

      useVault.getState().applyLifecycle({
        hasVault: true,
        unlocked: false,
        biometricUnlock: false,
      });

      expect(useVault.getState()).toMatchObject({
        phase: "locked",
        entries: [],
        allEntries: [],
        query: "",
        entriesLoading: false,
        toast: null,
        idleLockMs: null,
        lastActivityAt: 0,
        error: null,
        retryUntil: null,
      });
    });

    it("applyLifecycle terkunci membuang hasil reload yang masih terbang", async () => {
      let resolveList!: (entries: EntryMeta[]) => void;
      const pending = new Promise<EntryMeta[]>((resolve) => {
        resolveList = resolve;
      });
      installApiMock({
        listEntries: () => pending,
      });
      useVault.setState({
        phase: "unlocked",
        entries: CONTOH_ENTRI,
        allEntries: CONTOH_ENTRI,
      });

      const loading = useVault.getState().reloadEntries();
      useVault.getState().applyLifecycle({
        hasVault: true,
        unlocked: false,
        biometricUnlock: false,
      });
      expect(useVault.getState().phase).toBe("locked");
      expect(useVault.getState().entries).toEqual([]);
      expect(useVault.getState().allEntries).toEqual([]);

      resolveList(CONTOH_ENTRI);
      await loading;

      expect(useVault.getState().entries).toEqual([]);
      expect(useVault.getState().allEntries).toEqual([]);
    });
  });

  describe("konflik penyimpanan", () => {
    const KONFLIK_PESAN = "Brankas diubah di tab lain. Muat ulang halaman.";
    const CONTOH_INPUT: EntryInput = {
      id: null,
      kind: "login",
      title: "Bank",
      username: "budi",
      password: "kata-sandi-panjang",
      notes: "",
      url: "",
      favorite: false,
      totp: { action: "keep" },
      tags: [],
      card: null,
    };

    function konflik(): ApiError {
      return new ApiError("STORAGE_CONFLICT", KONFLIK_PESAN);
    }

    function setUnlockedWithEntries() {
      useVault.setState({
        phase: "unlocked",
        biometricUnlock: true,
        entries: CONTOH_ENTRI,
        allEntries: CONTOH_ENTRI,
        query: "bank",
        entriesLoading: true,
        toast: { id: 9, message: "toast lama" },
        idleLockMs: 60_000,
        lastActivityAt: 5_000,
      });
    }

    function expectLockedAfterConflict() {
      expect(useVault.getState()).toMatchObject({
        phase: "locked",
        biometricUnlock: true,
        entries: [],
        allEntries: [],
        query: "",
        entriesLoading: false,
        idleLockMs: null,
        lastActivityAt: 0,
      });
      expect(useVault.getState().toast?.message).toBe(KONFLIK_PESAN);
    }

    async function expectConflictLocked(run: () => Promise<unknown>) {
      const error = await run().then(
        () => null,
        (err: unknown) => err,
      );
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).code).toBe("STORAGE_CONFLICT");
      expect((error as ApiError).message).toBe(KONFLIK_PESAN);
      expectLockedAfterConflict();
    }

    it("handleStorageConflict mengosongkan state seperti lock tanpa memanggil API", () => {
      mocks = installApiMock();
      setUnlockedWithEntries();

      useVault.getState().handleStorageConflict();

      expect(mocks.lock).not.toHaveBeenCalled();
      expect(useVault.getState()).toMatchObject({
        phase: "locked",
        biometricUnlock: true,
        entries: [],
        allEntries: [],
        query: "",
        entriesLoading: false,
        toast: null,
        idleLockMs: null,
        lastActivityAt: 0,
        error: null,
      });
    });

    it("saveEntry STORAGE_CONFLICT mengunci brankas, mengosongkan entri, dan meneruskan galat", async () => {
      mocks = installApiMock({
        saveEntry: async () => {
          throw konflik();
        },
      });
      setUnlockedWithEntries();

      await expectConflictLocked(() =>
        useVault.getState().saveEntry(CONTOH_INPUT),
      );
      expect(mocks.saveEntry).toHaveBeenCalledWith(CONTOH_INPUT);
    });

    it("setFavorite STORAGE_CONFLICT mengunci brankas, mengosongkan entri, dan meneruskan galat", async () => {
      mocks = installApiMock({
        setFavorite: async () => {
          throw konflik();
        },
      });
      setUnlockedWithEntries();

      await expectConflictLocked(() =>
        useVault.getState().setFavorite("e1", true),
      );
      expect(mocks.setFavorite).toHaveBeenCalledWith("e1", true);
    });

    it("deleteEntry STORAGE_CONFLICT mengunci brankas dan meneruskan galat", async () => {
      mocks = installApiMock({
        deleteEntry: async () => {
          throw konflik();
        },
      });
      setUnlockedWithEntries();

      await expectConflictLocked(() => useVault.getState().deleteEntry("e1"));
      expect(mocks.deleteEntry).toHaveBeenCalledWith("e1");
    });

    it("saveSettings STORAGE_CONFLICT mengunci brankas dan meneruskan galat", async () => {
      const settings = { idleLockMs: 30_000, backgroundGraceMs: 15_000 };
      mocks = installApiMock({
        saveSettings: async () => {
          throw konflik();
        },
      });
      setUnlockedWithEntries();

      await expectConflictLocked(() => useVault.getState().saveSettings(settings));
      expect(mocks.saveSettings).toHaveBeenCalledWith(settings);
    });

    it("changeMasterPassword STORAGE_CONFLICT mengunci brankas dan meneruskan galat", async () => {
      mocks = installApiMock({
        changeMasterPassword: async () => {
          throw konflik();
        },
      });
      setUnlockedWithEntries();

      await expectConflictLocked(() =>
        useVault.getState().changeMasterPassword("lama-panjang", "baru-panjang"),
      );
      expect(mocks.changeMasterPassword).toHaveBeenCalledWith(
        "lama-panjang",
        "baru-panjang",
      );
    });

    it("importApply STORAGE_CONFLICT mengunci brankas dan meneruskan galat", async () => {
      mocks = installApiMock({
        importApply: async () => {
          throw konflik();
        },
      });
      setUnlockedWithEntries();

      await expectConflictLocked(() =>
        useVault.getState().importApply("token-impor", "sandi-panjang"),
      );
      expect(mocks.importApply).toHaveBeenCalledWith("token-impor", "sandi-panjang");
    });

    it("restoreBackup STORAGE_CONFLICT mengunci brankas dan meneruskan galat", async () => {
      mocks = installApiMock({
        restoreBackup: async () => {
          throw konflik();
        },
      });
      setUnlockedWithEntries();

      await expectConflictLocked(() =>
        useVault.getState().restoreBackup('{"v":1}', "sandi-panjang", "replace"),
      );
      expect(mocks.restoreBackup).toHaveBeenCalledWith(
        '{"v":1}',
        "sandi-panjang",
        "replace",
      );
    });

    it("galat tulis selain STORAGE_CONFLICT tidak mengunci brankas", async () => {
      mocks = installApiMock({
        saveEntry: async () => {
          throw new ApiError("STORAGE_FAILED", "Gagal menyimpan brankas.");
        },
      });
      setUnlockedWithEntries();

      await expect(useVault.getState().saveEntry(CONTOH_INPUT)).rejects.toMatchObject({
        code: "STORAGE_FAILED",
      });

      expect(useVault.getState()).toMatchObject({
        phase: "unlocked",
        entries: CONTOH_ENTRI,
        allEntries: CONTOH_ENTRI,
        query: "bank",
        toast: { id: 9, message: "toast lama" },
      });
    });

    it("aksi tulis meneruskan argumen dan hasil API", async () => {
      const meta: EntryMeta = { ...CONTOH_ENTRI[0], favorite: true };
      const settings = { idleLockMs: 30_000, backgroundGraceMs: 15_000 };
      mocks = installApiMock({
        saveEntry: async () => meta,
        setFavorite: async () => meta,
        saveSettings: async () => settings,
        changeMasterPassword: async () => undefined,
        importApply: async () => ({ imported: 2, skippedDuplicates: 1 }),
        restoreBackup: async () => ({
          mode: "merge" as const,
          added: 1,
          updated: 2,
          unchanged: 3,
          removed: 4,
        }),
      });
      useVault.setState({ phase: "unlocked" });

      await expect(useVault.getState().saveEntry(CONTOH_INPUT)).resolves.toEqual(meta);
      await expect(useVault.getState().setFavorite("e1", true)).resolves.toEqual(meta);
      await expect(useVault.getState().saveSettings(settings)).resolves.toEqual(settings);
      await expect(
        useVault.getState().changeMasterPassword("lama-panjang", "baru-panjang"),
      ).resolves.toBeUndefined();
      await expect(
        useVault.getState().importApply("token-impor", "sandi-panjang"),
      ).resolves.toEqual({ imported: 2, skippedDuplicates: 1 });
      await expect(
        useVault.getState().restoreBackup("{}", "sandi-panjang", "merge"),
      ).resolves.toEqual({
        mode: "merge",
        added: 1,
        updated: 2,
        unchanged: 3,
        removed: 4,
      });
      expect(mocks.importApply).toHaveBeenCalledWith("token-impor", "sandi-panjang");
      expect(mocks.restoreBackup).toHaveBeenCalledWith("{}", "sandi-panjang", "merge");
    });

    it("createVault STORAGE_CONFLICT mengunci brankas dan menampilkan toast", async () => {
      mocks = installApiMock({
        createVault: async () => {
          throw konflik();
        },
      });
      useVault.setState({ phase: "firstRun" });

      const ok = await useVault.getState().createVault("kata sandi panjang");

      expect(ok).toBe(false);
      expect(mocks.createVault).toHaveBeenCalledWith("kata sandi panjang");
      expect(useVault.getState().phase).toBe("locked");
      expect(useVault.getState().error).toBeNull();
      expect(useVault.getState().toast?.message).toBe(KONFLIK_PESAN);
    });

    it("unlock STORAGE_CONFLICT mengunci brankas dan menampilkan toast", async () => {
      mocks = installApiMock({
        unlock: async () => {
          throw konflik();
        },
      });
      useVault.setState({ phase: "locked", error: null });

      const ok = await useVault.getState().unlock("kata sandi panjang");

      expect(ok).toBe(false);
      expect(mocks.unlock).toHaveBeenCalledWith("kata sandi panjang");
      expect(useVault.getState().phase).toBe("locked");
      expect(useVault.getState().error).toBeNull();
      expect(useVault.getState().toast?.message).toBe(KONFLIK_PESAN);
    });

    it("unlockBiometric STORAGE_CONFLICT mengunci brankas dan menampilkan toast", async () => {
      mocks = installApiMock({
        unlockBiometric: async () => {
          throw konflik();
        },
      });
      useVault.setState({ phase: "locked", error: null });

      const ok = await useVault.getState().unlockBiometric();

      expect(ok).toBe(false);
      expect(mocks.unlockBiometric).toHaveBeenCalledTimes(1);
      expect(useVault.getState().phase).toBe("locked");
      expect(useVault.getState().error).toBeNull();
      expect(useVault.getState().toast?.message).toBe(KONFLIK_PESAN);
    });
  });

  describe("sinkronisasi", () => {
    const ACTIVE_STATUS = makeSyncStatus({ active: true, revision: 1 });

    function setUnlockedWithSync(
      overrides: Partial<ReturnType<typeof useVault.getState>> = {},
    ) {
      useVault.setState({
        phase: "unlocked",
        capabilities: {
          biometric: true,
          autofill: true,
          nativeLanguage: true,
          sync: true,
        },
        syncStatus: makeSyncStatus({ active: true, revision: 1 }),
        syncRunning: false,
        syncErrorCode: null,
        syncPrompt: null,
        ...overrides,
      });
    }

    it("syncNow tidak memanggil API saat syncStatus.active false", async () => {
      mocks = installApiMock();
      setUnlockedWithSync({
        syncStatus: makeSyncStatus({ active: false }),
      });

      const result = await useVault.getState().syncNow();

      expect(result).toBeNull();
      expect(mocks.syncNow).not.toHaveBeenCalled();
    });

    it("syncJoin yang memerlukan kata sandi mengisi syncPrompt password purpose join", async () => {
      mocks = installApiMock({
        syncJoin: async () => ({
          kind: "needPassword",
          syncStatus: ACTIVE_STATUS,
        }),
      });
      setUnlockedWithSync({ phase: "firstRun", syncStatus: makeSyncStatus() });

      const result = await useVault.getState().syncJoin("KV1.kode-penghubung");

      expect(result?.kind).toBe("needPassword");
      expect(mocks.syncJoin).toHaveBeenCalledWith("KV1.kode-penghubung");
      expect(useVault.getState().syncPrompt).toEqual({
        kind: "password",
        purpose: "join",
      });
      expect(useVault.getState().syncRunning).toBe(false);
    });

    it("submitSyncPassword yang berakhir needWrapChoice mengubah prompt ke wrapChoice", async () => {
      mocks = installApiMock({
        syncSubmitPassword: async () => ({
          kind: "needWrapChoice",
          localWrapHash: "hash-lokal",
          cloudWrapHash: "hash-cloud",
          syncStatus: ACTIVE_STATUS,
        }),
      });
      setUnlockedWithSync({
        phase: "firstRun",
        syncPrompt: { kind: "password", purpose: "join" },
      });

      const result = await useVault.getState().submitSyncPassword("sandi-cloud");

      expect(mocks.syncSubmitPassword).toHaveBeenCalledWith("sandi-cloud");
      expect(result?.kind).toBe("needWrapChoice");
      expect(useVault.getState().syncPrompt).toEqual({
        kind: "wrapChoice",
        localWrapHash: "hash-lokal",
        cloudWrapHash: "hash-cloud",
      });
      expect(useVault.getState().syncRunning).toBe(false);
    });

    it("submitSyncPassword diabaikan bila prompt bukan password", async () => {
      mocks = installApiMock();
      setUnlockedWithSync({
        syncPrompt: {
          kind: "wrapChoice",
          localWrapHash: "a",
          cloudWrapHash: "b",
        },
      });

      const result = await useVault.getState().submitSyncPassword("sandi");

      expect(result).toBeNull();
      expect(mocks.syncSubmitPassword).not.toHaveBeenCalled();
    });

    it("submitSyncPassword done membersihkan prompt dan memperbarui syncStatus", async () => {
      const fresh = makeSyncStatus({
        active: true,
        revision: 2,
        lastSyncedAt: 1_700_000_000_000,
      });
      mocks = installApiMock({
        syncSubmitPassword: async () => ({
          kind: "done",
          changed: true,
          syncStatus: ACTIVE_STATUS,
        }),
        syncStatus: async () => fresh,
        listEntries: async () => [],
      });
      setUnlockedWithSync({
        syncPrompt: { kind: "password", purpose: "join" },
        syncErrorCode: "SYNC_OFFLINE",
      });

      const result = await useVault.getState().submitSyncPassword("sandi");

      expect(result?.kind).toBe("done");
      expect(useVault.getState().syncPrompt).toBeNull();
      expect(useVault.getState().syncErrorCode).toBeNull();
      expect(useVault.getState().syncRunning).toBe(false);
      expect(mocks.syncStatus).toHaveBeenCalledTimes(1);
      expect(useVault.getState().syncStatus).toEqual(fresh);
    });

    it("submitSyncWrapChoice hanya berjalan saat prompt wrapChoice dan selesai membersihkan prompt", async () => {
      const fresh = makeSyncStatus({ active: true, revision: 3 });
      mocks = installApiMock({
        syncSubmitWrapChoice: async () => ({
          kind: "done",
          changed: false,
          syncStatus: fresh,
        }),
        syncStatus: async () => fresh,
      });
      setUnlockedWithSync({
        syncPrompt: { kind: "wrapChoice", localWrapHash: "a", cloudWrapHash: "b" },
      });

      const ignored = await useVault.getState().submitSyncWrapChoice("local");
      expect(ignored?.kind).toBe("done");
      expect(mocks.syncSubmitWrapChoice).toHaveBeenCalledWith("local");
      expect(useVault.getState().syncPrompt).toBeNull();

      mocks.syncSubmitWrapChoice.mockClear();
      const result = await useVault.getState().submitSyncWrapChoice("cloud");
      expect(result).toBeNull();
      expect(mocks.syncSubmitWrapChoice).not.toHaveBeenCalled();
    });

    it("syncNow menyimpan kode galat ApiError, bukan pesannya, dan membersihkan status sibuk", async () => {
      mocks = installApiMock({
        syncNow: async () => {
          throw new ApiError(
            "SYNC_OFFLINE",
            "Tidak bisa terhubung ke cloud. Periksa koneksi internet.",
          );
        },
      });
      setUnlockedWithSync();

      const result = await useVault.getState().syncNow();

      expect(result).toBeNull();
      expect(useVault.getState().syncErrorCode).toBe("SYNC_OFFLINE");
      expect(useVault.getState().syncRunning).toBe(false);
      expect(useVault.getState().syncStatus).toMatchObject({ active: true });
    });

    it("mengabaikan SYNC_BUSY diam-diam tanpa mengisi syncErrorCode", async () => {
      mocks = installApiMock({
        syncNow: async () => {
          throw new ApiError("SYNC_BUSY", "Sinkronisasi sedang berjalan.");
        },
      });
      setUnlockedWithSync();

      await useVault.getState().syncNow();

      expect(useVault.getState().syncErrorCode).toBeNull();
      expect(useVault.getState().syncRunning).toBe(false);
    });

    it("cancelSyncPrompt memanggil syncCancel dan membersihkan prompt walau gagal", async () => {
      mocks = installApiMock({
        syncCancel: async () => {
          throw new ApiError("SYNC_OFFLINE", "Tidak bisa terhubung ke cloud.");
        },
      });
      setUnlockedWithSync({
        syncPrompt: {
          kind: "wrapChoice",
          localWrapHash: "a",
          cloudWrapHash: "b",
        },
      });

      await useVault.getState().cancelSyncPrompt();

      expect(mocks.syncCancel).toHaveBeenCalledTimes(1);
      expect(useVault.getState().syncPrompt).toBeNull();
    });

    it("cancelSyncPrompt tidak memanggil API bila tidak ada prompt", async () => {
      mocks = installApiMock();
      setUnlockedWithSync();

      await useVault.getState().cancelSyncPrompt();

      expect(mocks.syncCancel).not.toHaveBeenCalled();
    });

    it("revealSyncCode memanggil syncConnectCode, refresh status, dan meneruskan galat", async () => {
      const fresh = makeSyncStatus({
        active: true,
        revision: 3,
        pendingKey: true,
      });
      mocks = installApiMock({
        syncConnectCode: async () => "KV1.kode.rinci",
        syncStatus: async () => fresh,
      });
      setUnlockedWithSync();

      const code = await useVault.getState().revealSyncCode("sandi");

      expect(mocks.syncConnectCode).toHaveBeenCalledWith("sandi");
      expect(code).toBe("KV1.kode.rinci");
      expect(useVault.getState().syncStatus).toEqual(fresh);

      mocks.syncConnectCode.mockRejectedValueOnce(
        new ApiError("INVALID_CREDENTIALS", "Kata sandi induk salah."),
      );
      await expect(
        useVault.getState().revealSyncCode("salah"),
      ).rejects.toBeInstanceOf(ApiError);
    });

    it("aksi sinkronisasi meneruskan parameter dan hasil done memperbarui data", async () => {
      const fresh = makeSyncStatus({ active: true, revision: 7 });
      mocks = installApiMock({
        syncEnable: async () => ({
          kind: "done",
          changed: false,
          syncStatus: makeSyncStatus(),
        }),
        syncRotate: async () => ({
          kind: "done",
          changed: true,
          syncStatus: fresh,
        }),
        syncReconnect: async () => ({
          kind: "done",
          changed: true,
          syncStatus: fresh,
        }),
        syncDetachLocal: async () => ({
          kind: "done",
          changed: false,
          syncStatus: makeSyncStatus(),
        }),
        syncDisable: async () => ({
          kind: "done",
          changed: false,
          syncStatus: makeSyncStatus(),
        }),
        syncStatus: async () => fresh,
        listEntries: async () => CONTOH_ENTRI,
      });
      setUnlockedWithSync({ syncStatus: makeSyncStatus() });

      await useVault.getState().syncEnable("pw-enable");
      expect(mocks.syncEnable).toHaveBeenCalledWith("pw-enable");
      await useVault.getState().syncRotate("pw-rotate");
      expect(mocks.syncRotate).toHaveBeenCalledWith("pw-rotate");
      await useVault.getState().syncReconnect("KV1.kode", "pw-reconnect");
      expect(mocks.syncReconnect).toHaveBeenCalledWith(
        "KV1.kode",
        "pw-reconnect",
      );
      await useVault.getState().syncDetachLocal();
      expect(mocks.syncDetachLocal).toHaveBeenCalledTimes(1);
      await useVault.getState().syncDisable("pw-disable");
      expect(mocks.syncDisable).toHaveBeenCalledWith("pw-disable");

      expect(mocks.listEntries).toHaveBeenCalled();
      expect(useVault.getState().entries).toEqual(CONTOH_ENTRI);
    });

    it("scheduleSync hanya menjadwalkan sinkronisasi 2000 ms saat aktif, unlocked, dan berkapabilitas sync", async () => {
      vi.useFakeTimers();
      try {
        mocks = installApiMock({
          syncNow: async () => ({
            kind: "done",
            changed: false,
            syncStatus: ACTIVE_STATUS,
          }),
          syncStatus: async () => ACTIVE_STATUS,
        });

        setUnlockedWithSync({ syncStatus: makeSyncStatus() });
        useVault.getState().scheduleSync();
        await vi.advanceTimersByTimeAsync(2500);
        expect(mocks.syncNow).not.toHaveBeenCalled();

        setUnlockedWithSync({ phase: "locked" });
        useVault.getState().scheduleSync();
        await vi.advanceTimersByTimeAsync(2500);
        expect(mocks.syncNow).not.toHaveBeenCalled();

        setUnlockedWithSync({
          capabilities: {
            biometric: true,
            autofill: true,
            nativeLanguage: true,
            sync: false,
          },
        });
        useVault.getState().scheduleSync();
        await vi.advanceTimersByTimeAsync(2500);
        expect(mocks.syncNow).not.toHaveBeenCalled();

        setUnlockedWithSync();
        useVault.getState().scheduleSync();
        await vi.advanceTimersByTimeAsync(1999);
        expect(mocks.syncNow).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        expect(mocks.syncNow).toHaveBeenCalledTimes(1);

        useVault.getState().scheduleSync();
        useVault.getState().stopSyncTimers();
        await vi.advanceTimersByTimeAsync(2500);
        expect(mocks.syncNow).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it("aksi tulis berhasil menjadwalkan sinkronisasi terdebounce", async () => {
      vi.useFakeTimers();
      try {
        mocks = installApiMock({
          syncNow: async () => ({
            kind: "done",
            changed: false,
            syncStatus: ACTIVE_STATUS,
          }),
          syncStatus: async () => ACTIVE_STATUS,
        });
        setUnlockedWithSync();

        await useVault.getState().setFavorite("e1", true);
        await vi.advanceTimersByTimeAsync(1999);
        expect(mocks.syncNow).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        expect(mocks.syncNow).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it("handleLocked menghentikan timer dan membersihkan state sinkronisasi", async () => {
      vi.useFakeTimers();
      try {
        mocks = installApiMock({
          syncNow: async () => ({
            kind: "done",
            changed: false,
            syncStatus: ACTIVE_STATUS,
          }),
        });
        setUnlockedWithSync({
          syncPrompt: {
            kind: "wrapChoice",
            localWrapHash: "a",
            cloudWrapHash: "b",
          },
          syncErrorCode: "SYNC_OFFLINE",
        });

        useVault.getState().scheduleSync();
        useVault.getState().handleLocked();

        expect(useVault.getState().syncPrompt).toBeNull();
        expect(useVault.getState().syncErrorCode).toBeNull();
        expect(useVault.getState().syncRunning).toBe(false);
        await vi.advanceTimersByTimeAsync(2500);
        expect(mocks.syncNow).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
