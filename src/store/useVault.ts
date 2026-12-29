import { create } from "zustand";
import { api, normalizeError } from "../lib/api";
import { getMessages } from "../lib/i18n";
import type { EntryMeta, StatusView } from "../lib/types";
import { trimWhitespace } from "../lib/validation";
import { usePrefs } from "./usePrefs";

export type VaultPhase = "loading" | "firstRun" | "locked" | "unlocked";

export interface VaultToast {
  id: number;
  message: string;
}

export interface VaultState {
  phase: VaultPhase;
  biometricUnlock: boolean;
  error: string | null;
  retryUntil: number | null;
  entries: EntryMeta[];
  query: string;
  entriesLoading: boolean;
  toast: VaultToast | null;
  bootstrap: () => Promise<void>;
  createVault: (password: string) => Promise<boolean>;
  unlock: (password: string) => Promise<boolean>;
  unlockBiometric: () => Promise<boolean>;
  lock: () => Promise<void>;
  checkSession: () => Promise<void>;
  touch: () => Promise<void>;
  handleLocked: (biometricUnlock?: boolean) => void;
  handleRestored: (status: StatusView) => void;
  clearError: () => void;
  reloadEntries: (options?: { silent?: boolean }) => Promise<void>;
  setQuery: (q: string) => Promise<void>;
  showToast: (message: string) => void;
  clearToast: (id: number) => void;
  setBiometricUnlock: (enabled: boolean) => Promise<void>;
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

  return {
    phase: "loading",
    biometricUnlock: false,
    error: null,
    retryUntil: null,
    entries: [],
    query: "",
    entriesLoading: false,
    toast: null,

    bootstrap: async () => {
      try {
        const status = await api.status();
        set({
          phase: !status.hasVault
            ? "firstRun"
            : status.unlocked
              ? "unlocked"
              : "locked",
          biometricUnlock: status.biometricUnlock,
          error: null,
          retryUntil: null,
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
        });
        return true;
      } catch (err) {
        set({ error: normalizeError(err).message, retryUntil: null });
        return false;
      }
    },

    unlock: async (password) => {
      try {
        const result = await api.unlock(password);
        set({ phase: "unlocked", error: null, retryUntil: null });
        if (result.restoredFromBackup) {
          get().showToast(
            getMessages(usePrefs.getState().language).toasts.restored,
          );
        }
        return true;
      } catch (err) {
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
        });
        if (result.restoredFromBackup) {
          get().showToast(
            getMessages(usePrefs.getState().language).toasts.restored,
          );
        }
        return true;
      } catch (err) {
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
      } catch (err) {
        handleSessionError(err);
      }
    },

    touch: async () => {
      try {
        const status = await api.touchSession();
        applySessionStatus(status);
      } catch (err) {
        handleSessionError(err);
      }
    },

    handleLocked: (biometricUnlock) => {
      entriesGeneration += 1;
      set((state) => ({
        phase: "locked",
        error: null,
        retryUntil: null,
        toast: null,
        entries: [],
        query: "",
        entriesLoading: false,
        biometricUnlock:
          biometricUnlock === undefined ? state.biometricUnlock : biometricUnlock,
      }));
    },

    handleRestored: (status) => {
      entriesGeneration += 1;
      set({
        phase: status.unlocked ? "unlocked" : "locked",
        biometricUnlock: status.biometricUnlock,
        error: null,
        retryUntil: null,
        query: "",
        entries: [],
        entriesLoading: false,
      });
      if (status.unlocked) {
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
        const entries =
          trimWhitespace(q) === ""
            ? await api.listEntries(entryFilter, entrySort)
            : await api.searchEntries(q, entryFilter, entrySort);
        if (entriesGeneration !== generation || get().phase !== "unlocked") {
          return;
        }
        set({ entries, entriesLoading: false });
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
  };
});
