// Kunci satu tab untuk build web: tab pertama memegang Web Lock bernama
// "kuroveil-vault"; tab berikutnya masuk status blocked dan bisa mengambil
// alih lewat BroadcastChannel tanpa pernah membuka brankas bersamaan.

export type TabLockState =
  | "checking"
  | "active"
  | "blocked"
  | "unsupported"
  | "superseded";

export const VAULT_LOCK_NAME = "kuroveil-vault";
export const TAKEOVER_CHANNEL = "kuroveil-vault";
export const TAKEOVER_TIMEOUT_MS = 3000;

export interface TabLockMessage {
  type: "takeover-request";
  from: string;
}

export interface TabLockDeps {
  locks?: LockManager | null;
  createChannel?: () => BroadcastChannel | null;
  tabId?: string;
  onState(state: TabLockState): void;
  onTakeoverRequest(): void | Promise<void>;
  onTakeoverTimeout?: () => void;
}

export interface TabLockHandle {
  takeover(): void;
  release(): void;
}

function createTabId(): string {
  try {
    if (
      typeof crypto !== "undefined" &&
      typeof crypto.randomUUID === "function"
    ) {
      return crypto.randomUUID();
    }
  } catch {
    // Pakai cadangan acak di bawah.
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function defaultCreateChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === "undefined") return null;
  try {
    return new BroadcastChannel(TAKEOVER_CHANNEL);
  } catch {
    return null;
  }
}

function isTakeoverMessage(data: unknown): data is TabLockMessage {
  return (
    typeof data === "object" &&
    data !== null &&
    (data as { type?: unknown }).type === "takeover-request" &&
    typeof (data as { from?: unknown }).from === "string"
  );
}

export function createVaultTabLock(deps: TabLockDeps): TabLockHandle {
  const locks = deps.locks ?? null;
  if (!locks || typeof locks.request !== "function") {
    deps.onState("unsupported");
    return { takeover() {}, release() {} };
  }
  const lockManager: LockManager = locks;

  const tabId = deps.tabId ?? createTabId();
  let state: TabLockState = "checking";
  let channel: BroadcastChannel | null = null;
  let holderRelease: (() => void) | null = null;
  let takeoverTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingTakeover = false;
  let takeoverInFlight = false;
  let closed = false;

  function setState(next: TabLockState): void {
    if (closed || state === next) return;
    state = next;
    deps.onState(next);
  }

  function isActive(): boolean {
    return state === "active";
  }

  function handleChannelMessage(event: MessageEvent): void {
    if (closed) return;
    const data: unknown = event.data;
    if (!isTakeoverMessage(data)) return;
    if (data.from === tabId) return;
    if (state !== "active" || holderRelease === null) return;
    if (takeoverInFlight) return;
    takeoverInFlight = true;
    setState("superseded");
    void (async () => {
      try {
        await deps.onTakeoverRequest();
      } catch {
        // Tab lama tetap melepas kuncinya walau penguncian gagal.
      }
      finish();
    })();
  }

  function ensureChannel(): BroadcastChannel | null {
    if (channel) return channel;
    if (closed) return null;
    let created: BroadcastChannel | null = null;
    try {
      created = deps.createChannel
        ? deps.createChannel()
        : defaultCreateChannel();
    } catch {
      created = null;
    }
    if (!created) return null;
    channel = created;
    if (typeof created.addEventListener === "function") {
      created.addEventListener("message", handleChannelMessage);
    } else {
      created.onmessage = handleChannelMessage;
    }
    return channel;
  }

  function closeChannel(): void {
    const current = channel;
    channel = null;
    if (!current) return;
    try {
      if (typeof current.removeEventListener === "function") {
        current.removeEventListener("message", handleChannelMessage);
      } else {
        current.onmessage = null;
      }
      current.close();
    } catch {
      // Kanal sudah tertutup.
    }
  }

  function clearTakeoverTimer(): void {
    if (takeoverTimer !== null) {
      clearTimeout(takeoverTimer);
      takeoverTimer = null;
    }
  }

  function becomeActive(): Promise<void> {
    if (closed) return Promise.resolve();
    clearTakeoverTimer();
    pendingTakeover = false;
    ensureChannel();
    let resolveHold!: () => void;
    const hold = new Promise<void>((resolve) => {
      resolveHold = resolve;
    });
    holderRelease = resolveHold;
    setState("active");
    return hold;
  }

  function becomeBlocked(): void {
    if (closed) return;
    ensureChannel();
    setState("blocked");
  }

  function handleInitialFailure(): void {
    if (closed) return;
    clearTakeoverTimer();
    pendingTakeover = false;
    if (state !== "checking") return;
    closeChannel();
    setState("unsupported");
  }

  function reportTakeoverFailure(): void {
    if (closed) return;
    clearTakeoverTimer();
    pendingTakeover = false;
    if (state !== "blocked") return;
    deps.onTakeoverTimeout?.();
  }

  function finish(): void {
    if (closed) return;
    closed = true;
    clearTakeoverTimer();
    pendingTakeover = false;
    const resolveHold = holderRelease;
    holderRelease = null;
    closeChannel();
    resolveHold?.();
  }

  function takeover(): void {
    if (closed || state !== "blocked" || pendingTakeover) return;
    pendingTakeover = true;
    const ch = ensureChannel();
    if (ch) {
      try {
        const message: TabLockMessage = {
          type: "takeover-request",
          from: tabId,
        };
        ch.postMessage(message);
      } catch {
        // Kanal gagal; tetap coba antre Web Lock.
      }
    }
    let request: Promise<unknown> | undefined;
    try {
      request = lockManager.request(
        VAULT_LOCK_NAME,
        { mode: "exclusive" },
        (lock) => {
          if (closed) return;
          if (lock === null) {
            reportTakeoverFailure();
            return;
          }
          if (isActive()) return;
          return becomeActive();
        },
      );
    } catch {
      reportTakeoverFailure();
      return;
    }
    if (!isActive() && !closed) {
      clearTakeoverTimer();
      takeoverTimer = setTimeout(() => {
        takeoverTimer = null;
        if (closed || state !== "blocked" || !pendingTakeover) return;
        pendingTakeover = false;
        deps.onTakeoverTimeout?.();
      }, TAKEOVER_TIMEOUT_MS);
    }
    if (request && typeof request.catch === "function") {
      request.catch(() => {
        if (state === "blocked" && pendingTakeover) {
          reportTakeoverFailure();
        }
      });
    }
  }

  let initial: Promise<unknown> | undefined;
  try {
    initial = lockManager.request(
      VAULT_LOCK_NAME,
      { mode: "exclusive", ifAvailable: true },
      (lock) => {
        if (closed) return;
        if (lock === null) {
          becomeBlocked();
          return;
        }
        return becomeActive();
      },
    );
  } catch {
    handleInitialFailure();
  }
  if (initial && typeof initial.catch === "function") {
    initial.catch(() => {
      handleInitialFailure();
    });
  }

  return { takeover, release: finish };
}
