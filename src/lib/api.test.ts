import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { api } from "./api";
import { ApiError, normalizeError, type VaultApi } from "./apiShared";
import { createTauriApi } from "./tauriApi";
import {
  BACKGROUND_GRACE_CHOICES_MS,
  CARD_HOLDER_MAX_LEN,
  CARD_NUMBER_MAX_DIGITS,
  CARD_NUMBER_MIN_DIGITS,
  CARD_SECURITY_CODE_MAX_DIGITS,
  CARD_SECURITY_CODE_MIN_DIGITS,
  DEFAULT_BACKGROUND_GRACE_MS,
  DEFAULT_IDLE_LOCK_MS,
  DEFAULT_TOTP_ALGORITHM,
  DEFAULT_TOTP_DIGITS,
  IDLE_LOCK_CHOICES_MS,
  MASTER_PASSWORD_MAX_LEN,
  MASTER_PASSWORD_MIN_LEN,
  NOTES_MAX_LEN,
  PASSPHRASE_WORDS_MAX,
  PASSPHRASE_WORDS_MIN,
  PASSWORD_HISTORY_MAX_ITEMS,
  PASSWORD_LEN_MAX,
  PASSWORD_LEN_MIN,
  PASSWORD_MAX_LEN,
  REVEAL_VISIBLE_MS,
  SEARCH_DEBOUNCE_MS,
  SESSION_POLL_MS,
  TAG_MAX_CHARS,
  TAG_MAX_COUNT,
  TITLE_MAX_LEN,
  TOAST_MS,
  TOTP_ALGORITHMS,
  TOTP_DIGITS,
  TOTP_PERIOD_SECONDS,
  TOTP_SECRET_MAX_BYTES,
  TOTP_SECRET_MIN_BYTES,
  TOUCH_THROTTLE_MS,
  USERNAME_MAX_LEN,
} from "./constants";
import {
  PASSWORD_DEFAULTS,
  type CardFields,
  type EntryInput,
  type PasswordOptions,
  type VaultSettings,
} from "./types";
import { installApiMock, type ApiMock } from "../test/api.mock";

type InvokeFn = Parameters<typeof createTauriApi>[0];

function fakeTauri() {
  const fakeInvoke = vi.fn(
    async (_cmd: string, _args?: unknown): Promise<unknown> => undefined,
  );
  const tauri = createTauriApi(fakeInvoke as unknown as InvokeFn);
  return { fakeInvoke, tauri };
}

const sampleInput: EntryInput = {
  id: null,
  kind: "login",
  title: "Bank",
  username: "budi",
  password: "rahasia",
  notes: "catatan",
  url: "https://bank.contoh.id",
  favorite: true,
  totp: { action: "keep" },
  tags: ["bank", "pribadi"],
  card: null,
};

const sampleCard: CardFields = {
  holder: "Budi Santoso",
  number: "4111111111111111",
  expiry: "12/29",
  securityCode: "123",
};

const sampleOptions: PasswordOptions = {
  length: 24,
  lowercase: true,
  uppercase: false,
  digits: true,
  symbols: false,
};

const sampleSettings: VaultSettings = {
  idleLockMs: 120_000,
  backgroundGraceMs: 30_000,
};

interface CallCase {
  name: keyof VaultApi;
  command: string;
  args: Record<string, unknown> | undefined;
  run: (client: VaultApi) => Promise<unknown>;
}

const TIDAK = undefined;

