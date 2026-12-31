import { afterEach, describe, expect, it, vi } from "vitest";
import type { VaultWorkerRequest, VaultWorkerResponse } from "../worker/protocol";
import type { EntryInput } from "./types";
import { ApiError, normalizeError } from "./apiShared";
import {
  BACKUP_MAX_BYTES,
  IMPORT_MAX_BYTES,
  createWebApi,
  createWorkerClient,
  type ClipboardPort,
  type WorkerClient,
  type WorkerReply,
} from "./webApi";

type Handler = (args: unknown) => unknown | Promise<unknown>;

function makeClient(handlers: Record<string, Handler> = {}) {
  const request = vi.fn(
    async (method: string, args?: unknown): Promise<WorkerReply> => {
      const handler = handlers[method];
      const value = handler ? await handler(args) : null;
      return { value, clipboardClear: false };
    },
  );
  const client: WorkerClient = { request };
  return { client, request };
}

function makeClipboard(): {
  clipboard: ClipboardPort;
  writeText: ReturnType<typeof vi.fn>;
} {
  const writeText = vi.fn(async (_text: string) => {});
  const clipboard: ClipboardPort = {
    writeText,
    readText: vi.fn(async () => null),
  };
  return { clipboard, writeText };
}

function fakeFile(options: {
  size?: number;
  text?: () => Promise<string>;
  arrayBuffer?: () => Promise<ArrayBuffer>;
}): File {
  return {
    size: options.size ?? 0,
    text: options.text ?? (async () => ""),
    arrayBuffer: options.arrayBuffer ?? (async () => new ArrayBuffer(0)),
  } as unknown as File;
}

