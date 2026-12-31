import { CLIPBOARD_TTL_MS } from "./constants";
import type { ClipboardPort } from "./webApi";

export const CLIPBOARD_CLEAR_FAILED_EVENT = "kuroveil:clipboard-clear-failed";

export interface ClipboardCoordinator extends ClipboardPort {
  clearIfOwned(reason: "expired" | "lock" | "manual"): Promise<void>;
  handleClearRequest(): Promise<void>;
  dispose(): void;
}

export function createClipboardCoordinator(deps: {
  port: ClipboardPort;
  onClearUnavailable(): void;
  onCleared?(): void;
  ttlMs?: number;
  schedule?(cb: () => void, ms: number): unknown;
  cancel?(handle: unknown): void;
}): ClipboardCoordinator {
  const ttlMs = deps.ttlMs ?? CLIPBOARD_TTL_MS;
  const schedule =
    deps.schedule ??
    ((cb: () => void, ms: number): unknown => setTimeout(cb, ms));
  const cancel =
    deps.cancel ??
    ((handle: unknown): void =>
      clearTimeout(handle as ReturnType<typeof setTimeout>));

  interface Owned {
    text: string;
    timer: unknown;
  }

  let owned: Owned | null = null;
  let tail: Promise<void> = Promise.resolve();

  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = tail.then(task);
    tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  function cancelTimer(entry: Owned): void {
    if (entry.timer === null) return;
    const handle = entry.timer;
    entry.timer = null;
    try {
      cancel(handle);
    } catch {
      // Pembatalan timer upaya terbaik.
    }
  }

  async function runClear(target: Owned): Promise<void> {
    cancelTimer(target);
    if (owned !== target) return;

    let current: string | null;
    try {
      current = await deps.port.readText();
    } catch {
      current = null;
    }
    if (owned !== target) return;

    if (current === null) {
      target.timer = null;
      deps.onClearUnavailable();
      return;
    }
    if (current !== target.text) {
      owned = null;
      return;
    }

    try {
      await deps.port.writeText("");
    } catch {
      if (owned === target) {
        deps.onClearUnavailable();
      }
      return;
    }
    if (owned === target) {
      owned = null;
      deps.onCleared?.();
    }
  }

  function clearIfOwned(_reason: "expired" | "lock" | "manual"): Promise<void> {
    const target = owned;
    if (target === null) return Promise.resolve();
    return enqueue(() => runClear(target));
  }

  const writeText = (text: string): Promise<void> =>
    enqueue(async () => {
      await deps.port.writeText(text);
      if (owned !== null) cancelTimer(owned);
      const entry: Owned = { text, timer: null };
      owned = entry;
      entry.timer = schedule(() => {
        void clearIfOwned("expired").catch(() => {});
      }, ttlMs);
    });

  return {
    writeText,
    readText: () => deps.port.readText(),
    clearIfOwned,
    handleClearRequest: () => clearIfOwned("lock"),
    dispose() {
      const current = owned;
      owned = null;
      if (current !== null) cancelTimer(current);
    },
  };
}

export const browserClipboardPort: ClipboardPort = {
  async writeText(text: string): Promise<void> {
    if (
      typeof navigator === "undefined" ||
      !navigator.clipboard ||
      typeof navigator.clipboard.writeText !== "function"
    ) {
      throw new Error("Papan klip tidak tersedia.");
    }
    await navigator.clipboard.writeText(text);
  },
  async readText(): Promise<string | null> {
    try {
      if (
        typeof navigator === "undefined" ||
        !navigator.clipboard ||
        typeof navigator.clipboard.readText !== "function"
      ) {
        return null;
      }
      const text = await navigator.clipboard.readText();
      return typeof text === "string" ? text : null;
    } catch {
      return null;
    }
  },
};
