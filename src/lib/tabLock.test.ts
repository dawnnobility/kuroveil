import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createVaultTabLock,
  TAKEOVER_CHANNEL,
  TAKEOVER_TIMEOUT_MS,
  VAULT_LOCK_NAME,
  type TabLockState,
} from "./tabLock";

type LockCallback = (lock: Lock | null) => unknown;

interface LockOptions {
  mode?: "exclusive" | "shared";
  ifAvailable?: boolean;
}

class FakeLockManager {
  held = false;
  requests: Array<{ name: string; ifAvailable: boolean }> = [];
  private queue: Array<{
    callback: LockCallback;
    resolve: (value: unknown) => void;
    reject: (reason?: unknown) => void;
  }> = [];

  request = (
    name: string,
    optionsOrCallback: LockOptions | LockCallback,
    maybeCallback?: LockCallback,
  ): Promise<unknown> => {
    const options =
      typeof optionsOrCallback === "function" ? {} : optionsOrCallback;
    const callback = (
      typeof optionsOrCallback === "function" ? optionsOrCallback : maybeCallback
    ) as LockCallback;
    this.requests.push({ name, ifAvailable: options.ifAvailable === true });
    if (this.held) {
      if (options.ifAvailable) {
        return Promise.resolve(callback(null));
      }
      return new Promise((resolve, reject) => {
        this.queue.push({ callback, resolve, reject });
      });
    }
    return new Promise((resolve, reject) => {
      this.grant(callback, resolve, reject);
    });
  };

  private grant(
    callback: LockCallback,
    resolve: (value: unknown) => void,
    reject: (reason?: unknown) => void,
  ): void {
    this.held = true;
    const lock = { name: VAULT_LOCK_NAME, mode: "exclusive" } as unknown as Lock;
    let result: unknown;
    try {
      result = callback(lock);
    } catch (err) {
      this.held = false;
      reject(err);
      this.grantNext();
      return;
    }
    Promise.resolve(result).then(
      (value) => {
        this.held = false;
        resolve(value);
        this.grantNext();
      },
      (err: unknown) => {
        this.held = false;
        reject(err);
        this.grantNext();
      },
    );
  }

  private grantNext(): void {
    const next = this.queue.shift();
    if (!next) return;
    this.grant(next.callback, next.resolve, next.reject);
  }
}

class FakeBroadcastChannel {
  closed = false;
  onmessage: ((event: MessageEvent) => void) | null = null;
  private listeners = new Set<(event: MessageEvent) => void>();

  constructor(
    readonly name: string,
    private readonly registry: FakeBroadcastChannel[],
  ) {
    registry.push(this);
  }

  postMessage(data: unknown): void {
    for (const target of this.registry) {
      if (target === this || target.closed || target.name !== this.name) {
        continue;
      }
      target.dispatch({ data } as MessageEvent);
    }
  }

  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
  ): void {
    if (type !== "message") return;
    if (typeof listener === "function") {
      this.listeners.add(listener as (event: MessageEvent) => void);
    }
  }

  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
  ): void {
    if (type !== "message") return;
    if (typeof listener === "function") {
      this.listeners.delete(listener as (event: MessageEvent) => void);
    }
  }

  close(): void {
    this.closed = true;
  }

  private dispatch(event: MessageEvent): void {
    for (const listener of [...this.listeners]) listener(event);
    this.onmessage?.(event);
  }
}

function createChannels() {
  const registry: FakeBroadcastChannel[] = [];
  const createChannel = (): BroadcastChannel =>
    new FakeBroadcastChannel(
      TAKEOVER_CHANNEL,
      registry,
    ) as unknown as BroadcastChannel;
  return { registry, createChannel };
}

function asLockManager(manager: FakeLockManager): LockManager {
  return manager as unknown as LockManager;
}

async function flush(times = 12): Promise<void> {
  for (let index = 0; index < times; index += 1) {
    await Promise.resolve();
  }
}

afterEach(() => {
  vi.useRealTimers();
});