function captureUncaught<T>(promise: Promise<T>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error("Expected promise to reject");
    },
    (error: unknown) => error,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("createWebApi", () => {
  it("memetakan perintah ke nama RPC dan menambahkan biometricUnlock false", async () => {
    const { client, request } = makeClient({
      vault_status: () => ({ hasVault: true, unlocked: false }),
      housekeeping: () => ({ hasVault: true, unlocked: true }),
      session_touch: () => ({ hasVault: true, unlocked: true }),
      vault_create: () => ({ hasVault: true, unlocked: true }),
    });
    const { clipboard } = makeClipboard();
    const api = createWebApi(client, clipboard, async () => null);

    await expect(api.status()).resolves.toEqual({
      hasVault: true,
      unlocked: false,
      biometricUnlock: false,
    });
    await expect(api.checkSession()).resolves.toEqual({
      hasVault: true,
      unlocked: true,
      biometricUnlock: false,
    });
    await expect(api.touchSession()).resolves.toEqual({
      hasVault: true,
      unlocked: true,
      biometricUnlock: false,
    });
    await expect(api.createVault("sandi-induk-panjang")).resolves.toEqual({
      hasVault: true,
      unlocked: true,
      biometricUnlock: false,
    });

    expect(request.mock.calls.map(([method]) => method)).toEqual([
      "vault_status",
      "housekeeping",
      "session_touch",
      "vault_create",
    ]);
    expect(request).toHaveBeenNthCalledWith(4, "vault_create", {
      masterPassword: "sandi-induk-panjang",
    });
  });

  it("unlock hanya mengembalikan restoredFromBackup", async () => {
    const { client, request } = makeClient({
      vault_unlock: () => ({
        restoredFromBackup: true,
        restoreEnvelopeJson: "amplop",
      }),
    });
    const { clipboard } = makeClipboard();
    const api = createWebApi(client, clipboard, async () => null);

    await expect(api.unlock("sandi-induk-panjang")).resolves.toEqual({
      restoredFromBackup: true,
    });
    expect(request).toHaveBeenCalledWith("vault_unlock", {
      masterPassword: "sandi-induk-panjang",
    });
  });

  it("meminta penyimpanan persisten setelah createVault tanpa menggagalkan pembuatan", async () => {
    const persist = vi.fn(async () => {
      throw new Error("ditolak");
    });
    const original = Object.getOwnPropertyDescriptor(navigator, "storage");
    Object.defineProperty(navigator, "storage", {
      configurable: true,
      value: { persist },
    });
    try {
      const { client, request } = makeClient({
        vault_create: () => ({ hasVault: true, unlocked: true }),
      });
      const { clipboard } = makeClipboard();
      const api = createWebApi(client, clipboard, async () => null);

      await expect(api.createVault("sandi-induk-panjang")).resolves.toEqual({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      });
      expect(persist).toHaveBeenCalledTimes(1);
      expect(request).toHaveBeenCalledWith("vault_create", {
        masterPassword: "sandi-induk-panjang",
      });
    } finally {
      if (original) {
        Object.defineProperty(navigator, "storage", original);
      } else {
        delete (navigator as unknown as { storage?: unknown }).storage;
      }
    }
  });

  it("createVault tidak menunggu penyimpanan persisten yang menggantung", async () => {
    const persist = vi.fn(() => new Promise<boolean>(() => {}));
    const original = Object.getOwnPropertyDescriptor(navigator, "storage");
    Object.defineProperty(navigator, "storage", {
      configurable: true,
      value: { persist },
    });
    try {
      const { client } = makeClient({
        vault_create: () => ({ hasVault: true, unlocked: true }),
      });
      const { clipboard } = makeClipboard();
      const api = createWebApi(client, clipboard, async () => null);

      await expect(api.createVault("sandi-induk-panjang")).resolves.toEqual({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      });
      expect(persist).toHaveBeenCalledTimes(1);
    } finally {
      if (original) {
        Object.defineProperty(navigator, "storage", original);
      } else {
        delete (navigator as unknown as { storage?: unknown }).storage;
      }
    }
  });

  it("melaporkan kapabilitas web dengan sinkronisasi aktif", async () => {
    const { client } = makeClient();
    const { clipboard } = makeClipboard();
    const api = createWebApi(client, clipboard, async () => null);

    await expect(api.capabilities()).resolves.toEqual({
      biometric: false,
      autofill: false,
      nativeLanguage: false,
      sync: true,
    });
  });

  it("checkSession memakai housekeeping agar jatuh tempo klip ditegakkan", async () => {
    const { client, request } = makeClient({
      housekeeping: () => ({ hasVault: true, unlocked: true }),
    });
    const { clipboard } = makeClipboard();
    const api = createWebApi(client, clipboard, async () => null);

    await expect(api.checkSession()).resolves.toEqual({
      hasVault: true,
      unlocked: true,
      biometricUnlock: false,
    });
    expect(request).toHaveBeenCalledWith("housekeeping");
    expect(request).not.toHaveBeenCalledWith("session_check");
  });

  it("respons clipboardClear memanggil handleClearRequest pada jalur call", async () => {
    const request = vi.fn(async (_method: string) => ({
      value: { hasVault: true, unlocked: false },
      clipboardClear: true,
    }));
    const handleClearRequest = vi.fn(async () => {});
    const clipboard: ClipboardPort = {
      writeText: vi.fn(async () => {}),
      readText: vi.fn(async () => null),
      handleClearRequest,
    };
    const api = createWebApi({ request }, clipboard, async () => null);

    await expect(api.lock()).resolves.toBeUndefined();

    expect(handleClearRequest).toHaveBeenCalledTimes(1);
  });

  it("respons clipboardClear saat salin memicu pembersihan sebelum menulis rahasia baru", async () => {
    const order: string[] = [];
    const request = vi.fn(async (method: string) => {
      order.push(`request:${method}`);
      return {
        value: method === "entry_copy_secret" ? "rahasia123" : null,
        clipboardClear: true,
      };
    });
    const writeText = vi.fn(async (text: string) => {
      order.push(`write:${text}`);
    });
    const handleClearRequest = vi.fn(() => {
      order.push("clear");
    });
    const clipboard: ClipboardPort = {
      writeText,
      readText: vi.fn(async () => null),
      handleClearRequest,
    };
    const api = createWebApi({ request }, clipboard, async () => null);

    await expect(api.copySecret("entri-1", "password")).resolves.toBeUndefined();

    expect(handleClearRequest).toHaveBeenCalledTimes(2);
    expect(order).toEqual([
      "request:entry_copy_secret",
      "clear",
      "write:rahasia123",
      "request:confirm_clipboard_write",
      "clear",
    ]);
  });

  it("kegagalan handleClearRequest tidak mengganggu permintaan", async () => {
    const request = vi.fn(async () => ({
      value: { hasVault: true, unlocked: true },
      clipboardClear: true,
    }));
    const rejecting: ClipboardPort = {
      writeText: vi.fn(async () => {}),
      readText: vi.fn(async () => null),
      handleClearRequest: vi.fn(async () => {
        throw new Error("gagal");
      }),
    };
    const throwing: ClipboardPort = {
      writeText: vi.fn(async () => {}),
      readText: vi.fn(async () => null),
      handleClearRequest: vi.fn(() => {
        throw new Error("sinkron");
      }),
    };

    const apiRejecting = createWebApi({ request }, rejecting, async () => null);
    await expect(apiRejecting.checkSession()).resolves.toEqual({
      hasVault: true,
      unlocked: true,
      biometricUnlock: false,
    });
    await Promise.resolve();

    const apiThrowing = createWebApi({ request }, throwing, async () => null);
    await expect(apiThrowing.checkSession()).resolves.toEqual({
      hasVault: true,
      unlocked: true,
      biometricUnlock: false,
    });
    expect(rejecting.handleClearRequest).toHaveBeenCalledTimes(1);
    expect(throwing.handleClearRequest).toHaveBeenCalledTimes(1);
  });

  it("salin sukses memanggil confirm_clipboard_write setelah writeText", async () => {
    const order: string[] = [];
    const request = vi.fn(async (method: string, _args?: unknown) => {
      order.push(method);
      return {
        value: method === "entry_copy_secret" ? "rahasia123" : null,
        clipboardClear: method === "entry_copy_secret",
      };
    });
    const writeText = vi.fn(async (text: string) => {
      order.push(`write:${text}`);
    });
    const clipboard: ClipboardPort = {
      writeText,
      readText: vi.fn(async () => null),
    };
    const api = createWebApi({ request }, clipboard, async () => null);

    await expect(api.copySecret("entri-1", "password")).resolves.toBeUndefined();

    expect(order).toEqual([
      "entry_copy_secret",
      "write:rahasia123",
      "confirm_clipboard_write",
    ]);
    expect(request).toHaveBeenNthCalledWith(1, "entry_copy_secret", {
      entryId: "entri-1",
      field: "password",
    });
    expect(request).toHaveBeenNthCalledWith(2, "confirm_clipboard_write", {});
  });

  it("salin nama pengguna, URL, dan teks buatan memakai perintah yang benar", async () => {
    const cases: Array<{
      label: string;
      method: string;
      args: Record<string, unknown>;
      secret: string;
      run: (api: ReturnType<typeof createWebApi>) => Promise<void>;
    }> = [
      {
        label: "username",
        method: "entry_copy_username",
        args: { entryId: "entri-1" },
        secret: "budi",
        run: (api) => api.copyUsername("entri-1"),
      },
      {
        label: "url",
        method: "entry_copy_url",
        args: { entryId: "entri-1" },
        secret: "https://bank.contoh.id",
        run: (api) => api.copyUrl("entri-1"),
      },
      {
        label: "generated",
        method: "generator_copy",
        args: { text: "teks-buatan" },
        secret: "teks-buatan",
        run: (api) => api.copyGenerated("teks-buatan"),
      },
    ];

    for (const testCase of cases) {
      const secret = testCase.secret;
      const request = vi.fn(async (method: string) => ({
        value: method === testCase.method ? secret : null,
        clipboardClear: false,
      }));
      const writeText = vi.fn(async (_text: string) => {});
      const clipboard: ClipboardPort = {
        writeText,
        readText: vi.fn(async () => null),
      };
      const api = createWebApi({ request }, clipboard, async () => null);

      await testCase.run(api);

      expect(request, testCase.label).toHaveBeenNthCalledWith(
        1,
        testCase.method,
        testCase.args,
      );
      expect(writeText, testCase.label).toHaveBeenCalledWith(secret);
      expect(request, testCase.label).toHaveBeenNthCalledWith(
        2,
        "confirm_clipboard_write",
        {},
      );
    }
  });

  it("salin gagal mengembalikan CLIPBOARD_FAILED tanpa confirm", async () => {
    const { client, request } = makeClient({
      entry_copy_secret: () => "rahasia123",
    });
    const writeText = vi.fn(async () => {
      throw new Error("izin ditolak");
    });
    const clipboard: ClipboardPort = {
      writeText,
      readText: vi.fn(async () => null),
    };
    const api = createWebApi(client, clipboard, async () => null);

    const error = await captureUncaught(api.copySecret("entri-1", "password"));

    expect(error).toBeInstanceOf(ApiError);
    expect(normalizeError(error).code).toBe("CLIPBOARD_FAILED");
    expect(normalizeError(error).message).toBe(
      "Gagal menulis ke papan klip.",
    );
    expect(writeText).toHaveBeenCalledWith("rahasia123");
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).not.toHaveBeenCalledWith(
      "confirm_clipboard_write",
      expect.anything(),
    );
  });

  it("salin meneruskan galat Worker tanpa memanggil clipboard", async () => {
    const request = vi.fn(async () => {
      throw { code: "LOCKED", message: "Brankas terkunci." };
    });
    const writeText = vi.fn(async () => {});
    const clipboard: ClipboardPort = {
      writeText,
      readText: vi.fn(async () => null),
    };
    const api = createWebApi({ request }, clipboard, async () => null);

    const error = await captureUncaught(api.copyUsername("entri-1"));

    expect(error).toBeInstanceOf(ApiError);
    expect(normalizeError(error).code).toBe("LOCKED");
    expect(writeText).not.toHaveBeenCalled();
  });

  it("balasan galat dengan clipboardClear memicu pembersihan pada jalur call", async () => {
    const request = vi.fn(async () => {
      throw {
        code: "LOCKED",
        message: "Brankas terkunci.",
        clipboardClear: true,
      };
    });
    const handleClearRequest = vi.fn(async () => {});
    const clipboard: ClipboardPort = {
      writeText: vi.fn(async () => {}),
      readText: vi.fn(async () => null),
      handleClearRequest,
    };
    const api = createWebApi({ request }, clipboard, async () => null);

    const error = await captureUncaught(api.lock());

    expect(error).toBeInstanceOf(ApiError);
    expect(normalizeError(error).code).toBe("LOCKED");
    expect(handleClearRequest).toHaveBeenCalledTimes(1);
  });

  it("balasan galat dengan clipboardClear memicu pembersihan sebelum salin ditolak", async () => {
    const request = vi.fn(async () => {
      throw {
        code: "LOCKED",
        message: "Brankas terkunci.",
        clipboardClear: true,
      };
    });
    const writeText = vi.fn(async () => {});
    const handleClearRequest = vi.fn(async () => {});
    const clipboard: ClipboardPort = {
      writeText,
      readText: vi.fn(async () => null),
      handleClearRequest,
    };
    const api = createWebApi({ request }, clipboard, async () => null);

    const error = await captureUncaught(api.copySecret("entri-1", "password"));

    expect(error).toBeInstanceOf(ApiError);
    expect(normalizeError(error).code).toBe("LOCKED");
    expect(handleClearRequest).toHaveBeenCalledTimes(1);
    expect(writeText).not.toHaveBeenCalled();
  });

  it("berkas impor lebih dari 4 MiB ditolak sebelum dikirim ke Worker", async () => {
    const arrayBuffer = vi.fn(async () => new ArrayBuffer(0));
    const pickFile = vi.fn(async () =>
      fakeFile({ size: IMPORT_MAX_BYTES + 1, arrayBuffer }),
    );
    const { client, request } = makeClient();
    const { clipboard } = makeClipboard();
    const api = createWebApi(client, clipboard, pickFile);

    const error = await captureUncaught(api.importPreview("id"));

    expect(error).toBeInstanceOf(ApiError);
    expect(normalizeError(error).code).toBe("IMPORT_TOO_LARGE");
    expect(pickFile).toHaveBeenCalledWith(".csv,.json,.txt");
    expect(arrayBuffer).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it("pickFile null membuat importPreview dan pickBackup mengembalikan null", async () => {
    const pickFile = vi.fn(async () => null);
    const { client, request } = makeClient();
    const { clipboard } = makeClipboard();
    const api = createWebApi(client, clipboard, pickFile);

    await expect(api.importPreview("id")).resolves.toBeNull();
    await expect(api.pickBackup("id")).resolves.toBeNull();

    expect(pickFile).toHaveBeenNthCalledWith(1, ".csv,.json,.txt");
    expect(pickFile).toHaveBeenNthCalledWith(2, ".json,application/json");
    expect(request).not.toHaveBeenCalled();
  });

  it("pickBackup dengan berkas lebih dari 4 MiB ditolak INVALID_BACKUP tanpa Worker", async () => {
    const text = vi.fn(async () => "{}");
    const pickFile = vi.fn(async () =>
      fakeFile({ size: BACKUP_MAX_BYTES + 1, text }),
    );
    const { client, request } = makeClient();
    const { clipboard } = makeClipboard();
    const api = createWebApi(client, clipboard, pickFile);

    const error = await captureUncaught(api.pickBackup("en"));

    expect(error).toBeInstanceOf(ApiError);
    expect(normalizeError(error).code).toBe("INVALID_BACKUP");
    expect(text).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it("pickBackup membaca teks berkas yang valid", async () => {
    const text = vi.fn(async () => '{"versi":3}');
    const pickFile = vi.fn(async () =>
      fakeFile({ size: BACKUP_MAX_BYTES, text }),
    );
    const { client } = makeClient();
    const { clipboard } = makeClipboard();
    const api = createWebApi(client, clipboard, pickFile);

    await expect(api.pickBackup("en")).resolves.toBe('{"versi":3}');
    expect(text).toHaveBeenCalledTimes(1);
  });

  it("importPreview mengirim bytesBase64 ke RPC tanpa bahasa", async () => {
    const bytes = new TextEncoder().encode("a,b\n1,2\n");
    const arrayBuffer = vi.fn(async () => bytes.buffer as ArrayBuffer);
    const pickFile = vi.fn(async () =>
      fakeFile({ size: bytes.byteLength, arrayBuffer }),
    );
    const preview = {
      token: "tok-1",
      totalRows: 1,
      importable: 1,
      duplicates: 0,
      skipped: 0,
      totpSkipped: 0,
    };
    const { client, request } = makeClient({
      import_preview: () => preview,
    });
    const { clipboard } = makeClipboard();
    const api = createWebApi(client, clipboard, pickFile);

    await expect(api.importPreview("en")).resolves.toEqual(preview);
    const expected = btoa("a,b\n1,2\n");
    expect(request).toHaveBeenCalledWith("import_preview", {
      bytesBase64: expected,
    });
  });

  it("importPreview menyandikan berkas besar bertahap tanpa meluap", async () => {
    const bytes = new Uint8Array(40_000).fill(97);
    const arrayBuffer = vi.fn(async () => bytes.buffer as ArrayBuffer);
    const pickFile = vi.fn(async () =>
      fakeFile({ size: bytes.length, arrayBuffer }),
    );
    const { client, request } = makeClient({
      import_preview: () => ({
        token: "t",
        totalRows: 0,
        importable: 0,
        duplicates: 0,
        skipped: 0,
        totpSkipped: 0,
      }),
    });
    const { clipboard } = makeClipboard();
    const api = createWebApi(client, clipboard, pickFile);

    await api.importPreview("id");

    const args = request.mock.calls[0]?.[1] as { bytesBase64: string };
    const decoded = atob(args.bytesBase64);
    expect(decoded.length).toBe(bytes.length);
    expect(decoded.charCodeAt(0)).toBe(97);
    expect(decoded.charCodeAt(decoded.length - 1)).toBe(97);
  });

  it("metode Android mengembalikan UNSUPPORTED tanpa panggilan Worker", async () => {
    const { client, request } = makeClient();
    const { clipboard } = makeClipboard();
    const api = createWebApi(client, clipboard, async () => null);

    const calls: Array<[string, () => Promise<unknown>]> = [
      ["unlockBiometric", () => api.unlockBiometric()],
      ["enableBiometricUnlock", () => api.enableBiometricUnlock()],
      ["disableBiometricUnlock", () => api.disableBiometricUnlock()],
      ["verifyBiometric", () => api.verifyBiometric("entri-1")],
      ["autofillStatus", () => api.autofillStatus()],
      ["openAutofillSettings", () => api.openAutofillSettings()],
      ["setNativeLanguage", () => api.setNativeLanguage("en")],
    ];

    for (const [label, run] of calls) {
      const error = await captureUncaught(run());
      expect(error, label).toBeInstanceOf(ApiError);
      expect(normalizeError(error).code, label).toBe("UNSUPPORTED");
      expect(normalizeError(error).message, label).toBe(
        "Fitur ini hanya tersedia di aplikasi Android.",
      );
    }
    await expect(api.biometricAvailable()).resolves.toBe(false);
    expect(request).not.toHaveBeenCalled();
  });

  it("respons error Worker dilempar sebagai ApiError dengan kode asli", async () => {
    const client: WorkerClient = {
      request: vi.fn(async () => {
        throw { code: "LOCKED", message: "Brankas terkunci." };
      }),
    };
    const { clipboard } = makeClipboard();
    const api = createWebApi(client, clipboard, async () => null);

    const error = await captureUncaught(api.listEntries());

    expect(error).toBeInstanceOf(ApiError);
    expect(normalizeError(error).code).toBe("LOCKED");
    expect(normalizeError(error).message).toBe("Brankas terkunci.");
  });

  it("memetakan perintah baca dan tulis ke RPC dengan argumen seperti Tauri", async () => {
    const meta = {
      id: "entri-1",
      kind: "login",
      title: "Bank",
      username: "budi",
      hasNotes: false,
      url: "",
      favorite: false,
      hasTotp: false,
      tags: [],
      historyCount: 0,
      createdAt: null,
      updatedAt: null,
    };
    const input: EntryInput = {
      id: null,
      kind: "login",
      title: "Bank",
      username: "budi",
      password: "rahasia",
      notes: "",
      url: "",
      favorite: false,
      totp: { action: "keep" },
      tags: [],
      card: null,
    };
    const replies: Record<string, unknown> = {
      entries_list: [meta],
      entries_search: [meta],
      entry_reveal: "rahasia",
      entry_history: [],
      parse_otpauth: {
        secret: "JBSWY3DPEHPK3PXP",
        algorithm: "SHA1",
        digits: 6,
        period: 30,
      },
      entry_open_site: "https://bank.contoh.id",
      entry_save: meta,
      entry_set_favorite: meta,
      generator_password: "Aa1!",
      generator_passphrase: "satu-dua",
      entry_totp: { code: "123456", secondsRemaining: 30 },
      vault_health: { total: 0, weak: [], reused: [], stale: [], no2fa: [] },
      vault_lock_settings: { idleLockMs: 60_000, backgroundGraceMs: 15_000 },
      vault_set_settings: { idleLockMs: 60_000, backgroundGraceMs: 15_000 },
      vault_verify_backup: { entries: 0, schema: 3, sameVault: false },
      import_apply: { imported: 1, skippedDuplicates: 0 },
    };
    const request = vi.fn(async (method: string) => ({
      value: replies[method] ?? null,
      clipboardClear: false,
    }));
    const { clipboard } = makeClipboard();
    const api = createWebApi({ request }, clipboard, async () => null);
    vi.spyOn(window, "open").mockReturnValue({
      opener: {} as Window,
      location: { replace: vi.fn() },
      close: vi.fn(),
    } as unknown as Window);

    await api.listEntries();
    expect(request).toHaveBeenLastCalledWith("entries_list", {
      filter: "all",
      sort: "titleAsc",
    });
    await api.listEntries("favorite", "updatedDesc");
    expect(request).toHaveBeenLastCalledWith("entries_list", {
      filter: "favorite",
      sort: "updatedDesc",
    });
    await api.searchEntries("bank");
    expect(request).toHaveBeenLastCalledWith("entries_search", {
      query: "bank",
      filter: "all",
      sort: "titleAsc",
    });
    await api.searchEntries("bank", { tag: "kerja" }, "titleDesc");
    expect(request).toHaveBeenLastCalledWith("entries_search", {
      query: "bank",
      filter: { tag: "kerja" },
      sort: "titleDesc",
    });
    await expect(api.reveal("entri-1", "notes")).resolves.toBe("rahasia");
    expect(request).toHaveBeenLastCalledWith("entry_reveal", {
      entryId: "entri-1",
      field: "notes",
    });
    await api.entryHistory("entri-1");
    expect(request).toHaveBeenLastCalledWith("entry_history", {
      entryId: "entri-1",
    });
    await api.parseOtpauth("otpauth://totp/Bank:budi?secret=JBSWY3DPEHPK3PXP");
    expect(request).toHaveBeenLastCalledWith("parse_otpauth", {
      uri: "otpauth://totp/Bank:budi?secret=JBSWY3DPEHPK3PXP",
    });
    await api.openSite("entri-1");
    expect(request).toHaveBeenLastCalledWith("entry_open_site", {
      entryId: "entri-1",
    });
    await api.saveEntry(input);
    expect(request).toHaveBeenLastCalledWith("entry_save", { input });
    await api.setFavorite("entri-1", true);
    expect(request).toHaveBeenLastCalledWith("entry_set_favorite", {
      entryId: "entri-1",
      favorite: true,
    });
    await api.deleteEntry("entri-1");
    expect(request).toHaveBeenLastCalledWith("entry_delete", {
      entryId: "entri-1",
    });
    await expect(
      api.generatePassword({
        length: 20,
        lowercase: true,
        uppercase: true,
        digits: true,
        symbols: true,
      }),
    ).resolves.toBe("Aa1!");
    expect(request).toHaveBeenLastCalledWith("generator_password", {
      options: {
        length: 20,
        lowercase: true,
        uppercase: true,
        digits: true,
        symbols: true,
      },
    });
    await expect(api.generatePassphrase(6)).resolves.toBe("satu-dua");
    expect(request).toHaveBeenLastCalledWith("generator_passphrase", {
      words: 6,
    });
    await expect(api.entryTotp("entri-1")).resolves.toEqual({
      code: "123456",
      secondsRemaining: 30,
    });
    expect(request).toHaveBeenLastCalledWith("entry_totp", {
      entryId: "entri-1",
    });
    await api.healthReport();
    expect(request).toHaveBeenLastCalledWith("vault_health");
    await api.lockSettings();
    expect(request).toHaveBeenLastCalledWith("vault_lock_settings");
    const settings = { idleLockMs: 60_000, backgroundGraceMs: 15_000 };
    await api.saveSettings(settings);
    expect(request).toHaveBeenLastCalledWith("vault_set_settings", {
      settings,
    });
    await api.changeMasterPassword("lama", "baru-sekali-12");
    expect(request).toHaveBeenLastCalledWith("vault_change_master_password", {
      currentPassword: "lama",
      newPassword: "baru-sekali-12",
    });
    await expect(api.verifyMasterPassword("entri-1", "sandi")).resolves.toBeUndefined();
    expect(request).toHaveBeenLastCalledWith("verify_master_password", {
      entryId: "entri-1",
      password: "sandi",
    });
    await expect(api.lock()).resolves.toBeUndefined();
    expect(request).toHaveBeenLastCalledWith("vault_lock");
    await api.importApply("tok", "sandi");
    expect(request).toHaveBeenLastCalledWith("import_apply", {
      token: "tok",
      masterPassword: "sandi",
    });
    await api.importCancel("tok");
    expect(request).toHaveBeenLastCalledWith("import_cancel", {
      token: "tok",
    });
    await api.verifyBackup("{}", "sandi");
    expect(request).toHaveBeenLastCalledWith("vault_verify_backup", {
      backupJson: "{}",
      masterPassword: "sandi",
    });
  });

  it("restoreBackup memetakan status Replace dan meneruskan Merge", async () => {
    const request = vi.fn(async (_method: string, args?: unknown) => {
      const mode = (args as { mode?: string }).mode;
      return {
        value:
          mode === "replace"
            ? { mode: "replace", status: { hasVault: true, unlocked: true } }
            : { mode: "merge", added: 2, updated: 1, unchanged: 3, removed: 4 },
        clipboardClear: false,
      };
    });
    const { clipboard } = makeClipboard();
    const api = createWebApi({ request }, clipboard, async () => null);

    await expect(api.restoreBackup("{}", "sandi", "replace")).resolves.toEqual({
      mode: "replace",
      status: { hasVault: true, unlocked: true, biometricUnlock: false },
    });
    expect(request).toHaveBeenLastCalledWith("vault_restore_backup", {
      backupJson: "{}",
      masterPassword: "sandi",
      mode: "replace",
    });

    await expect(api.restoreBackup("{}", "sandi", "merge")).resolves.toEqual({
      mode: "merge",
      added: 2,
      updated: 1,
      unchanged: 3,
      removed: 4,
    });
    expect(request).toHaveBeenLastCalledWith("vault_restore_backup", {
      backupJson: "{}",
      masterPassword: "sandi",
      mode: "merge",
    });
  });

  it("openSite membuka tab kosong, memutus opener, mengganti lokasi, dan gagal dengan SITE_OPEN_FAILED bila ditolak", async () => {
    const { client, request } = makeClient({
      entry_open_site: () => "https://bank.contoh.id",
    });
    const replace = vi.fn();
    const close = vi.fn();
    const newTab = {
      opener: {} as Window,
      location: { replace },
      close,
    } as unknown as Window;
    const open = vi.spyOn(window, "open").mockReturnValue(newTab);
    const { clipboard } = makeClipboard();
    const api = createWebApi(client, clipboard, async () => null);

    await expect(api.openSite("entri-1")).resolves.toBeUndefined();
    expect(request).toHaveBeenCalledWith("entry_open_site", {
      entryId: "entri-1",
    });
    expect(open).toHaveBeenCalledWith("about:blank", "_blank");
    expect(newTab.opener).toBeNull();
    expect(replace).toHaveBeenCalledWith("https://bank.contoh.id");

    open.mockReturnValueOnce(null);
    const error = await captureUncaught(api.openSite("entri-1"));
    expect(error).toBeInstanceOf(ApiError);
    expect(normalizeError(error).code).toBe("SITE_OPEN_FAILED");
    expect(replace).toHaveBeenCalledTimes(1);
  });

  it("openSite menutup tab baru dan gagal bila penggantian lokasi melempar", async () => {
    const { client } = makeClient({
      entry_open_site: () => "https://bank.contoh.id",
    });
    const replace = vi.fn(() => {
      throw new Error("diblokir");
    });
    const close = vi.fn();
    const newTab = {
      opener: {} as Window,
      location: { replace },
      close,
    } as unknown as Window;
    vi.spyOn(window, "open").mockReturnValue(newTab);
    const { clipboard } = makeClipboard();
    const api = createWebApi(client, clipboard, async () => null);

    const error = await captureUncaught(api.openSite("entri-1"));
    expect(error).toBeInstanceOf(ApiError);
    expect(normalizeError(error).code).toBe("SITE_OPEN_FAILED");
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("exportBackup mengunduh berkas JSON dan mengembalikan namanya", async () => {
    const originalCreate = Object.getOwnPropertyDescriptor(
      URL,
      "createObjectURL",
    );
    const originalRevoke = Object.getOwnPropertyDescriptor(
      URL,
      "revokeObjectURL",
    );
    const createObjectURL = vi.fn((_blob: Blob) => "blob:uji");
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: createObjectURL,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: revokeObjectURL,
    });
    const clicked: Array<{ download: string; href: string }> = [];
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        clicked.push({ download: this.download, href: this.href });
      });
    try {
      const { client, request } = makeClient({
        vault_export_backup: () => ({
          json: '{"versi":3}',
          fileName: "bersih.json",
        }),
      });
      const { clipboard } = makeClipboard();
      const api = createWebApi(client, clipboard, async () => null);

      await expect(
        api.exportBackup("sandi-induk", "minta.json", "en"),
      ).resolves.toBe("bersih.json");

      expect(request).toHaveBeenCalledWith("vault_export_backup", {
        masterPassword: "sandi-induk",
        fileName: "minta.json",
        language: "en",
      });
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      const blob = createObjectURL.mock.calls[0]?.[0];
      expect(blob).toBeInstanceOf(Blob);
      expect(blob?.type).toBe("application/json");
      expect(clicked).toHaveLength(1);
      expect(clicked[0]?.download).toBe("bersih.json");
      expect(clicked[0]?.href).toContain("blob:uji");
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:uji");
      expect(click).toHaveBeenCalledTimes(1);
      expect(document.querySelectorAll("a")).toHaveLength(0);
    } finally {
      if (originalCreate) {
        Object.defineProperty(URL, "createObjectURL", originalCreate);
      } else {
        delete (URL as unknown as { createObjectURL?: unknown }).createObjectURL;
      }
      if (originalRevoke) {
        Object.defineProperty(URL, "revokeObjectURL", originalRevoke);
      } else {
        delete (URL as unknown as { revokeObjectURL?: unknown })
          .revokeObjectURL;
      }
    }
  });

  it("exportBackup memakai nama cadangan bawaan bila nama kosong", async () => {
    const originalCreate = Object.getOwnPropertyDescriptor(
      URL,
      "createObjectURL",
    );
    const originalRevoke = Object.getOwnPropertyDescriptor(
      URL,
      "revokeObjectURL",
    );
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(() => "blob:uji"),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });
    let download = "";
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
      function (this: HTMLAnchorElement) {
        download = this.download;
      },
    );
    try {
      const { client } = makeClient({
        vault_export_backup: () => ({ json: "{}", fileName: "" }),
      });
      const { clipboard } = makeClipboard();
      const api = createWebApi(client, clipboard, async () => null);

      await expect(
        api.exportBackup("sandi-induk", "", "id"),
      ).resolves.toBe("kuroveil-backup.json");
      expect(download).toBe("kuroveil-backup.json");
    } finally {
      if (originalCreate) {
        Object.defineProperty(URL, "createObjectURL", originalCreate);
      } else {
        delete (URL as unknown as { createObjectURL?: unknown }).createObjectURL;
      }
      if (originalRevoke) {
        Object.defineProperty(URL, "revokeObjectURL", originalRevoke);
      } else {
        delete (URL as unknown as { revokeObjectURL?: unknown })
          .revokeObjectURL;
      }
    }
  });

  it("lifecycle meneruskan hidden dan mengembalikan status saat terlihat", async () => {
    const { client, request } = makeClient({
      lifecycle: (args) =>
        (args as { hidden: boolean }).hidden
          ? { hasVault: true, unlocked: true }
          : { hasVault: true, unlocked: false },
    });
    const { clipboard } = makeClipboard();
    const api = createWebApi(client, clipboard, async () => null);

    await expect(api.lifecycle(true)).resolves.toBeNull();
    expect(request).toHaveBeenLastCalledWith("lifecycle", { hidden: true });

    await expect(api.lifecycle(false)).resolves.toEqual({
      hasVault: true,
      unlocked: false,
      biometricUnlock: false,
    });
    expect(request).toHaveBeenLastCalledWith("lifecycle", { hidden: false });
  });

  it("pickFile bawaan memilih berkas lewat input dan mengembalikan null saat batal", async () => {
    const selected = fakeFile({ size: 3, text: async () => "abc" });
    let mode: "change" | "cancel" = "change";
    vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(
      function (this: HTMLInputElement) {
        if (mode === "cancel") {
          this.dispatchEvent(new Event("cancel"));
          return;
        }
        Object.defineProperty(this, "files", {
          configurable: true,
          value: [selected],
        });
        this.dispatchEvent(new Event("change"));
      },
    );
    const { client } = makeClient();
    const { clipboard } = makeClipboard();
    const api = createWebApi(client, clipboard);

    await expect(api.pickBackup("en")).resolves.toBe("abc");

    mode = "cancel";
    await expect(api.pickBackup("en")).resolves.toBeNull();
    expect(document.querySelectorAll('input[type="file"]')).toHaveLength(0);
  });

  it("syncStatus dan syncConnectCode membaca nilai worker", async () => {
    const status = {
      active: true,
      revision: 3,
      dirty: true,
      lastSyncedAt: 99,
      pendingKey: false,
      needsWrapChoice: false,
    };
    const { client, request } = makeClient({
      sync_status: () => ({ kind: "done", changed: false, value: status }),
      sync_connect_code: () => ({
        kind: "done",
        changed: false,
        value: "KV1.room.key",
      }),
    });
    const api = createWebApi(client, makeClipboard().clipboard, async () => null);

    await expect(api.syncStatus()).resolves.toEqual(status);
    await expect(api.syncConnectCode("sandi-induk-panjang")).resolves.toBe(
      "KV1.room.key",
    );
    expect(request).toHaveBeenNthCalledWith(1, "sync_status", {});
    expect(request).toHaveBeenNthCalledWith(2, "sync_connect_code", {
      masterPassword: "sandi-induk-panjang",
    });
  });

  it("method alur sinkronisasi memakai nama RPC dan argumen yang benar", async () => {
    const status = {
      active: true,
      revision: null,
      dirty: false,
      lastSyncedAt: null,
      pendingKey: false,
      needsWrapChoice: false,
    };
    const handlers: Record<string, Handler> = {
      sync_status: () => ({ kind: "done", changed: false, value: status }),
    };
    for (const method of [
      "sync_enable",
      "sync_start",
      "sync_join_start",
      "sync_reconnect_start",
      "sync_rotate_start",
      "sync_detach_local",
      "sync_disable_start",
      "sync_submit",
      "sync_cancel",
    ]) {
      handlers[method] = () => ({ kind: "done", changed: true });
    }
    const { client, request } = makeClient(handlers);
    const api = createWebApi(client, makeClipboard().clipboard, async () => null);
    const done = { kind: "done", changed: true, syncStatus: status };

    await expect(api.syncEnable("sandi")).resolves.toEqual(done);
    await expect(api.syncNow()).resolves.toEqual(done);
    await expect(api.syncJoin("KV1.a.b")).resolves.toEqual(done);
    await expect(api.syncRotate("sandi")).resolves.toEqual(done);
    await expect(api.syncReconnect("KV1.a.b", "sandi")).resolves.toEqual(done);
    await expect(api.syncDetachLocal()).resolves.toEqual(done);
    await expect(api.syncDisable("sandi")).resolves.toEqual(done);
    await expect(api.syncSubmitPassword("sandi-baru")).resolves.toEqual(done);
    await expect(api.syncSubmitWrapChoice("cloud")).resolves.toEqual(done);
    await expect(api.syncCancel()).resolves.toBeUndefined();

    expect(request).toHaveBeenCalledWith("sync_enable", {
      masterPassword: "sandi",
    });
    expect(request).toHaveBeenCalledWith("sync_start", {});
    expect(request).toHaveBeenCalledWith("sync_join_start", {
      code: "KV1.a.b",
    });
    expect(request).toHaveBeenCalledWith("sync_rotate_start", {
      masterPassword: "sandi",
    });
    expect(request).toHaveBeenCalledWith("sync_reconnect_start", {
      code: "KV1.a.b",
      masterPassword: "sandi",
    });
    expect(request).toHaveBeenCalledWith("sync_detach_local", {});
    expect(request).toHaveBeenCalledWith("sync_disable_start", {
      masterPassword: "sandi",
    });
    expect(request).toHaveBeenCalledWith("sync_submit", {
      reply: { password: "sandi-baru" },
    });
    expect(request).toHaveBeenCalledWith("sync_submit", {
      reply: { wrapChoice: "cloud" },
    });
    expect(request).toHaveBeenCalledWith("sync_cancel", {});
    expect(
      request.mock.calls.filter(([method]) => method === "sync_status"),
    ).toHaveLength(9);
  });

  it("memetakan needPassword dan needWrapChoice beserta syncStatus segar", async () => {
    const waitingStatus = {
      active: false,
      revision: null,
      dirty: false,
      lastSyncedAt: null,
      pendingKey: false,
      needsWrapChoice: true,
    };
    let flowReply: unknown = { kind: "needPassword" };
    const { client, request } = makeClient({
      sync_join_start: () => flowReply,
      sync_submit: () => ({ kind: "done", changed: true }),
      sync_status: () => ({ kind: "done", changed: false, value: waitingStatus }),
    });
    const api = createWebApi(client, makeClipboard().clipboard, async () => null);

    await expect(api.syncJoin("KV1.a.b")).resolves.toEqual({
      kind: "needPassword",
      syncStatus: waitingStatus,
    });
    flowReply = {
      kind: "needWrapChoice",
      localWrapHash: "hash-lokal",
      cloudWrapHash: "hash-cloud",
    };
    await expect(api.syncJoin("KV1.a.b")).resolves.toEqual({
      kind: "needWrapChoice",
      localWrapHash: "hash-lokal",
      cloudWrapHash: "hash-cloud",
      syncStatus: waitingStatus,
    });
    flowReply = { kind: "done", changed: true };
    await expect(api.syncSubmitPassword("sandi-induk-panjang")).resolves.toEqual(
      { kind: "done", changed: true, syncStatus: waitingStatus },
    );
    expect(
      request.mock.calls.filter(([method]) => method === "sync_status"),
    ).toHaveLength(3);
  });

  it("menolak balasan sync yang tidak dikenal dengan INTERNAL", async () => {
    const { client } = makeClient({
      sync_status: () => ({ kind: "done", value: { active: "ya" } }),
    });
    const api = createWebApi(client, makeClipboard().clipboard, async () => null);

    await expect(api.syncStatus()).rejects.toMatchObject({ code: "INTERNAL" });
  });
});

