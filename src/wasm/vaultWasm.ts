export interface HostCandidateJson {
  envelopeJson: string;
  fromBackup: boolean;
}

export interface HostThrottleJson {
  failedAttempts: number;
  throttleUntilMs: number | null;
}

export interface SyncMetaJson {
  revision: number | null;
  dirty: boolean;
  lastSyncedAt: number | null;
  baseWrapHash: string | null;
}

export interface HostJson {
  hasVault: boolean;
  candidates: HostCandidateJson[];
  throttle: HostThrottleJson;
  syncMeta: SyncMetaJson | null;
}

export interface RpcThrottleJson {
  failedAttempts: number;
  throttleUntilMs: number;
}

export interface RpcWriteJson {
  txId: number;
  envelopeJson: string;
  syncMeta?: SyncMetaJson | null;
}

export interface SyncHttpRequestJson {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: string | null;
}

export type SyncActionJson =
  | { type: "http"; request: SyncHttpRequestJson }
  | { type: "askWrapChoice"; localWrapHash: string; cloudWrapHash: string }
  | { type: "askPassword" }
  | { type: "done"; changed: boolean };

export interface CommandErrorJson {
  code: string;
  message: string;
  retryAfterSeconds?: number;
}

export interface RpcSuccessJson {
  ok: true;
  value?: unknown;
  write?: RpcWriteJson;
  sync?: SyncActionJson;
  throttle: RpcThrottleJson;
  clipboardClear: boolean;
}

export interface RpcFailureJson {
  ok: false;
  error: CommandErrorJson;
  throttle: RpcThrottleJson;
  clipboardClear: boolean;
}

export type RpcResponseJson = RpcSuccessJson | RpcFailureJson;

export interface WasmEngine {
  call(method: string, args: string, host: string): string;
  commitWrite(txId: number, host: string): string;
  abortWrite(txId: number): string;
}

interface VaultWasmInstance {
  call(method: string, args: string, host: string): string;
  commitWrite(txId: number, host: string): string;
  abortWrite(txId: number): string;
}

interface VaultWasmModule {
  default: () => Promise<unknown>;
  VaultWasm: new () => VaultWasmInstance;
}

let pending: Promise<WasmEngine> | null = null;

export function loadVaultWasm(): Promise<WasmEngine> {
  if (pending === null) {
    pending = createEngine().catch((error: unknown) => {
      pending = null;
      throw error;
    });
  }
  return pending;
}

async function createEngine(): Promise<WasmEngine> {
  // Modul dibuat oleh `npm run build:wasm` dan tidak ikut repo.
  // @ts-ignore -- ./pkg/vault_wasm.js belum ada sebelum build WASM.
  const module = (await import("./pkg/vault_wasm.js")) as unknown as VaultWasmModule;
  await module.default();
  const instance = new module.VaultWasm();
  return {
    call: (method, args, host) => instance.call(method, args, host),
    commitWrite: (txId, host) => instance.commitWrite(txId, host),
    abortWrite: (txId) => instance.abortWrite(txId),
  };
}