const callCases: CallCase[] = [
  {
    name: "status",
    command: "vault_status",
    args: TIDAK,
    run: (client) => client.status(),
  },
  {
    name: "createVault",
    command: "vault_create",
    args: { masterPassword: "kata sandi induk" },
    run: (client) => client.createVault("kata sandi induk"),
  },
  {
    name: "unlock",
    command: "vault_unlock",
    args: { masterPassword: "kata sandi induk" },
    run: (client) => client.unlock("kata sandi induk"),
  },
  {
    name: "unlockBiometric",
    command: "vault_unlock_biometric",
    args: TIDAK,
    run: (client) => client.unlockBiometric(),
  },
  {
    name: "lock",
    command: "vault_lock",
    args: TIDAK,
    run: (client) => client.lock(),
  },
  {
    name: "enableBiometricUnlock",
    command: "vault_enable_biometric_unlock",
    args: TIDAK,
    run: (client) => client.enableBiometricUnlock(),
  },
  {
    name: "disableBiometricUnlock",
    command: "vault_disable_biometric_unlock",
    args: TIDAK,
    run: (client) => client.disableBiometricUnlock(),
  },
  {
    name: "biometricAvailable",
    command: "biometric_available",
    args: TIDAK,
    run: (client) => client.biometricAvailable(),
  },
  {
    name: "checkSession",
    command: "session_check",
    args: TIDAK,
    run: (client) => client.checkSession(),
  },
  {
    name: "touchSession",
    command: "session_touch",
    args: TIDAK,
    run: (client) => client.touchSession(),
  },
  {
    name: "verifyBiometric",
    command: "verify_biometric",
    args: { entryId: "entri-1" },
    run: (client) => client.verifyBiometric("entri-1"),
  },
  {
    name: "verifyMasterPassword",
    command: "verify_master_password",
    args: { entryId: "entri-1", password: "sandi-induk" },
    run: (client) => client.verifyMasterPassword("entri-1", "sandi-induk"),
  },
  {
    name: "listEntries",
    command: "entries_list",
    args: { filter: "all", sort: "titleAsc" },
    run: (client) => client.listEntries(),
  },
  {
    name: "searchEntries",
    command: "entries_search",
    args: { query: "bank", filter: "all", sort: "titleAsc" },
    run: (client) => client.searchEntries("bank"),
  },
  {
    name: "reveal",
    command: "entry_reveal",
    args: { entryId: "entri-1", field: "notes" },
    run: (client) => client.reveal("entri-1", "notes"),
  },
  {
    name: "copyUsername",
    command: "entry_copy_username",
    args: { entryId: "entri-1" },
    run: (client) => client.copyUsername("entri-1"),
  },
  {
    name: "copySecret",
    command: "entry_copy_secret",
    args: { entryId: "entri-1", field: "cardNumber" },
    run: (client) => client.copySecret("entri-1", "cardNumber"),
  },
  {
    name: "entryHistory",
    command: "entry_history",
    args: { entryId: "entri-1" },
    run: (client) => client.entryHistory("entri-1"),
  },
  {
    name: "parseOtpauth",
    command: "parse_otpauth",
    args: { uri: "otpauth://totp/Bank:budi?secret=JBSWY3DPEHPK3PXP" },
    run: (client) =>
      client.parseOtpauth("otpauth://totp/Bank:budi?secret=JBSWY3DPEHPK3PXP"),
  },
  {
    name: "openSite",
    command: "entry_open_site",
    args: { entryId: "entri-1" },
    run: (client) => client.openSite("entri-1"),
  },
  {
    name: "copyUrl",
    command: "entry_copy_url",
    args: { entryId: "entri-1" },
    run: (client) => client.copyUrl("entri-1"),
  },
  {
    name: "saveEntry",
    command: "entry_save",
    args: { input: sampleInput },
    run: (client) => client.saveEntry(sampleInput),
  },
  {
    name: "setFavorite",
    command: "entry_set_favorite",
    args: { entryId: "entri-1", favorite: true },
    run: (client) => client.setFavorite("entri-1", true),
  },
  {
    name: "deleteEntry",
    command: "entry_delete",
    args: { entryId: "entri-1" },
    run: (client) => client.deleteEntry("entri-1"),
  },
  {
    name: "generatePassword",
    command: "generator_password",
    args: { options: sampleOptions },
    run: (client) => client.generatePassword(sampleOptions),
  },
  {
    name: "generatePassphrase",
    command: "generator_passphrase",
    args: { words: 6 },
    run: (client) => client.generatePassphrase(6),
  },
  {
    name: "copyGenerated",
    command: "generator_copy",
    args: { text: "rahasia-baru" },
    run: (client) => client.copyGenerated("rahasia-baru"),
  },
  {
    name: "entryTotp",
    command: "entry_totp",
    args: { entryId: "entri-1" },
    run: (client) => client.entryTotp("entri-1"),
  },
  {
    name: "healthReport",
    command: "vault_health",
    args: TIDAK,
    run: (client) => client.healthReport(),
  },
  {
    name: "lockSettings",
    command: "vault_lock_settings",
    args: TIDAK,
    run: (client) => client.lockSettings(),
  },
  {
    name: "saveSettings",
    command: "vault_set_settings",
    args: { settings: sampleSettings },
    run: (client) => client.saveSettings(sampleSettings),
  },
  {
    name: "changeMasterPassword",
    command: "vault_change_master_password",
    args: {
      currentPassword: "sandi-lama",
      newPassword: "sandi-baru-sekali",
    },
    run: (client) =>
      client.changeMasterPassword("sandi-lama", "sandi-baru-sekali"),
  },
  {
    name: "autofillStatus",
    command: "autofill_status",
    args: TIDAK,
    run: (client) => client.autofillStatus(),
  },
  {
    name: "openAutofillSettings",
    command: "autofill_open_settings",
    args: TIDAK,
    run: (client) => client.openAutofillSettings(),
  },
  {
    name: "setNativeLanguage",
    command: "native_set_language",
    args: { language: "en" },
    run: (client) => client.setNativeLanguage("en"),
  },
  {
    name: "importPreview",
    command: "import_preview",
    args: { language: "en" },
    run: (client) => client.importPreview("en"),
  },
  {
    name: "importApply",
    command: "import_apply",
    args: { token: "tok-1", masterPassword: "kata sandi induk" },
    run: (client) => client.importApply("tok-1", "kata sandi induk"),
  },
  {
    name: "importCancel",
    command: "import_cancel",
    args: { token: "tok-1" },
    run: (client) => client.importCancel("tok-1"),
  },
  {
    name: "exportBackup",
    command: "vault_export_backup",
    args: {
      masterPassword: "kata sandi induk",
      fileName: "kuroveil-cadangan-20261229.json",
      language: "en",
    },
    run: (client) =>
      client.exportBackup(
        "kata sandi induk",
        "kuroveil-cadangan-20261229.json",
        "en",
      ),
  },
  {
    name: "pickBackup",
    command: "vault_pick_backup",
    args: { language: "en" },
    run: (client) => client.pickBackup("en"),
  },
  {
    name: "verifyBackup",
    command: "vault_verify_backup",
    args: { backupJson: "{}", masterPassword: "kata sandi induk" },
    run: (client) => client.verifyBackup("{}", "kata sandi induk"),
  },
  {
    name: "restoreBackup",
    command: "vault_restore_backup",
    args: {
      backupJson: "{}",
      masterPassword: "kata sandi induk",
      mode: "merge",
    },
    run: (client) => client.restoreBackup("{}", "kata sandi induk", "merge"),
  },
];

