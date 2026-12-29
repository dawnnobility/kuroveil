import { create } from "zustand";
import { api, normalizeError } from "../lib/api";
import type { StatusView } from "../lib/types";

export type VaultPhase = "loading" | "firstRun" | "locked" | "unlocked";

export interface VaultState {
  phase: VaultPhase;
  biometricUnlock: boolean;
  error: string | null;
  bootstrap: () => Promise<void>;
  createVault: (password: string) => Promise<boolean>;
  unlock: (password: string) => Promise<boolean>;
  unlockBiometric: () => Promise<boolean>;
  lock: () => Promise<void>;
  checkSession: () => Promise<void>;
  touch: () => Promise<void>;
  handleLocked: (biometricUnlock?: boolean) => void;
  clearError: () => void;
}

export const useVault = create<VaultState>((set, get) => {
  function applySessionStatus(status: StatusView) {
    if (!status.unlocked && get().phase === "unlocked") {
      get().handleLocked(status.biometricUnlock);
      return;
    }
    set({ biometricUnlock: status.biometricUnlock });
  }

  return {
    phase: "loading",
    biometricUnlock: false,
    error: null,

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
        });
      } catch (err) {
        set({ phase: "locked", error: normalizeError(err).message });
      }
    },

    createVault: async (password) => {
      try {
        const status = await api.createVault(password);
        set({
          phase: "unlocked",
          biometricUnlock: status.biometricUnlock,
          error: null,
        });
        return true;
      } catch (err) {
        set({ error: normalizeError(err).message });
        return false;
      }
    },

    unlock: async (password) => {
      try {
        await api.unlock(password);
        set({ phase: "unlocked", error: null });
        return true;
      } catch (err) {
        set({ error: normalizeError(err).message });
        return false;
      }
    },

    unlockBiometric: async () => {
      try {
        await api.unlockBiometric();
        set({ phase: "unlocked", biometricUnlock: true, error: null });
        return true;
      } catch (err) {
        set({ error: normalizeError(err).message });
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
        set({ error: normalizeError(err).message });
      }
    },

    touch: async () => {
      try {
        const status = await api.touchSession();
        applySessionStatus(status);
      } catch (err) {
        set({ error: normalizeError(err).message });
      }
    },

    handleLocked: (biometricUnlock) => {
      set((state) => ({
        phase: "locked",
        error: null,
        biometricUnlock:
          biometricUnlock === undefined ? state.biometricUnlock : biometricUnlock,
      }));
    },

    clearError: () => {
      set({ error: null });
    },
  };
});