describe("createVaultTabLock", () => {
  it("tab pertama aktif dan tab kedua blocked", async () => {
    const locks = new FakeLockManager();
    const { createChannel } = createChannels();
    const statesA: TabLockState[] = [];
    const statesB: TabLockState[] = [];

    createVaultTabLock({
      locks: asLockManager(locks),
      createChannel,
      tabId: "tab-a",
      onState: (state) => statesA.push(state),
      onTakeoverRequest: () => {},
    });
    createVaultTabLock({
      locks: asLockManager(locks),
      createChannel,
      tabId: "tab-b",
      onState: (state) => statesB.push(state),
      onTakeoverRequest: () => {},
    });
    await flush();

    expect(statesA).toEqual(["active"]);
    expect(statesB).toEqual(["blocked"]);
    expect(locks.held).toBe(true);
    expect(locks.requests).toEqual([
      { name: VAULT_LOCK_NAME, ifAvailable: true },
      { name: VAULT_LOCK_NAME, ifAvailable: true },
    ]);
  });

  it("takeover meminta tab pemegang mengunci lalu tab baru aktif", async () => {
    const locks = new FakeLockManager();
    const { registry, createChannel } = createChannels();
    const statesA: TabLockState[] = [];
    const statesB: TabLockState[] = [];
    const events: string[] = [];
    let resolveLock!: () => void;
    const lockRequested = new Promise<void>((resolve) => {
      resolveLock = resolve;
    });

    createVaultTabLock({
      locks: asLockManager(locks),
      createChannel,
      tabId: "tab-a",
      onState: (state) => statesA.push(state),
      onTakeoverRequest: async () => {
        events.push("kunci-dimulai");
        await lockRequested;
        events.push("kunci-selesai");
      },
    });
    const tabB = createVaultTabLock({
      locks: asLockManager(locks),
      createChannel,
      tabId: "tab-b",
      onState: (state) => statesB.push(state),
      onTakeoverRequest: () => {},
    });

    tabB.takeover();
    await flush();
    expect(events).toEqual(["kunci-dimulai"]);
    expect(statesA).toEqual(["active", "superseded"]);
    expect(statesB).toEqual(["blocked"]);

    resolveLock();
    await flush(20);
    expect(events).toEqual(["kunci-dimulai", "kunci-selesai"]);
    expect(statesA).toEqual(["active", "superseded"]);
    expect(statesB).toEqual(["blocked", "active"]);
    expect(registry[0].closed).toBe(true);
    expect(locks.held).toBe(true);
  });

  it("callback takeover yang gagal tetap melepas kunci tab lama", async () => {
    const locks = new FakeLockManager();
    const { registry, createChannel } = createChannels();
    const statesA: TabLockState[] = [];
    const statesB: TabLockState[] = [];

    createVaultTabLock({
      locks: asLockManager(locks),
      createChannel,
      tabId: "tab-a",
      onState: (state) => statesA.push(state),
      onTakeoverRequest: async () => {
        throw new Error("gagal mengunci");
      },
    });
    const tabB = createVaultTabLock({
      locks: asLockManager(locks),
      createChannel,
      tabId: "tab-b",
      onState: (state) => statesB.push(state),
      onTakeoverRequest: () => {},
    });

    tabB.takeover();
    await flush(20);

    expect(statesA).toEqual(["active", "superseded"]);
    expect(registry[0].closed).toBe(true);
    expect(statesB).toEqual(["blocked", "active"]);
  });

  it("tab superseded mengabaikan pesan takeover berikutnya", async () => {
    const locks = new FakeLockManager();
    const { registry, createChannel } = createChannels();
    const statesA: TabLockState[] = [];
    const onTakeoverRequestA = vi.fn();

    const tabA = createVaultTabLock({
      locks: asLockManager(locks),
      createChannel,
      tabId: "tab-a",
      onState: (state) => statesA.push(state),
      onTakeoverRequest: onTakeoverRequestA,
    });
    createVaultTabLock({
      locks: asLockManager(locks),
      createChannel,
      tabId: "tab-b",
      onState: () => {},
      onTakeoverRequest: () => {},
    });
    const tabB = registry[1];

    tabB.postMessage({ type: "takeover-request", from: "tab-b" });
    await flush(20);
    expect(statesA).toEqual(["active", "superseded"]);
    expect(onTakeoverRequestA).toHaveBeenCalledTimes(1);
    expect(registry[0].closed).toBe(true);

    tabA.takeover();
    registry[1].postMessage({ type: "takeover-request", from: "tab-c" });
    await flush(20);
    expect(onTakeoverRequestA).toHaveBeenCalledTimes(1);
    expect(statesA).toEqual(["active", "superseded"]);
    expect(locks.requests).toHaveLength(2);
  });

  it("melaporkan unsupported tanpa Web Locks dan tidak membuat kanal", () => {
    const states: TabLockState[] = [];
    const createChannel = vi.fn(() => null);

    const handle = createVaultTabLock({
      locks: null,
      createChannel,
      onState: (state) => states.push(state),
      onTakeoverRequest: () => {},
    });
    expect(() => handle.takeover()).not.toThrow();
    expect(() => handle.release()).not.toThrow();
    expect(states).toEqual(["unsupported"]);
    expect(createChannel).not.toHaveBeenCalled();
  });

  it("menganggap locks undefined sebagai unsupported", () => {
    const states: TabLockState[] = [];
    const handle = createVaultTabLock({
      onState: (state) => states.push(state),
      onTakeoverRequest: () => {},
    });

    expect(states).toEqual(["unsupported"]);
    expect(() => handle.takeover()).not.toThrow();
  });

  it("mengabaikan pesan takeover dari tabId sendiri atau saat bukan pemegang", async () => {
    const locks = new FakeLockManager();
    const { registry, createChannel } = createChannels();
    const onTakeoverRequestA = vi.fn();
    const statesA: TabLockState[] = [];

    createVaultTabLock({
      locks: asLockManager(locks),
      createChannel,
      tabId: "tab-a",
      onState: (state) => statesA.push(state),
      onTakeoverRequest: onTakeoverRequestA,
    });
    registry[0].postMessage({ type: "takeover-request", from: "tab-a" });
    await flush();
    expect(onTakeoverRequestA).not.toHaveBeenCalled();
    expect(registry[0].closed).toBe(false);
    expect(statesA).toEqual(["active"]);

    const onTakeoverRequestB = vi.fn();
    const statesB: TabLockState[] = [];
    createVaultTabLock({
      locks: asLockManager(locks),
      createChannel,
      tabId: "tab-b",
      onState: (state) => statesB.push(state),
      onTakeoverRequest: onTakeoverRequestB,
    });
    registry[1].postMessage({ type: "takeover-request", from: "tab-c" });
    await flush();
    expect(onTakeoverRequestB).not.toHaveBeenCalled();
    expect(registry[1].closed).toBe(false);
    expect(statesB).toEqual(["blocked"]);
  });

  it("memanggil onTakeoverTimeout sekali setelah 3000 ms bila tab lama tidak merespons", async () => {
    vi.useFakeTimers();
    const locks = new FakeLockManager();
    const onTakeoverTimeout = vi.fn();
    const statesB: TabLockState[] = [];

    const holder = createVaultTabLock({
      locks: asLockManager(locks),
      createChannel: () => null,
      tabId: "tab-a",
      onState: () => {},
      onTakeoverRequest: () => {},
    });
    const tabB = createVaultTabLock({
      locks: asLockManager(locks),
      createChannel: () => null,
      tabId: "tab-b",
      onState: (state) => statesB.push(state),
      onTakeoverRequest: () => {},
      onTakeoverTimeout,
    });

    tabB.takeover();
    await flush();
    vi.advanceTimersByTime(TAKEOVER_TIMEOUT_MS - 1);
    expect(onTakeoverTimeout).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onTakeoverTimeout).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(TAKEOVER_TIMEOUT_MS * 2);
    expect(onTakeoverTimeout).toHaveBeenCalledTimes(1);
    expect(statesB).toEqual(["blocked"]);

    holder.release();
    await flush(20);
    expect(statesB).toEqual(["blocked", "active"]);
    vi.advanceTimersByTime(TAKEOVER_TIMEOUT_MS * 2);
    expect(onTakeoverTimeout).toHaveBeenCalledTimes(1);
  });

  it("membersihkan timer timeout saat kunci didapat sebelum batas waktu", async () => {
    vi.useFakeTimers();
    const locks = new FakeLockManager();
    const { createChannel } = createChannels();
    const onTakeoverTimeout = vi.fn();
    const statesB: TabLockState[] = [];

    createVaultTabLock({
      locks: asLockManager(locks),
      createChannel,
      tabId: "tab-a",
      onState: () => {},
      onTakeoverRequest: () => {},
    });
    const tabB = createVaultTabLock({
      locks: asLockManager(locks),
      createChannel,
      tabId: "tab-b",
      onState: (state) => statesB.push(state),
      onTakeoverRequest: () => {},
      onTakeoverTimeout,
    });

    tabB.takeover();
    await flush(20);
    expect(statesB).toEqual(["blocked", "active"]);

    vi.advanceTimersByTime(TAKEOVER_TIMEOUT_MS * 2);
    expect(onTakeoverTimeout).not.toHaveBeenCalled();
  });

  it("release idempoten menutup kanal dan melepas kunci", async () => {
    const locks = new FakeLockManager();
    const { registry, createChannel } = createChannels();
    const states: TabLockState[] = [];

    const handle = createVaultTabLock({
      locks: asLockManager(locks),
      createChannel,
      tabId: "tab-a",
      onState: (state) => states.push(state),
      onTakeoverRequest: () => {},
    });
    expect(states).toEqual(["active"]);
    expect(registry).toHaveLength(1);
    expect(registry[0].closed).toBe(false);

    handle.release();
    expect(registry[0].closed).toBe(true);
    expect(() => handle.release()).not.toThrow();
    await flush();
    expect(locks.held).toBe(false);
    expect(states).toEqual(["active"]);
  });

  it("release pada tab blocked membersihkan kanal dan timer tanpa mengaktifkan tab", async () => {
    vi.useFakeTimers();
    const locks = new FakeLockManager();
    const { registry, createChannel } = createChannels();
    const onTakeoverTimeout = vi.fn();
    const statesB: TabLockState[] = [];

    const holder = createVaultTabLock({
      locks: asLockManager(locks),
      createChannel,
      tabId: "tab-a",
      onState: () => {},
      onTakeoverRequest: () => {},
    });
    const tabB = createVaultTabLock({
      locks: asLockManager(locks),
      createChannel,
      tabId: "tab-b",
      onState: (state) => statesB.push(state),
      onTakeoverRequest: () => {},
      onTakeoverTimeout,
    });
    expect(statesB).toEqual(["blocked"]);

    tabB.takeover();
    tabB.release();
    expect(registry[1].closed).toBe(true);
    vi.advanceTimersByTime(TAKEOVER_TIMEOUT_MS * 2);
    expect(onTakeoverTimeout).not.toHaveBeenCalled();

    holder.release();
    await flush(20);
    expect(statesB).toEqual(["blocked"]);
    expect(onTakeoverTimeout).not.toHaveBeenCalled();
  });

  it("takeover hanya berlaku saat blocked", () => {
    const locks = new FakeLockManager();
    const { createChannel } = createChannels();
    const handle = createVaultTabLock({
      locks: asLockManager(locks),
      createChannel,
      tabId: "tab-a",
      onState: () => {},
      onTakeoverRequest: () => {},
    });

    handle.takeover();

    expect(locks.requests).toHaveLength(1);
    expect(locks.requests[0]).toEqual({
      name: VAULT_LOCK_NAME,
      ifAvailable: true,
    });
  });

  it("permintaan kunci yang ditolak dilaporkan unsupported tanpa galat tak tertangani", async () => {
    const states: TabLockState[] = [];
    const createChannel = vi.fn(() => null);
    const locks = {
      request: vi.fn(() => Promise.reject(new Error("rusak"))),
    } as unknown as LockManager;

    const handle = createVaultTabLock({
      locks,
      createChannel,
      onState: (state) => states.push(state),
      onTakeoverRequest: () => {},
    });
    await flush();

    expect(states).toEqual(["unsupported"]);
    expect(createChannel).not.toHaveBeenCalled();
    expect(() => handle.takeover()).not.toThrow();
    expect(() => handle.release()).not.toThrow();
    await flush();
  });

  it("permintaan takeover yang ditolak memanggil timeout sekali dan tidak menyisakan timer", async () => {
    vi.useFakeTimers();
    const locks = {
      request: vi.fn(
        (
          _name: string,
          options: LockOptions,
          callback: LockCallback,
        ): Promise<unknown> => {
          if (options?.ifAvailable) {
            callback(null);
            return Promise.resolve();
          }
          return Promise.reject(new Error("antrean gagal"));
        },
      ),
    } as unknown as LockManager;
    const onTakeoverTimeout = vi.fn();
    const states: TabLockState[] = [];
    const tab = createVaultTabLock({
      locks,
      createChannel: () => null,
      tabId: "tab-b",
      onState: (state) => states.push(state),
      onTakeoverRequest: () => {},
      onTakeoverTimeout,
    });

    tab.takeover();
    await flush(20);
    expect(states).toEqual(["blocked"]);
    expect(onTakeoverTimeout).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(TAKEOVER_TIMEOUT_MS * 2);
    expect(onTakeoverTimeout).toHaveBeenCalledTimes(1);
  });
});
