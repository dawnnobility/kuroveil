import { vi, type MockInstance } from "vitest";
import { api, type VaultApi } from "../lib/api";

export type ApiMock = { [K in keyof VaultApi]: MockInstance<VaultApi[K]> };

type ApiResults = {
  [K in keyof VaultApi]: Awaited<ReturnType<VaultApi[K]>>;
};

const DEFAULT_STATUS = {
  hasVault: false,
  unlocked: false,
  biometricUnlock: false,
};

const DEFAULTS: ApiResults = {
  status: DEFAULT_STATUS,
  createVault: DEFAULT_STATUS,
  unlock: { restoredFromBackup: false },
  unlockBiometric: { restoredFromBackup: false },
  lock: undefined,
  enableBiometricUnlock: undefined,
  disableBiometricUnlock: undefined,
  checkSession: DEFAULT_STATUS,
  touchSession: DEFAULT_STATUS,
  verifyBiometric: undefined,
  verifyMasterPassword: undefined,
  listEntries: [],
  searchEntries: [],
  reveal: "",
  copyUsername: undefined,
  copyPassword: undefined,
  copyUrl: undefined,
  saveEntry: {
    id: "mock-entry",
    title: "",
    username: "",
    hasNotes: false,
    url: "",
    favorite: false,
  },
  deleteEntry: undefined,
  generatePassword: "Aa1!Aa1!Aa1!Aa1!Aa1!",
  generatePassphrase: "kata-kata-enam-kata-acak-sekali",
  copyGenerated: undefined,
};

export function installApiMock(overrides: Partial<VaultApi> = {}): ApiMock {
  const spies = {} as Record<keyof VaultApi, MockInstance>;
  const keys = Object.keys(DEFAULTS) as (keyof VaultApi)[];

  for (const key of keys) {
    const spy = vi.spyOn(api, key) as unknown as MockInstance;
    const override = overrides[key];
    if (override !== undefined) {
      spy.mockImplementation(override);
    } else {
      spy.mockResolvedValue(DEFAULTS[key]);
    }
    spies[key] = spy;
  }

  return spies as ApiMock;
}
