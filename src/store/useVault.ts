import { create } from "zustand";
import { api, normalizeError, type Capabilities } from "../lib/api";
import { getMessages } from "../lib/i18n";
import { tagKey } from "../lib/tags";
import type {
  EntryInput,
  EntryMeta,
  ImportResult,
  RestoreMode,
  RestoreOutcome,
  StatusView,
  VaultSettings,
} from "../lib/types";
import { trimWhitespace } from "../lib/validation";
import { usePrefs } from "./usePrefs";

export type VaultPhase = "loading" | "firstRun" | "locked" | "unlocked";

const DEFAULT_CAPABILITIES: Capabilities = {
  biometric: false,
  autofill: false,
  nativeLanguage: false,
  sync: false,
};

function sameCapabilities(a: Capabilities, b: Capabilities): boolean {
  return (
    a.biometric === b.biometric &&
    a.autofill === b.autofill &&
    a.nativeLanguage === b.nativeLanguage &&
    a.sync === b.sync
  );
}

export interface VaultToast {
  id: number;
  message: string;
}

export interface VaultState {
  phase: VaultPhase;
  capabilities: Capabilities;
  biometricUnlock: boolean;
  biometricAvailable: boolean;
  error: string | null;
  retryUntil: number | null;
  entries: EntryMeta[];
  allEntries: EntryMeta[];
  query: string;
  entriesLoading: boolean;
  toast: VaultToast | null;
  idleLockMs: number | null;
  lastActivityAt: number;
  bootstrap: () => Promise<void>;
  createVault: (password: string) => Promise<boolean>;
  unlock: (password: string) => Promise<boolean>;
  unlockBiometric: () => Promise<boolean>;
  lock: () => Promise<void>;
  checkSession: () => Promise<void>;
  touch: () => Promise<void>;
  loadIdleLockMs: () => Promise<void>;
  setIdleLockMs: (idleLockMs: number) => void;
  handleLocked: (biometricUnlock?: boolean) => void;
  handleStorageConflict: () => void;
  applyLifecycle: (status: StatusView | null) => void;
  handleRestored: (status: StatusView) => void;
  saveEntry: (input: EntryInput) => Promise<EntryMeta>;
  setFavorite: (entryId: string, favorite: boolean) => Promise<EntryMeta>;
  deleteEntry: (entryId: string) => Promise<void>;
  saveSettings: (settings: VaultSettings) => Promise<VaultSettings>;
  changeMasterPassword: (
    currentPassword: string,
    newPassword: string,
  ) => Promise<void>;
  importApply: (token: string, masterPassword: string) => Promise<ImportResult>;
  restoreBackup: (
    backupJson: string,
    masterPassword: string,
    mode: RestoreMode,
  ) => Promise<RestoreOutcome>;
  clearError: () => void;
  reloadEntries: (options?: { silent?: boolean }) => Promise<void>;
  setQuery: (q: string) => Promise<void>;
  showToast: (message: string) => void;
  clearToast: (id: number) => void;
  setBiometricUnlock: (enabled: boolean) => Promise<void>;
  refreshBiometricAvailability: () => Promise<void>;
}

