import { vi, type MockInstance } from "vitest";
import { api, unsupportedError, type VaultApi } from "../lib/api";
import type { EntryMeta, SyncFlowResult, SyncStatusView } from "../lib/types";

export type ApiMock = { [K in keyof VaultApi]: MockInstance<VaultApi[K]> };

type ApiResults = {
  [K in keyof VaultApi]: Awaited<ReturnType<VaultApi[K]>>;
};

const DEFAULT_STATUS = {
  hasVault: false,
  unlocked: false,
  biometricUnlock: false,
};

const DEFAULT_ENTRY_META: EntryMeta = {
  id: "mock-entry",
  kind: "login",
  title: "",
  username: "",
  hasNotes: false,
  url: "",
  favorite: false,
  hasTotp: false,
  tags: [],
  historyCount: 0,
  createdAt: null,
  updatedAt: null,
};

const DEFAULT_CAPABILITIES = {
  biometric: true,
  autofill: true,
  nativeLanguage: true,
  sync: false,
};

const DEFAULT_SYNC_STATUS: SyncStatusView = {
  active: false,
  revision: null,
  dirty: false,
  lastSyncedAt: null,
  pendingKey: false,
  needsWrapChoice: false,
};

export function makeSyncStatus(
  overrides: Partial<SyncStatusView> = {},
): SyncStatusView {
  return { ...DEFAULT_SYNC_STATUS, ...overrides };
}

const DEFAULT_SYNC_FLOW: SyncFlowResult = {
  kind: "done",
  changed: false,
  syncStatus: DEFAULT_SYNC_STATUS,
};

const UNSUPPORTED_SYNC_METHODS: ReadonlySet<keyof VaultApi> = new Set<
  keyof VaultApi
>([
  "syncConnectCode",
  "syncEnable",
  "syncNow",
  "syncJoin",
  "syncRotate",
  "syncReconnect",
  "syncDetachLocal",
  "syncDisable",
  "syncSubmitPassword",
  "syncSubmitWrapChoice",
  "syncCancel",
]);

const DEFAULTS: ApiResults = {
  status: DEFAULT_STATUS,
  createVault: DEFAULT_STATUS,
  unlock: { restoredFromBackup: false },
  unlockBiometric: { restoredFromBackup: false },
  lock: undefined,
  enableBiometricUnlock: undefined,
  disableBiometricUnlock: undefined,
  biometricAvailable: true,
  checkSession: DEFAULT_STATUS,
  touchSession: DEFAULT_STATUS,
  verifyBiometric: undefined,
  verifyMasterPassword: undefined,
  listEntries: [],
  searchEntries: [],
  reveal: "",
  copyUsername: undefined,
  copySecret: undefined,
  entryHistory: [],
  parseOtpauth: { secret: "", algorithm: "SHA1", digits: 6, period: 30 },
  openSite: undefined,
  copyUrl: undefined,
  saveEntry: DEFAULT_ENTRY_META,
  setFavorite: DEFAULT_ENTRY_META,
  deleteEntry: undefined,
  generatePassword: "Aa1!Aa1!Aa1!Aa1!Aa1!",
  generatePassphrase: "kata-kata-enam-kata-acak-sekali",
  copyGenerated: undefined,
  entryTotp: { code: "000000", secondsRemaining: 30 },
  healthReport: { total: 0, weak: [], reused: [], stale: [], no2fa: [] },
  lockSettings: { idleLockMs: 120_000, backgroundGraceMs: 30_000 },
  saveSettings: { idleLockMs: 120_000, backgroundGraceMs: 30_000 },
  changeMasterPassword: undefined,
  autofillStatus: { available: false, enabled: false },
  openAutofillSettings: undefined,
  setNativeLanguage: undefined,
  importPreview: null,
  importApply: { imported: 0, skippedDuplicates: 0 },
  importCancel: undefined,
  exportBackup: null,
  pickBackup: null,
  verifyBackup: { entries: 0, schema: 3, sameVault: false },
  restoreBackup: { mode: "replace", status: DEFAULT_STATUS },
  syncStatus: DEFAULT_SYNC_STATUS,
  syncConnectCode: "",
  syncEnable: DEFAULT_SYNC_FLOW,
  syncNow: DEFAULT_SYNC_FLOW,
  syncJoin: DEFAULT_SYNC_FLOW,
  syncRotate: DEFAULT_SYNC_FLOW,
  syncReconnect: DEFAULT_SYNC_FLOW,
  syncDetachLocal: DEFAULT_SYNC_FLOW,
  syncDisable: DEFAULT_SYNC_FLOW,
  syncSubmitPassword: DEFAULT_SYNC_FLOW,
  syncSubmitWrapChoice: DEFAULT_SYNC_FLOW,
  syncCancel: undefined,
  capabilities: DEFAULT_CAPABILITIES,
  lifecycle: null,
};

export function installApiMock(overrides: Partial<VaultApi> = {}): ApiMock {
  const spies = {} as Record<keyof VaultApi, MockInstance>;
  const keys = Object.keys(DEFAULTS) as (keyof VaultApi)[];

  for (const key of keys) {
    const spy = vi.spyOn(api, key) as unknown as MockInstance;
    const override = overrides[key];
    if (override !== undefined) {
      spy.mockImplementation(override);
    } else if (UNSUPPORTED_SYNC_METHODS.has(key)) {
      spy.mockRejectedValue(unsupportedError());
    } else {
      spy.mockResolvedValue(DEFAULTS[key]);
    }
    spies[key] = spy;
  }

  return spies as ApiMock;
}
