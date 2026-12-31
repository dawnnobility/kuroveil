import { afterEach, describe, expect, it, vi } from "vitest";
import {
  browserClipboardPort,
  CLIPBOARD_CLEAR_FAILED_EVENT,
  createClipboardCoordinator,
} from "./appClipboard";
import { CLIPBOARD_TTL_MS } from "./constants";
import type { ClipboardPort } from "./webApi";

function makePort(initial: string | null = "teks user") {
  let content: string | null = initial;
  const writeText = vi.fn(async (text: string) => {
    content = text;
  });
  const readText = vi.fn(async (): Promise<string | null> => content);
  const port: ClipboardPort = { writeText, readText };
  return {
    port,
    writeText,
    readText,
    get content() {
      return content;
    },
    set content(value: string | null) {
      content = value;
    },
  };
}

function makeScheduler() {
  let nextId = 1;
  const pending = new Map<number, { cb: () => void; ms: number }>();
  const schedule = vi.fn((cb: () => void, ms: number) => {
    const handle = nextId;
    nextId += 1;
    pending.set(handle, { cb, ms });
    return handle;
  });
  const cancel = vi.fn((handle: unknown) => {
    if (typeof handle === "number") {
      pending.delete(handle);
    }
  });
  function fireNext(): void {
    const first = pending.entries().next();
    if (first.done) throw new Error("Tidak ada timer terjadwal.");
    const [handle, entry] = first.value;
    pending.delete(handle);
    entry.cb();
  }
  return { schedule, cancel, pending, fireNext };
}