describe("createTauriApi", () => {
  it("memetakan 42 metode ke nama perintah dan argumen camelCase", async () => {
    expect(callCases).toHaveLength(42);
    expect(new Set(callCases.map((c) => c.name)).size).toBe(42);

    for (const testCase of callCases) {
      const { fakeInvoke, tauri } = fakeTauri();
      const result = await testCase.run(tauri);
      expect(result, testCase.name).toBeUndefined();
      expect(fakeInvoke, testCase.name).toHaveBeenCalledTimes(1);
      if (testCase.args === undefined) {
        expect(fakeInvoke, testCase.name).toHaveBeenCalledWith(testCase.command);
      } else {
        expect(fakeInvoke, testCase.name).toHaveBeenCalledWith(
          testCase.command,
          testCase.args,
        );
      }
    }
  });

  it("meneruskan filter dan urutan yang dipilih", async () => {
    const { fakeInvoke, tauri } = fakeTauri();

    await tauri.listEntries("favorite", "updatedDesc");
    expect(fakeInvoke).toHaveBeenLastCalledWith("entries_list", {
      filter: "favorite",
      sort: "updatedDesc",
    });

    await tauri.searchEntries("bank", "favorite", "titleDesc");
    expect(fakeInvoke).toHaveBeenLastCalledWith("entries_search", {
      query: "bank",
      filter: "favorite",
      sort: "titleDesc",
    });
  });

  it("meneruskan filter tag apa adanya", async () => {
    const { fakeInvoke, tauri } = fakeTauri();

    await tauri.listEntries({ tag: "kerja" }, "titleAsc");
    expect(fakeInvoke).toHaveBeenLastCalledWith("entries_list", {
      filter: { tag: "kerja" },
      sort: "titleAsc",
    });

    await tauri.searchEntries("bank", { tag: "kerja" }, "titleDesc");
    expect(fakeInvoke).toHaveBeenLastCalledWith("entries_search", {
      query: "bank",
      filter: { tag: "kerja" },
      sort: "titleDesc",
    });
  });

  it("meneruskan input kartu apa adanya", async () => {
    const { fakeInvoke, tauri } = fakeTauri();
    const cardInput: EntryInput = {
      ...sampleInput,
      kind: "card",
      username: "",
      password: "",
      totp: { action: "remove" },
      tags: [],
      card: sampleCard,
    };

    await tauri.saveEntry(cardInput);
    expect(fakeInvoke).toHaveBeenCalledWith("entry_save", { input: cardInput });
  });

  it("tidak lagi mengekspos copyPassword", () => {
    const { tauri } = fakeTauri();
    expect("copyPassword" in tauri).toBe(false);
    expect(Object.keys(tauri)).not.toContain("copyPassword");
    expectTypeOf<VaultApi>().not.toHaveProperty("copyPassword");
  });

  it("syncStatus mengembalikan status nonaktif dan method sync lain menolak UNSUPPORTED", async () => {
    const { fakeInvoke, tauri } = fakeTauri();

    await expect(tauri.syncStatus()).resolves.toEqual({
      active: false,
      revision: null,
      dirty: false,
      lastSyncedAt: null,
      pendingKey: false,
      needsWrapChoice: false,
    });
    for (const callSync of [
      () => tauri.syncConnectCode("sandi"),
      () => tauri.syncEnable("sandi"),
      () => tauri.syncNow(),
      () => tauri.syncJoin("KV1.a.b"),
      () => tauri.syncRotate("sandi"),
      () => tauri.syncReconnect("KV1.a.b", "sandi"),
      () => tauri.syncDetachLocal(),
      () => tauri.syncDisable("sandi"),
      () => tauri.syncSubmitPassword("sandi"),
      () => tauri.syncSubmitWrapChoice("local"),
      () => tauri.syncCancel(),
    ]) {
      await expect(callSync()).rejects.toMatchObject({ code: "UNSUPPORTED" });
    }
    expect(fakeInvoke).not.toHaveBeenCalled();
  });

  it("meneruskan nilai hasil invoke apa adanya", async () => {
    const fakeInvoke = vi.fn(async (cmd: string) => {
      if (cmd === "vault_status") {
        return { hasVault: true, unlocked: true, biometricUnlock: false };
      }
      if (cmd === "entry_reveal") return "rahasia";
      if (cmd === "entries_list") return [];
      if (cmd === "entry_totp") return { code: "123456", secondsRemaining: 17 };
      if (cmd === "entry_history") {
        return [{ password: "lama", replacedAt: 1_700_000_000_000 }];
      }
      if (cmd === "parse_otpauth") {
        return {
          secret: "JBSWY3DPEHPK3PXP",
          algorithm: "SHA256",
          digits: 8,
          period: 30,
        };
      }
      if (cmd === "autofill_status") return { available: true, enabled: true };
      if (cmd === "import_preview") {
        return {
          token: "tok",
          totalRows: 3,
          importable: 2,
          duplicates: 1,
          skipped: 0,
          totpSkipped: 0,
        };
      }
      if (cmd === "import_apply") return { imported: 2, skippedDuplicates: 1 };
      if (cmd === "vault_verify_backup") {
        return { entries: 4, schema: 2, sameVault: true };
      }
      if (cmd === "vault_health") {
        return { total: 3, weak: [], reused: [], stale: [], no2fa: [] };
      }
      return undefined;
    });
    const tauri = createTauriApi(fakeInvoke as unknown as InvokeFn);

    await expect(tauri.status()).resolves.toEqual({
      hasVault: true,
      unlocked: true,
      biometricUnlock: false,
    });
    await expect(tauri.reveal("a", "password")).resolves.toBe("rahasia");
    await expect(tauri.listEntries()).resolves.toEqual([]);
    await expect(tauri.entryTotp("a")).resolves.toEqual({
      code: "123456",
      secondsRemaining: 17,
    });
    await expect(tauri.entryHistory("a")).resolves.toEqual([
      { password: "lama", replacedAt: 1_700_000_000_000 },
    ]);
    await expect(
      tauri.parseOtpauth("otpauth://totp/Bank:budi?secret=JBSWY3DPEHPK3PXP"),
    ).resolves.toEqual({
      secret: "JBSWY3DPEHPK3PXP",
      algorithm: "SHA256",
      digits: 8,
      period: 30,
    });
    await expect(tauri.autofillStatus()).resolves.toEqual({
      available: true,
      enabled: true,
    });
    await expect(tauri.importPreview("en")).resolves.toEqual({
      token: "tok",
      totalRows: 3,
      importable: 2,
      duplicates: 1,
      skipped: 0,
      totpSkipped: 0,
    });
    await expect(tauri.importApply("tok", "sandi")).resolves.toEqual({
      imported: 2,
      skippedDuplicates: 1,
    });
    await expect(tauri.verifyBackup("{}", "sandi")).resolves.toEqual({
      entries: 4,
      schema: 2,
      sameVault: true,
    });
    await expect(tauri.healthReport()).resolves.toEqual({
      total: 3,
      weak: [],
      reused: [],
      stale: [],
      no2fa: [],
    });
  });

  it("mengembalikan RestoreOutcome untuk mode replace dan merge", async () => {
    const { fakeInvoke, tauri } = fakeTauri();
    const status = {
      hasVault: true,
      unlocked: true,
      biometricUnlock: false,
    };

    fakeInvoke.mockResolvedValueOnce({ mode: "replace", status });
    await expect(
      tauri.restoreBackup("{}", "sandi", "replace"),
    ).resolves.toEqual({ mode: "replace", status });
    expect(fakeInvoke).toHaveBeenLastCalledWith("vault_restore_backup", {
      backupJson: "{}",
      masterPassword: "sandi",
      mode: "replace",
    });

    fakeInvoke.mockResolvedValueOnce({
      mode: "merge",
      added: 2,
      updated: 1,
      unchanged: 3,
      removed: 4,
    });
    await expect(
      tauri.restoreBackup("{}", "sandi", "merge"),
    ).resolves.toEqual({
      mode: "merge",
      added: 2,
      updated: 1,
      unchanged: 3,
      removed: 4,
    });
    expect(fakeInvoke).toHaveBeenLastCalledWith("vault_restore_backup", {
      backupJson: "{}",
      masterPassword: "sandi",
      mode: "merge",
    });
  });

  it("melaporkan kapabilitas platform Android", async () => {
    const { fakeInvoke, tauri } = fakeTauri();
    await expect(tauri.capabilities()).resolves.toEqual({
      biometric: true,
      autofill: true,
      nativeLanguage: true,
      sync: false,
    });
    expect(fakeInvoke).not.toHaveBeenCalled();
  });

  it("lifecycle mengembalikan null tanpa perintah native", async () => {
    const { fakeInvoke, tauri } = fakeTauri();
    await expect(tauri.lifecycle(true)).resolves.toBeNull();
    await expect(tauri.lifecycle(false)).resolves.toBeNull();
    expect(fakeInvoke).not.toHaveBeenCalled();
  });

  it("membungkus penolakan menjadi ApiError dengan kode dan pesan dari Rust", async () => {
    const { fakeInvoke, tauri } = fakeTauri();
    fakeInvoke.mockRejectedValueOnce({
      code: "VERIFICATION_REQUIRED",
      message: "Verifikasi sidik jari diperlukan.",
    });

    const error = await tauri.reveal("entri-1", "password").catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toBeInstanceOf(Error);
    expect(error.code).toBe("VERIFICATION_REQUIRED");
    expect(error.message).toBe("Verifikasi sidik jari diperlukan.");
    expect(error.retryAfterSeconds).toBeNull();
  });

  it("membawa retryAfterSeconds dari penolakan TOO_MANY_ATTEMPTS", async () => {
    const { fakeInvoke, tauri } = fakeTauri();
    fakeInvoke.mockRejectedValueOnce({
      code: "TOO_MANY_ATTEMPTS",
      message: "Terlalu banyak percobaan. Coba lagi dalam 8 detik.",
      retryAfterSeconds: 8,
    });

    const error = await tauri.unlock("sandi").catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe("TOO_MANY_ATTEMPTS");
    expect(error.retryAfterSeconds).toBe(8);
  });

  it("membungkus penolakan Error menjadi UNKNOWN dengan pesan aslinya", async () => {
    const { fakeInvoke, tauri } = fakeTauri();
    fakeInvoke.mockRejectedValueOnce(new Error("x"));

    const error = await tauri.lock().catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe("UNKNOWN");
    expect(error.message).toBe("x");
  });

  it("membungkus penolakan aneh menjadi UNKNOWN dengan pesan generik", async () => {
    const { fakeInvoke, tauri } = fakeTauri();
    fakeInvoke.mockRejectedValueOnce("aneh");

    const error = await tauri.status().catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe("UNKNOWN");
    expect(error.message).toBe("Terjadi kesalahan internal.");
  });

  it("semua 42 metode membungkus penolakan menjadi ApiError", async () => {
    for (const testCase of callCases) {
      const { fakeInvoke, tauri } = fakeTauri();
      fakeInvoke.mockRejectedValueOnce({
        code: "LOCKED",
        message: "Brankas terkunci.",
      });
      const error = (await testCase.run(tauri).catch((e) => e)) as ApiError;
      expect(error, testCase.name).toBeInstanceOf(ApiError);
      expect(error.code, testCase.name).toBe("LOCKED");
      expect(error.message, testCase.name).toBe("Brankas terkunci.");
    }
  });
});

