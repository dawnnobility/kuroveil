import { loadVaultWasm } from "../wasm/vaultWasm";
import { createVaultHandler, type VaultHandler } from "./handler";
import type { VaultWorkerRequest, VaultWorkerResponse } from "./protocol";
import { createIdbStore } from "./store";

interface WorkerScope {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: VaultWorkerResponse): void;
}

interface ReplyTarget {
  postMessage(message: VaultWorkerResponse): void;
}

const scope = self as unknown as WorkerScope;

let handlerPromise: Promise<VaultHandler> | null = null;

function createHandler(): Promise<VaultHandler> {
  if (handlerPromise === null) {
    handlerPromise = (async () => {
      const engine = await loadVaultWasm();
      const store = createIdbStore();
      return createVaultHandler({ engine, store });
    })().catch((error: unknown) => {
      handlerPromise = null;
      throw error;
    });
  }
  return handlerPromise;
}

function isWorkerRequest(value: unknown): value is VaultWorkerRequest {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as { id?: unknown; method?: unknown };
  return typeof candidate.id === "number" && typeof candidate.method === "string";
}

function replyTarget(event: MessageEvent<unknown>): ReplyTarget {
  const source: unknown = event.source;
  if (
    typeof source === "object" &&
    source !== null &&
    typeof (source as { postMessage?: unknown }).postMessage === "function" &&
    // WindowProxy punya source.window === source; balasan untuk jendela
    // tetap lewat self.postMessage agar sampai ke worker.onmessage.
    (source as { window?: unknown }).window !== source
  ) {
    return source as ReplyTarget;
  }
  return scope;
}

function internalFailure(id: number): VaultWorkerResponse {
  return {
    id,
    ok: false,
    error: { code: "INTERNAL", message: "Terjadi kesalahan internal." },
    clipboardClear: false,
  };
}

async function dispatch(
  request: VaultWorkerRequest,
): Promise<VaultWorkerResponse> {
  let handler: VaultHandler;
  try {
    handler = await createHandler();
  } catch {
    return internalFailure(request.id);
  }
  return handler.handle(request);
}

scope.onmessage = (event: MessageEvent<unknown>) => {
  const request = event.data;
  if (!isWorkerRequest(request)) return;
  const target = replyTarget(event);
  void dispatch(request).then(
    (response) => {
      try {
        target.postMessage(response);
      } catch {
        // Penerima sudah menutup port.
      }
    },
    () => {
      try {
        target.postMessage(internalFailure(request.id));
      } catch {
        // Penerima sudah menutup port.
      }
    },
  );
};