async function flush(): Promise<void> {
  for (let index = 0; index < 20; index += 1) {
    await Promise.resolve();
  }
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("createClipboardCoordinator", () => {
  it("menyalin lalu membersihkan pada 20 detik bila isi masih sama", async () => {
    const port = makePort("teks user");
    const scheduler = makeScheduler();
    const onClearUnavailable = vi.fn();
    const onCleared = vi.fn();
    const coordinator = createClipboardCoordinator({
      port: port.port,
      onClearUnavailable,
      onCleared,
      schedule: scheduler.schedule,
      cancel: scheduler.cancel,
    });

    await coordinator.writeText("rahasia");

    expect(port.content).toBe("rahasia");
    expect(scheduler.schedule).toHaveBeenCalledTimes(1);
    expect(scheduler.schedule.mock.calls[0]?.[1]).toBe(20_000);
    expect(scheduler.pending.size).toBe(1);

    scheduler.fireNext();
    await flush();

    expect(port.writeText.mock.calls.map(([text]) => text)).toEqual([
      "rahasia",
      "",
    ]);
    expect(port.content).toBe("");
    expect(onClearUnavailable).not.toHaveBeenCalled();
    expect(onCleared).toHaveBeenCalledTimes(1);
  });

  it("tidak menimpa papan klip bila pengguna sudah mengganti isinya", async () => {
    const port = makePort();
    const scheduler = makeScheduler();
    const onClearUnavailable = vi.fn();
    const onCleared = vi.fn();
    const coordinator = createClipboardCoordinator({
      port: port.port,
      onClearUnavailable,
      onCleared,
      schedule: scheduler.schedule,
      cancel: scheduler.cancel,
    });

    await coordinator.writeText("rahasia");
    const timerHandle = scheduler.schedule.mock.results[0]?.value;
    port.content = "catatan lain";

    scheduler.fireNext();
    await flush();

    expect(scheduler.cancel).toHaveBeenCalledWith(timerHandle);
    expect(scheduler.pending.size).toBe(0);
    expect(port.writeText.mock.calls.map(([text]) => text)).toEqual([
      "rahasia",
    ]);
    expect(port.content).toBe("catatan lain");
    expect(onClearUnavailable).not.toHaveBeenCalled();
    expect(onCleared).not.toHaveBeenCalled();

    const reads = port.readText.mock.calls.length;
    await coordinator.handleClearRequest();
    expect(port.readText).toHaveBeenCalledTimes(reads);
    expect(port.writeText).toHaveBeenCalledTimes(1);
  });

  it("pembacaan ditolak memicu peringatan dan tidak menimpa, lalu dicoba lagi saat kunci", async () => {
    const port = makePort();
    const scheduler = makeScheduler();
    const onClearUnavailable = vi.fn();
    const coordinator = createClipboardCoordinator({
      port: port.port,
      onClearUnavailable,
      schedule: scheduler.schedule,
      cancel: scheduler.cancel,
    });

    await coordinator.writeText("rahasia");
    port.readText.mockResolvedValueOnce(null);

    scheduler.fireNext();
    await flush();

    expect(onClearUnavailable).toHaveBeenCalledTimes(1);
    expect(port.writeText.mock.calls.map(([text]) => text)).toEqual([
      "rahasia",
    ]);
    expect(port.content).toBe("rahasia");
    expect(scheduler.pending.size).toBe(0);

    await coordinator.handleClearRequest();

    expect(onClearUnavailable).toHaveBeenCalledTimes(1);
    expect(port.writeText.mock.calls.map(([text]) => text)).toEqual([
      "rahasia",
      "",
    ]);
    expect(port.content).toBe("");
  });

  it("penulisan gagal tidak mengaktifkan pembersihan", async () => {
    const port = makePort("teks user");
    port.writeText.mockRejectedValueOnce(new Error("izin ditolak"));
    const scheduler = makeScheduler();
    const onClearUnavailable = vi.fn();
    const coordinator = createClipboardCoordinator({
      port: port.port,
      onClearUnavailable,
      schedule: scheduler.schedule,
      cancel: scheduler.cancel,
    });

    await expect(coordinator.writeText("rahasia")).rejects.toThrow(
      "izin ditolak",
    );

    expect(scheduler.schedule).not.toHaveBeenCalled();
    await coordinator.handleClearRequest();
    expect(port.readText).not.toHaveBeenCalled();
    expect(onClearUnavailable).not.toHaveBeenCalled();
    expect(port.content).toBe("teks user");
  });

  it("pembacaan yang melempar dianggap belum terhapus dan bisa dicoba manual", async () => {
    const port = makePort();
    const scheduler = makeScheduler();
    const onClearUnavailable = vi.fn();
    const onCleared = vi.fn();
    const coordinator = createClipboardCoordinator({
      port: port.port,
      onClearUnavailable,
      onCleared,
      schedule: scheduler.schedule,
      cancel: scheduler.cancel,
    });

    await coordinator.writeText("rahasia");
    port.readText.mockRejectedValueOnce(new Error("ditolak"));

    scheduler.fireNext();
    await flush();

    expect(onClearUnavailable).toHaveBeenCalledTimes(1);
    expect(port.writeText.mock.calls.map(([text]) => text)).toEqual([
      "rahasia",
    ]);
    expect(port.content).toBe("rahasia");

    await coordinator.clearIfOwned("manual");

    expect(port.content).toBe("");
    expect(onCleared).toHaveBeenCalledTimes(1);
    expect(onClearUnavailable).toHaveBeenCalledTimes(1);
  });

  it("pembersihan gagal memicu peringatan dan menyimpan kepemilikan untuk dicoba lagi", async () => {
    const port = makePort();
    const scheduler = makeScheduler();
    const onClearUnavailable = vi.fn();
    const onCleared = vi.fn();
    const coordinator = createClipboardCoordinator({
      port: port.port,
      onClearUnavailable,
      onCleared,
      schedule: scheduler.schedule,
      cancel: scheduler.cancel,
    });

    await coordinator.writeText("rahasia");
    port.writeText.mockRejectedValueOnce(new Error("gagal"));

    scheduler.fireNext();
    await flush();

    expect(onClearUnavailable).toHaveBeenCalledTimes(1);
    expect(onCleared).not.toHaveBeenCalled();
    expect(port.content).toBe("rahasia");

    await coordinator.handleClearRequest();

    expect(port.content).toBe("");
    expect(onCleared).toHaveBeenCalledTimes(1);
    expect(onClearUnavailable).toHaveBeenCalledTimes(1);
  });

  it("handleClearRequest tanpa kepemilikan tidak menyentuh papan klip", async () => {
    const port = makePort();
    const scheduler = makeScheduler();
    const onClearUnavailable = vi.fn();
    const onCleared = vi.fn();
    const coordinator = createClipboardCoordinator({
      port: port.port,
      onClearUnavailable,
      onCleared,
      schedule: scheduler.schedule,
      cancel: scheduler.cancel,
    });

    await coordinator.handleClearRequest();

    expect(port.readText).not.toHaveBeenCalled();
    expect(port.writeText).not.toHaveBeenCalled();
    expect(onClearUnavailable).not.toHaveBeenCalled();
    expect(onCleared).not.toHaveBeenCalled();
  });

  it("dispose membatalkan timer dan melepas kepemilikan", async () => {
    const port = makePort();
    const scheduler = makeScheduler();
    const onClearUnavailable = vi.fn();
    const onCleared = vi.fn();
    const coordinator = createClipboardCoordinator({
      port: port.port,
      onClearUnavailable,
      onCleared,
      schedule: scheduler.schedule,
      cancel: scheduler.cancel,
    });

    await coordinator.writeText("rahasia");
    const timerHandle = scheduler.schedule.mock.results[0]?.value;

    coordinator.dispose();

    expect(scheduler.cancel).toHaveBeenCalledWith(timerHandle);
    expect(scheduler.pending.size).toBe(0);

    await coordinator.handleClearRequest();
    expect(port.readText).not.toHaveBeenCalled();
    expect(port.writeText).toHaveBeenCalledTimes(1);
    expect(onClearUnavailable).not.toHaveBeenCalled();
    expect(onCleared).not.toHaveBeenCalled();
  });

  it("salinan baru membatalkan timer salinan sebelumnya", async () => {
    const port = makePort();
    const scheduler = makeScheduler();
    const onClearUnavailable = vi.fn();
    const onCleared = vi.fn();
    const coordinator = createClipboardCoordinator({
      port: port.port,
      onClearUnavailable,
      onCleared,
      schedule: scheduler.schedule,
      cancel: scheduler.cancel,
    });

    await coordinator.writeText("satu");
    const firstHandle = scheduler.schedule.mock.results[0]?.value;
    await coordinator.writeText("dua");

    expect(scheduler.cancel).toHaveBeenCalledWith(firstHandle);
    expect(scheduler.pending.size).toBe(1);

    scheduler.fireNext();
    await flush();

    expect(port.writeText.mock.calls.map(([text]) => text)).toEqual([
      "satu",
      "dua",
      "",
    ]);
    expect(port.content).toBe("");
    expect(onCleared).toHaveBeenCalledTimes(1);
    expect(onClearUnavailable).not.toHaveBeenCalled();
  });

  it("pembersihan lama yang masih berjalan tidak menghapus salinan baru", async () => {
    const port = makePort();
    const scheduler = makeScheduler();
    const onClearUnavailable = vi.fn();
    const onCleared = vi.fn();
    const coordinator = createClipboardCoordinator({
      port: port.port,
      onClearUnavailable,
      onCleared,
      schedule: scheduler.schedule,
      cancel: scheduler.cancel,
    });

    await coordinator.writeText("lama");
    let resolveRead: (value: string | null) => void = () => {};
    port.readText.mockImplementationOnce(
      () =>
        new Promise<string | null>((resolve) => {
          resolveRead = resolve;
        }),
    );

    scheduler.fireNext();
    await flush();
    expect(port.writeText.mock.calls.map(([text]) => text)).toEqual(["lama"]);

    const writeNew = coordinator.writeText("baru");
    await flush();
    expect(port.writeText.mock.calls.map(([text]) => text)).toEqual(["lama"]);

    resolveRead("lama");
    await writeNew;
    await flush();

    expect(port.writeText.mock.calls.map(([text]) => text)).toEqual([
      "lama",
      "",
      "baru",
    ]);
    expect(port.content).toBe("baru");
    expect(onCleared).toHaveBeenCalledTimes(1);

    scheduler.fireNext();
    await flush();

    expect(port.content).toBe("");
    expect(onCleared).toHaveBeenCalledTimes(2);
    expect(onClearUnavailable).not.toHaveBeenCalled();
  });

  it("salinan baru yang gagal mempertahankan kepemilikan salinan lama", async () => {
    const port = makePort();
    const scheduler = makeScheduler();
    const onClearUnavailable = vi.fn();
    const onCleared = vi.fn();
    const coordinator = createClipboardCoordinator({
      port: port.port,
      onClearUnavailable,
      onCleared,
      schedule: scheduler.schedule,
      cancel: scheduler.cancel,
    });

    await coordinator.writeText("lama");
    port.writeText.mockRejectedValueOnce(new Error("ditolak"));

    await expect(coordinator.writeText("baru")).rejects.toThrow("ditolak");

    expect(scheduler.pending.size).toBe(1);
    scheduler.fireNext();
    await flush();

    expect(port.writeText.mock.calls.map(([text]) => text)).toEqual([
      "lama",
      "baru",
      "",
    ]);
    expect(port.content).toBe("");
    expect(onCleared).toHaveBeenCalledTimes(1);
    expect(onClearUnavailable).not.toHaveBeenCalled();
  });

  it("dispose saat pembersihan berjalan tidak menulis atau memberi peringatan", async () => {
    const port = makePort();
    const scheduler = makeScheduler();
    const onClearUnavailable = vi.fn();
    const onCleared = vi.fn();
    const coordinator = createClipboardCoordinator({
      port: port.port,
      onClearUnavailable,
      onCleared,
      schedule: scheduler.schedule,
      cancel: scheduler.cancel,
    });

    await coordinator.writeText("rahasia");
    let resolveRead: (value: string | null) => void = () => {};
    port.readText.mockImplementationOnce(
      () =>
        new Promise<string | null>((resolve) => {
          resolveRead = resolve;
        }),
    );

    scheduler.fireNext();
    await flush();
    coordinator.dispose();
    resolveRead("rahasia");
    await flush();

    expect(port.writeText.mock.calls.map(([text]) => text)).toEqual([
      "rahasia",
    ]);
    expect(port.content).toBe("rahasia");
    expect(onClearUnavailable).not.toHaveBeenCalled();
    expect(onCleared).not.toHaveBeenCalled();
  });

  it("memakai tenggat 20 detik dan nama event yang disepakati", () => {
    expect(CLIPBOARD_TTL_MS).toBe(20_000);
    expect(CLIPBOARD_CLEAR_FAILED_EVENT).toBe(
      "kuroveil:clipboard-clear-failed",
    );
  });
});

describe("browserClipboardPort", () => {
  const descriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");

  afterEach(() => {
    if (descriptor) {
      Object.defineProperty(navigator, "clipboard", descriptor);
    } else {
      delete (navigator as unknown as { clipboard?: unknown }).clipboard;
    }
  });

  function setClipboard(value: unknown): void {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value,
    });
  }

  it("writeText melempar bila API papan klip tidak tersedia", async () => {
    setClipboard(undefined);
    await expect(browserClipboardPort.writeText("rahasia")).rejects.toThrow();

    setClipboard({ readText: vi.fn(async () => "") });
    await expect(browserClipboardPort.writeText("rahasia")).rejects.toThrow();
  });

  it("writeText memanggil navigator.clipboard.writeText", async () => {
    const writeText = vi.fn(async () => {});
    setClipboard({ writeText });

    await browserClipboardPort.writeText("rahasia");

    expect(writeText).toHaveBeenCalledWith("rahasia");
  });

  it("readText mengembalikan null bila API tidak tersedia atau ditolak", async () => {
    setClipboard(undefined);
    await expect(browserClipboardPort.readText()).resolves.toBeNull();

    setClipboard({
      readText: vi.fn(async () => {
        throw new Error("ditolak");
      }),
    });
    await expect(browserClipboardPort.readText()).resolves.toBeNull();

    setClipboard({ readText: vi.fn(async () => "isi") });
    await expect(browserClipboardPort.readText()).resolves.toBe("isi");
  });
});