describe("normalizeError", () => {
  it("memetakan objek dengan kode dikenal apa adanya", () => {
    const error = normalizeError({
      code: "ENTRY_NOT_FOUND",
      message: "Entri tidak ditemukan.",
    });
    expect(error).toBeInstanceOf(ApiError);
    expect(error.name).toBe("ApiError");
    expect(error.code).toBe("ENTRY_NOT_FOUND");
    expect(error.message).toBe("Entri tidak ditemukan.");
    expect(error.retryAfterSeconds).toBeNull();
  });

  it("menerima kode baru untuk cadangan dan jeda percobaan", () => {
    for (const code of [
      "INVALID_BACKUP",
      "TOO_MANY_ATTEMPTS",
      "BACKUP_WRITE_FAILED",
      "BACKUP_TARGET_NOT_EMPTY",
      "BACKUP_READ_FAILED",
    ] as const) {
      const error = normalizeError({ code, message: "pesan" });
      expect(error.code).toBe(code);
    }
  });

  it("menerima kode galat web W1", () => {
    for (const code of ["UNSUPPORTED", "STORAGE_CONFLICT"] as const) {
      const error = normalizeError({ code, message: "pesan" });
      expect(error.code).toBe(code);
    }
  });

  it("menerima kode galat impor, buka situs, dan isi otomatis", () => {
    for (const code of [
      "IMPORT_READ_FAILED",
      "IMPORT_TOO_LARGE",
      "IMPORT_UNSUPPORTED",
      "IMPORT_EMPTY",
      "IMPORT_SESSION_EXPIRED",
      "SITE_OPEN_FAILED",
      "AUTOFILL_SETTINGS_FAILED",
    ] as const) {
      const error = normalizeError({ code, message: "pesan" });
      expect(error.code).toBe(code);
    }
  });

  it("membulatkan retryAfterSeconds ke atas dan menolak nilai tidak sah", () => {
    expect(
      normalizeError({ code: "TOO_MANY_ATTEMPTS", message: "m", retryAfterSeconds: 4 })
        .retryAfterSeconds,
    ).toBe(4);
    expect(
      normalizeError({
        code: "TOO_MANY_ATTEMPTS",
        message: "m",
        retryAfterSeconds: 2.1,
      }).retryAfterSeconds,
    ).toBe(3);
    for (const value of [0, -3, Number.NaN, Number.POSITIVE_INFINITY, "5", null]) {
      expect(
        normalizeError({
          code: "TOO_MANY_ATTEMPTS",
          message: "m",
          retryAfterSeconds: value,
        }).retryAfterSeconds,
      ).toBeNull();
    }
  });

  it("mengabaikan retryAfterSeconds untuk kode selain TOO_MANY_ATTEMPTS", () => {
    const error = normalizeError({
      code: "LOCKED",
      message: "Brankas terkunci.",
      retryAfterSeconds: 5,
    });
    expect(error.code).toBe("LOCKED");
    expect(error.retryAfterSeconds).toBeNull();
  });

  it("memetakan Error menjadi UNKNOWN dengan pesan aslinya", () => {
    const error = normalizeError(new Error("rusak"));
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe("UNKNOWN");
    expect(error.message).toBe("rusak");
  });

  it("memetakan nilai lain menjadi UNKNOWN dengan pesan generik", () => {
    for (const value of [
      "aneh",
      42,
      null,
      undefined,
      {},
      { code: "TIDAK_DIKENAL", message: "pesan asing" },
      { code: "LOCKED" },
      { code: "LOCKED", message: 123 },
    ]) {
      const error = normalizeError(value);
      expect(error).toBeInstanceOf(ApiError);
      expect(error.code).toBe("UNKNOWN");
      expect(error.message).toBe("Terjadi kesalahan internal.");
    }
  });
});

