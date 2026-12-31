import type { CommandErrorJson } from "../wasm/vaultWasm";

export type { CommandErrorJson };

export interface VaultWorkerRequest {
  id: number;
  method: string;
  args: unknown;
}

export type SyncWorkerResult =
  | { kind: "done"; changed?: boolean; value?: unknown }
  | { kind: "needPassword" }
  | {
      kind: "needWrapChoice";
      localWrapHash: string;
      cloudWrapHash: string;
    };

export type VaultWorkerResponse =
  | {
      id: number;
      ok: true;
      value: unknown;
      clipboardClear: boolean;
    }
  | {
      id: number;
      ok: false;
      error: CommandErrorJson;
      clipboardClear: boolean;
    };

export interface Capabilities {
  biometric: boolean;
  autofill: boolean;
  nativeLanguage: boolean;
  sync: boolean;
}
