import type { VaultApi } from "./apiShared";
import { createTauriApi } from "./tauriApi";
import {
  createWebApi,
  createWorkerClient,
  type ClipboardPort,
} from "./webApi";

export * from "./apiShared";
export { createTauriApi } from "./tauriApi";

const browserClipboardPort: ClipboardPort = {
  writeText: (text) => navigator.clipboard.writeText(text),
  readText: () => navigator.clipboard.readText(),
};

function createApi(): VaultApi {
  const isWeb = typeof __KUROVEIL_WEB__ !== "undefined" && __KUROVEIL_WEB__;
  if (!isWeb) {
    return createTauriApi();
  }
  const worker = new Worker(
    new URL("../worker/vault.worker.ts", import.meta.url),
    { type: "module" },
  );
  return createWebApi(createWorkerClient(worker), browserClipboardPort);
}

export const api: VaultApi = createApi();
