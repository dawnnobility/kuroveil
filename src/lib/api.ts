import { isWebPlatform, type VaultApi } from "./apiShared";
import {
  browserClipboardPort,
  CLIPBOARD_CLEAR_FAILED_EVENT,
  createClipboardCoordinator,
} from "./appClipboard";
import { createTauriApi } from "./tauriApi";
import { createWebApi, createWorkerClient } from "./webApi";

export * from "./apiShared";
export { createTauriApi } from "./tauriApi";

function createApi(): VaultApi {
  if (!isWebPlatform()) {
    return createTauriApi();
  }
  const worker = new Worker(
    new URL("../worker/vault.worker.ts", import.meta.url),
    { type: "module" },
  );
  const clipboard = createClipboardCoordinator({
    port: browserClipboardPort,
    onClearUnavailable: () => {
      window.dispatchEvent(new Event(CLIPBOARD_CLEAR_FAILED_EVENT));
    },
  });
  return createWebApi(createWorkerClient(worker), clipboard);
}

export const api: VaultApi = createApi();