describe("konstanta", () => {
  it("nilai waktu tampilan sesuai design doc", () => {
    expect(REVEAL_VISIBLE_MS).toBe(30_000);
    expect(SESSION_POLL_MS).toBe(2_000);
    expect(TOUCH_THROTTLE_MS).toBe(5_000);
    expect(TOAST_MS).toBe(3_000);
    expect(SEARCH_DEBOUNCE_MS).toBe(120);
  });

  it("batas cermin sama dengan vault-core", () => {
    expect(MASTER_PASSWORD_MIN_LEN).toBe(12);
    expect(MASTER_PASSWORD_MAX_LEN).toBe(1024);
    expect(PASSWORD_LEN_MIN).toBe(12);
    expect(PASSWORD_LEN_MAX).toBe(128);
    expect(PASSPHRASE_WORDS_MIN).toBe(4);
    expect(PASSPHRASE_WORDS_MAX).toBe(12);
    expect(TITLE_MAX_LEN).toBe(120);
    expect(USERNAME_MAX_LEN).toBe(200);
    expect(PASSWORD_MAX_LEN).toBe(512);
    expect(NOTES_MAX_LEN).toBe(10_000);
  });

  it("pilihan kunci otomatis dan TOTP sama dengan vault-core", () => {
    expect([...IDLE_LOCK_CHOICES_MS]).toEqual([
      30_000, 60_000, 120_000, 300_000, 900_000,
    ]);
    expect([...BACKGROUND_GRACE_CHOICES_MS]).toEqual([
      15_000, 30_000, 60_000, 300_000,
    ]);
    expect(DEFAULT_IDLE_LOCK_MS).toBe(120_000);
    expect(DEFAULT_BACKGROUND_GRACE_MS).toBe(30_000);
    expect([...TOTP_ALGORITHMS]).toEqual(["SHA1", "SHA256", "SHA512"]);
    expect([...TOTP_DIGITS]).toEqual([6, 8]);
    expect(TOTP_PERIOD_SECONDS).toBe(30);
    expect(DEFAULT_TOTP_ALGORITHM).toBe("SHA1");
    expect(DEFAULT_TOTP_DIGITS).toBe(6);
    expect(TOTP_SECRET_MIN_BYTES).toBe(10);
    expect(TOTP_SECRET_MAX_BYTES).toBe(80);
  });

  it("batas tag, kartu, dan riwayat sama dengan vault-core", () => {
    expect(TAG_MAX_COUNT).toBe(10);
    expect(TAG_MAX_CHARS).toBe(24);
    expect(CARD_HOLDER_MAX_LEN).toBe(120);
    expect(CARD_NUMBER_MIN_DIGITS).toBe(12);
    expect(CARD_NUMBER_MAX_DIGITS).toBe(19);
    expect(CARD_SECURITY_CODE_MIN_DIGITS).toBe(3);
    expect(CARD_SECURITY_CODE_MAX_DIGITS).toBe(4);
    expect(PASSWORD_HISTORY_MAX_ITEMS).toBe(5);
  });

  it("PASSWORD_DEFAULTS memakai panjang 20 dan semua kelas aktif", () => {
    expect(PASSWORD_DEFAULTS).toEqual({
      length: 20,
      lowercase: true,
      uppercase: true,
      digits: true,
      symbols: true,
    });
    expect(PASSWORD_DEFAULTS.length).toBe(20);
  });
});