class FakeWorker {
  listeners = new Map<string, Set<(event: Event) => void>>();
  posted: VaultWorkerRequest[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;

  postMessage(message: VaultWorkerRequest): void {
    this.posted.push(message);
  }

  addEventListener(type: string, listener: (event: Event) => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: (event: Event) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  emitResponse(response: unknown): void {
    const event = { data: response } as MessageEvent;
    for (const listener of this.listeners.get("message") ?? []) {
      listener(event);
    }
  }

  emitError(): void {
    const event = new Event("error");
    for (const listener of this.listeners.get("error") ?? []) {
      listener(event);
    }
  }
}

describe("createWorkerClient", () => {
  it("mengirim id berurutan dan memetakan balasan sukses", async () => {
    const worker = new FakeWorker();
    const client = createWorkerClient(worker as unknown as Worker);

    const first = client.request("vault_status");
    const second = client.request("entry_reveal", {
      entryId: "entri-1",
      field: "password",
    });

    expect(worker.posted).toHaveLength(2);
    expect(worker.posted[0]).toMatchObject({
      id: worker.posted[0]?.id,
      method: "vault_status",
    });
    expect(worker.posted[1]).toMatchObject({
      method: "entry_reveal",
      args: { entryId: "entri-1", field: "password" },
    });
    expect(worker.posted[1]?.id).not.toBe(worker.posted[0]?.id);

    worker.emitResponse({
      id: worker.posted[1]?.id,
      ok: true,
      value: "rahasia",
      clipboardClear: true,
    } satisfies VaultWorkerResponse);
    await expect(second).resolves.toEqual({
      value: "rahasia",
      clipboardClear: true,
    });

    worker.emitResponse({
      id: worker.posted[0]?.id,
      ok: true,
      value: { hasVault: true, unlocked: false },
      clipboardClear: false,
    } satisfies VaultWorkerResponse);
    await expect(first).resolves.toEqual({
      value: { hasVault: true, unlocked: false },
      clipboardClear: false,
    });
  });

  it("menolak dengan objek galat polos dan mengabaikan id tak dikenal", async () => {
    const worker = new FakeWorker();
    const client = createWorkerClient(worker as unknown as Worker);

    let settled = false;
    const pending = client
      .request("entry_copy_secret", { entryId: "entri-1", field: "password" })
      .then((value) => {
        settled = true;
        return value;
      });
    const id = worker.posted[0]?.id;

    worker.emitResponse({ id: 9999, ok: true, value: "salah", clipboardClear: false });
    worker.emitResponse(null);
    worker.emitResponse({ id, ok: "tidak-valid" });
    await Promise.resolve();
    expect(settled).toBe(false);

    worker.emitResponse({
      id,
      ok: false,
      error: {
        code: "TOO_MANY_ATTEMPTS",
        message: "Terlalu banyak percobaan.",
        retryAfterSeconds: 7,
      },
      clipboardClear: false,
    } satisfies VaultWorkerResponse);

    const error = await captureUncaught(pending);
    expect(error).toEqual({
      code: "TOO_MANY_ATTEMPTS",
      message: "Terlalu banyak percobaan.",
      retryAfterSeconds: 7,
      clipboardClear: false,
    });
    expect(error).not.toBeInstanceOf(Error);
  });

  it("meneruskan clipboardClear pada balasan galat", async () => {
    const worker = new FakeWorker();
    const client = createWorkerClient(worker as unknown as Worker);
    const pending = captureUncaught(
      client.request("confirm_clipboard_write", {}),
    );
    const id = worker.posted[0]?.id;

    worker.emitResponse({
      id,
      ok: false,
      error: { code: "LOCKED", message: "Brankas terkunci." },
      clipboardClear: true,
    } satisfies VaultWorkerResponse);

    const error = await pending;
    expect(error).toEqual({
      code: "LOCKED",
      message: "Brankas terkunci.",
      clipboardClear: true,
    });
  });

  it("menolak semua permintaan tertunda dengan INTERNAL saat Worker error", async () => {
    const worker = new FakeWorker();
    const client = createWorkerClient(worker as unknown as Worker);

    const first = captureUncaught(client.request("vault_status"));
    const second = captureUncaught(client.request("vault_lock"));
    worker.emitError();

    for (const error of await Promise.all([first, second])) {
      expect(error).toEqual({
        code: "INTERNAL",
        message: "Terjadi kesalahan internal.",
      });
      expect(error).not.toBeInstanceOf(Error);
    }
  });

  it("menolak dengan INTERNAL saat postMessage gagal", async () => {
    const worker = new FakeWorker();
    worker.postMessage = () => {
      throw new Error("port tertutup");
    };
    const client = createWorkerClient(worker as unknown as Worker);

    const error = await captureUncaught(client.request("vault_status"));
    expect(error).toEqual({
      code: "INTERNAL",
      message: "Terjadi kesalahan internal.",
    });
  });

  it("juga memakai handler onmessage bila Worker hanya menyediakan properti itu", async () => {
    const worker = {
      onmessage: null as ((event: MessageEvent) => void) | null,
      postMessage: vi.fn(),
    };
    const client = createWorkerClient(worker as unknown as Worker);
    const pending = client.request("vault_status");
    const posted = worker.postMessage.mock.calls[0]?.[0] as VaultWorkerRequest;
    worker.onmessage?.({
      data: {
        id: posted.id,
        ok: true,
        value: { hasVault: true, unlocked: false },
        clipboardClear: false,
      },
    } as MessageEvent);
    await expect(pending).resolves.toEqual({
      value: { hasVault: true, unlocked: false },
      clipboardClear: false,
    });
  });
});