export const useVault = create<VaultState>((set, get) => {
  let nextToastId = 1;
  let entriesGeneration = 0;
  let biometricSaving = false;

  function applySessionStatus(status: StatusView) {
    if (get().phase !== "unlocked") return;
    if (!status.unlocked) {
      get().handleLocked(status.biometricUnlock);
      return;
    }
    set({ biometricUnlock: status.biometricUnlock, error: null });
  }

  async function readCapabilities(): Promise<Capabilities | null> {
    try {
      return await api.capabilities();
    } catch {
      return null;
    }
  }

  async function syncCapabilities(): Promise<void> {
    if (get().phase !== "unlocked") return;
    const capabilities = await readCapabilities();
    if (capabilities === null || get().phase !== "unlocked") return;
    if (sameCapabilities(get().capabilities, capabilities)) return;
    set({ capabilities });
    if (!capabilities.biometric) {
      if (get().biometricAvailable) set({ biometricAvailable: false });
      return;
    }
    await get().refreshBiometricAvailability();
  }

  function failureState(err: unknown): { error: string | null; retryUntil: number | null } {
    const normalized = normalizeError(err);
    const retryAfter = normalized.retryAfterSeconds;
    if (normalized.code === "TOO_MANY_ATTEMPTS" && retryAfter !== null) {
      return { error: null, retryUntil: Date.now() + retryAfter * 1000 };
    }
    return { error: normalized.message, retryUntil: null };
  }

  function handleSessionError(err: unknown) {
    if (get().phase !== "unlocked") return;
    const normalized = normalizeError(err);
    if (normalized.code === "LOCKED") {
      get().handleLocked();
      return;
    }
    if (get().error !== normalized.message) {
      set({ error: normalized.message });
    }
  }

  function handleWriteConflict(err: unknown): boolean {
    const normalized = normalizeError(err);
    if (normalized.code !== "STORAGE_CONFLICT") return false;
    get().handleStorageConflict();
    get().showToast(normalized.message);
    return true;
  }

  async function writeAction<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (err) {
      handleWriteConflict(err);
      throw err;
    }
  }

  return {
    phase: "loading",
    capabilities: DEFAULT_CAPABILITIES,
    biometricUnlock: false,
    biometricAvailable: true,
    error: null,
    retryUntil: null,
    entries: [],
    allEntries: [],
    query: "",
    entriesLoading: false,
    toast: null,
    idleLockMs: null,
    lastActivityAt: 0,

    bootstrap: async () => {
      try {
        const [status, loadedCapabilities] = await Promise.all([
          api.status(),
          readCapabilities(),
        ]);
        const capabilities = loadedCapabilities ?? DEFAULT_CAPABILITIES;
        const biometricAvailable = capabilities.biometric
          ? await Promise.resolve()
              .then(() => api.biometricAvailable())
              .catch(() => false)
          : false;
        set({
          phase: !status.hasVault
            ? "firstRun"
            : status.unlocked
              ? "unlocked"
              : "locked",
          capabilities,
          biometricUnlock: status.biometricUnlock,
          biometricAvailable,
          error: null,
          retryUntil: null,
          lastActivityAt: status.unlocked ? Date.now() : 0,
        });
      } catch (err) {
        set({ phase: "locked", error: normalizeError(err).message, retryUntil: null });
      }
    },

    createVault: async (password) => {
      try {
        const status = await api.createVault(password);
        set({
          phase: "unlocked",
          biometricUnlock: status.biometricUnlock,
          error: null,
          retryUntil: null,
          idleLockMs: null,
          lastActivityAt: Date.now(),
        });
        return true;
      } catch (err) {
        if (handleWriteConflict(err)) return false;
        set({ error: normalizeError(err).message, retryUntil: null });
        return false;
      }
    },

    unlock: async (password) => {
      try {
        const result = await api.unlock(password);
        set({
          phase: "unlocked",
          error: null,
          retryUntil: null,
          idleLockMs: null,
          lastActivityAt: Date.now(),
        });
        if (result.restoredFromBackup) {
          get().showToast(
            getMessages(usePrefs.getState().language).toasts.restored,
          );
        }
        return true;
      } catch (err) {
        if (handleWriteConflict(err)) return false;
        set(failureState(err));
        return false;
      }
    },

    unlockBiometric: async () => {
      try {
        const result = await api.unlockBiometric();
        set({
          phase: "unlocked",
          biometricUnlock: true,
          error: null,
          retryUntil: null,
          idleLockMs: null,
          lastActivityAt: Date.now(),
        });
        if (result.restoredFromBackup) {
          get().showToast(
            getMessages(usePrefs.getState().language).toasts.restored,
          );
        }
        return true;
      } catch (err) {
        if (handleWriteConflict(err)) return false;
        set(failureState(err));
        return false;
      }
    },

    lock: async () => {
      try {
        await api.lock();
      } catch (err) {
        set({ error: normalizeError(err).message });
      } finally {
        get().handleLocked();
      }
    },

    checkSession: async () => {
      try {
        const status = await api.checkSession();
        applySessionStatus(status);
        await syncCapabilities();
      } catch (err) {
        handleSessionError(err);
      }
    },

    touch: async () => {
      try {
        const status = await api.touchSession();
        applySessionStatus(status);
        if (get().phase === "unlocked") {
          set({ lastActivityAt: Date.now() });
        }
      } catch (err) {
        handleSessionError(err);
      }
    },

    loadIdleLockMs: async () => {
      if (get().phase !== "unlocked") return;
      try {
        const settings = await api.lockSettings();
        if (get().phase === "unlocked") {
          set({ idleLockMs: settings.idleLockMs });
        }
      } catch {
        // Cincin menunggu pembacaan berikutnya; status sesi tetap diurus polling.
      }
    },

    setIdleLockMs: (idleLockMs) => {
      if (get().phase !== "unlocked") return;
      set({ idleLockMs, lastActivityAt: Date.now() });
    },

    handleLocked: (biometricUnlock) => {
      entriesGeneration += 1;
      set((state) => ({
        phase: "locked",
        error: null,
        retryUntil: null,
        toast: null,
        entries: [],
        allEntries: [],
        query: "",
        entriesLoading: false,
        idleLockMs: null,
        lastActivityAt: 0,
        biometricUnlock:
          biometricUnlock === undefined ? state.biometricUnlock : biometricUnlock,
      }));
    },

    handleStorageConflict: () => {
      get().handleLocked();
    },

    applyLifecycle: (status) => {
      if (status === null) return;
      if (!status.unlocked && get().phase === "unlocked") {
        get().handleLocked();
      }
    },

    saveEntry: (input) => writeAction(() => api.saveEntry(input)),

    setFavorite: (entryId, favorite) =>
      writeAction(() => api.setFavorite(entryId, favorite)),

    deleteEntry: (entryId) => writeAction(() => api.deleteEntry(entryId)),

    saveSettings: (settings) =>
      writeAction(() => api.saveSettings(settings)),

    changeMasterPassword: (currentPassword, newPassword) =>
      writeAction(() => api.changeMasterPassword(currentPassword, newPassword)),

    importApply: (token, masterPassword) =>
      writeAction(() => api.importApply(token, masterPassword)),

    restoreBackup: (backupJson, masterPassword, mode) =>
      writeAction(() =>
        api.restoreBackup(backupJson, masterPassword, mode),
      ),

    handleRestored: (status) => {
      entriesGeneration += 1;
      set({
        phase: status.unlocked ? "unlocked" : "locked",
        biometricUnlock: status.biometricUnlock,
        error: null,
        retryUntil: null,
        query: "",
        entries: [],
        allEntries: [],
        entriesLoading: false,
        idleLockMs: null,
        lastActivityAt: status.unlocked ? Date.now() : 0,
      });
      if (status.unlocked) {
        void get().loadIdleLockMs();
        void get().reloadEntries();
      }
      get().showToast(
        getMessages(usePrefs.getState().language).toasts.restored,
      );
    },

    clearError: () => {
      set({ error: null });
    },

    reloadEntries: async (options) => {
      if (get().phase !== "unlocked") return;
      const silent = options?.silent === true;
      entriesGeneration += 1;
      const generation = entriesGeneration;
      if (!silent) {
        set({ entriesLoading: true });
      }
      try {
        const q = get().query;
        const { entryFilter, entrySort } = usePrefs.getState();
        const filteredPromise =
          trimWhitespace(q) === ""
            ? api.listEntries(entryFilter, entrySort)
            : api.searchEntries(q, entryFilter, entrySort);
        const metadataPromise = api.listEntries("all", entrySort);
        const [entries, allEntries] = await Promise.all([
          filteredPromise,
          metadataPromise,
        ]);
        if (entriesGeneration !== generation || get().phase !== "unlocked") {
          return;
        }
        if (typeof entryFilter === "object") {
          const wanted = tagKey(entryFilter.tag);
          const tagExists =
            wanted !== "" &&
            allEntries.some((entry) =>
              entry.tags.some((tag) => tagKey(tag) === wanted),
            );
          if (!tagExists) {
            usePrefs.getState().setEntryFilter("all");
            await get().reloadEntries({ silent });
            return;
          }
        }
        set({ entries, allEntries, entriesLoading: false });
      } catch (err) {
        if (entriesGeneration !== generation || get().phase !== "unlocked") {
          return;
        }
        const normalized = normalizeError(err);
        if (normalized.code === "LOCKED") {
          get().handleLocked();
          return;
        }
        set({ entriesLoading: false });
        get().showToast(normalized.message);
      }
    },

    setQuery: async (q) => {
      if (get().phase !== "unlocked") return;
      set({ query: q });
      await get().reloadEntries();
    },

    showToast: (message) => {
      const id = nextToastId;
      nextToastId += 1;
      set({ toast: { id, message } });
    },

    clearToast: (id) => {
      if (get().toast?.id === id) {
        set({ toast: null });
      }
    },

    setBiometricUnlock: async (enabled) => {
      if (biometricSaving || get().phase !== "unlocked") return;
      biometricSaving = true;
      try {
        if (enabled) {
          await api.enableBiometricUnlock();
        } else {
          await api.disableBiometricUnlock();
        }
        if (get().phase !== "unlocked") return;
        set({ biometricUnlock: enabled });
        const toasts = getMessages(usePrefs.getState().language).toasts;
        get().showToast(
          enabled ? toasts.biometricOn : toasts.biometricOff,
        );
      } catch (err) {
        if (get().phase !== "unlocked") return;
        const normalized = normalizeError(err);
        if (normalized.code === "LOCKED") {
          get().handleLocked();
          return;
        }
        get().showToast(normalized.message);
      } finally {
        biometricSaving = false;
      }
    },

    refreshBiometricAvailability: async () => {
      if (!get().capabilities.biometric) {
        if (get().biometricAvailable) set({ biometricAvailable: false });
        return;
      }
      const biometricAvailable = await Promise.resolve()
        .then(() => api.biometricAvailable())
        .catch(() => false);
      if (!get().capabilities.biometric) return;
      set({ biometricAvailable });
    },
  };
});