describe("installApiMock", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("memasang spy untuk semua 56 metode dengan nilai default", async () => {
    const mock: ApiMock = installApiMock();
    const syncMethods = [
      "syncStatus",
      "syncConnectCode",
      "syncEnable",
      "syncNow",
      "syncJoin",
      "syncRotate",
      "syncReconnect",
      "syncDetachLocal",
      "syncDisable",
      "syncSubmitPassword",
      "syncSubmitWrapChoice",
      "syncCancel",
    ];
    expect(Object.keys(mock).sort()).toEqual(
      [
        ...callCases.map((c) => c.name),
        ...syncMethods,
        "capabilities",
        "lifecycle",
      ].sort(),
    );

    const statusDefault = {
      hasVault: false,
      unlocked: false,
      biometricUnlock: false,
    };
    const settingsDefault = { idleLockMs: 120_000, backgroundGraceMs: 30_000 };
    const metaDefault = {
      id: "mock-entry",
      kind: "login",
      title: "",
      username: "",
      hasNotes: false,
      url: "",
      favorite: false,
      hasTotp: false,
      tags: [],
      historyCount: 0,
      createdAt: null,
      updatedAt: null,
    };
    await expect(api.status()).resolves.toEqual(statusDefault);
    await expect(api.createVault("sandi")).resolves.toEqual(statusDefault);
    await expect(api.unlock("sandi")).resolves.toEqual({
      restoredFromBackup: false,
    });
    await expect(api.unlockBiometric()).resolves.toEqual({
      restoredFromBackup: false,
    });
    await expect(api.lock()).resolves.toBeUndefined();
    await expect(api.enableBiometricUnlock()).resolves.toBeUndefined();
    await expect(api.disableBiometricUnlock()).resolves.toBeUndefined();
    await expect(api.biometricAvailable()).resolves.toBe(true);
    await expect(api.checkSession()).resolves.toEqual(statusDefault);
    await expect(api.touchSession()).resolves.toEqual(statusDefault);
    await expect(api.verifyBiometric("a")).resolves.toBeUndefined();
    await expect(
      api.verifyMasterPassword("a", "sandi"),
    ).resolves.toBeUndefined();
    await expect(api.listEntries()).resolves.toEqual([]);
    await expect(api.searchEntries("bank")).resolves.toEqual([]);
    await expect(api.reveal("a", "password")).resolves.toBe("");
    await expect(api.copyUsername("a")).resolves.toBeUndefined();
    await expect(api.copySecret("a", "notes")).resolves.toBeUndefined();
    await expect(api.entryHistory("a")).resolves.toEqual([]);
    await expect(
      api.parseOtpauth("otpauth://totp/Bank:budi?secret=JBSWY3DPEHPK3PXP"),
    ).resolves.toEqual({
      secret: "",
      algorithm: "SHA1",
      digits: 6,
      period: 30,
    });
    await expect(api.openSite("a")).resolves.toBeUndefined();
    await expect(api.copyUrl("a")).resolves.toBeUndefined();
    await expect(api.saveEntry(sampleInput)).resolves.toEqual(metaDefault);
    await expect(api.setFavorite("a", true)).resolves.toEqual(metaDefault);
    await expect(api.deleteEntry("a")).resolves.toBeUndefined();
    await expect(api.generatePassword(sampleOptions)).resolves.toBe(
      "Aa1!Aa1!Aa1!Aa1!Aa1!",
    );
    await expect(api.generatePassphrase(6)).resolves.toBe(
      "kata-kata-enam-kata-acak-sekali",
    );
    await expect(api.copyGenerated("teks")).resolves.toBeUndefined();
    await expect(api.entryTotp("a")).resolves.toEqual({
      code: "000000",
      secondsRemaining: 30,
    });
    await expect(api.healthReport()).resolves.toEqual({
      total: 0,
      weak: [],
      reused: [],
      stale: [],
      no2fa: [],
    });
    await expect(api.lockSettings()).resolves.toEqual(settingsDefault);
    await expect(api.saveSettings(settingsDefault)).resolves.toEqual(
      settingsDefault,
    );
    await expect(
      api.changeMasterPassword("lama", "baru-sekali-12"),
    ).resolves.toBeUndefined();
    await expect(api.autofillStatus()).resolves.toEqual({
      available: false,
      enabled: false,
    });
    await expect(api.openAutofillSettings()).resolves.toBeUndefined();
    await expect(api.setNativeLanguage("en")).resolves.toBeUndefined();
    await expect(api.importPreview("en")).resolves.toBeNull();
    await expect(api.importApply("tok", "sandi")).resolves.toEqual({
      imported: 0,
      skippedDuplicates: 0,
    });
    await expect(api.importCancel("tok")).resolves.toBeUndefined();
    await expect(
      api.exportBackup("sandi", "cadangan.json", "en"),
    ).resolves.toBeNull();
    await expect(api.pickBackup("en")).resolves.toBeNull();
    await expect(api.verifyBackup("{}", "sandi")).resolves.toEqual({
      entries: 0,
      schema: 3,
      sameVault: false,
    });
    await expect(api.restoreBackup("{}", "sandi", "replace")).resolves.toEqual({
      mode: "replace",
      status: statusDefault,
    });
    const inactiveSyncStatus = {
      active: false,
      revision: null,
      dirty: false,
      lastSyncedAt: null,
      pendingKey: false,
      needsWrapChoice: false,
    };
    await expect(api.syncStatus()).resolves.toEqual(inactiveSyncStatus);
    for (const callSync of [
      () => api.syncConnectCode("sandi"),
      () => api.syncEnable("sandi"),
      () => api.syncNow(),
      () => api.syncJoin("KV1.a.b"),
      () => api.syncRotate("sandi"),
      () => api.syncReconnect("KV1.a.b", "sandi"),
      () => api.syncDetachLocal(),
      () => api.syncDisable("sandi"),
      () => api.syncSubmitPassword("sandi"),
      () => api.syncSubmitWrapChoice("local"),
      () => api.syncCancel(),
    ]) {
      await expect(callSync()).rejects.toMatchObject({ code: "UNSUPPORTED" });
    }
    await expect(api.capabilities()).resolves.toEqual({
      biometric: true,
      autofill: true,
      nativeLanguage: true,
      sync: false,
    });
    await expect(api.lifecycle(true)).resolves.toBeNull();
    await expect(api.lifecycle(false)).resolves.toBeNull();

    for (const testCase of callCases) {
      expect(mock[testCase.name], testCase.name).toBeDefined();
    }
    expect(mock.capabilities).toBeDefined();
    expect(mock.lifecycle).toBeDefined();
  });

  it("memakai override sebagai implementasi spy", async () => {
    const mock = installApiMock({
      status: async () => ({
        hasVault: true,
        unlocked: false,
        biometricUnlock: true,
      }),
      searchEntries: async (query) => [
        {
          id: "1",
          kind: "login",
          title: query,
          username: "",
          hasNotes: false,
          url: "",
          favorite: false,
          hasTotp: false,
          tags: [],
          historyCount: 0,
          createdAt: null,
          updatedAt: null,
        },
      ],
    });

    await expect(api.status()).resolves.toEqual({
      hasVault: true,
      unlocked: false,
      biometricUnlock: true,
    });
    await expect(api.searchEntries("bank")).resolves.toEqual([
      {
        id: "1",
        kind: "login",
        title: "bank",
        username: "",
        hasNotes: false,
        url: "",
        favorite: false,
        hasTotp: false,
        tags: [],
        historyCount: 0,
        createdAt: null,
        updatedAt: null,
      },
    ]);
    expect(mock.searchEntries).toHaveBeenCalledWith("bank");

    mock.status.mockResolvedValueOnce({
      hasVault: false,
      unlocked: true,
      biometricUnlock: false,
    });
    await expect(api.status()).resolves.toEqual({
      hasVault: false,
      unlocked: true,
      biometricUnlock: false,
    });
  });
});
