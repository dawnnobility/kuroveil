import { useEffect, useId, useRef, useState } from "react";
import { Check, Palette, RotateCcw, X } from "lucide-react";
import { motion } from "motion/react";
import { api, normalizeError } from "../lib/api";
import { useBackButton } from "../lib/backButton";
import { APP_VERSION } from "../lib/constants";
import type { ImportPreview } from "../lib/types";
import { useI18n } from "../lib/useI18n";
import { useMotionReduced, usePrefs } from "../store/usePrefs";
import { useVault } from "../store/useVault";
import { ChangePasswordDialog } from "./ChangePasswordDialog";
import { ExportBackupDialog } from "./ExportBackupDialog";
import { ImportDialog } from "./ImportDialog";
import { RestoreBackupDialog } from "./RestoreBackupDialog";
import { VerifyBackupDialog } from "./VerifyBackupDialog";
import { WaxSeal } from "./ornaments";
import { AppearanceSettings } from "./settings/AppearanceSettings";
import { AutoLockSection } from "./settings/AutoLockSection";
import { AutofillSection } from "./settings/AutofillSection";
import { GeneratorDefaults } from "./settings/GeneratorDefaults";
import { SyncSection } from "./settings/SyncSection";
import { VaultActionsSettings } from "./settings/VaultActionsSettings";

const SHEET_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export interface SettingsPanelProps {
  onClose(): void;
}

export function SettingsPanel({ onClose }: SettingsPanelProps) {
  const { t } = useI18n();
  const reducedMotion = useMotionReduced();
  const language = usePrefs((state) => state.language);
  const resetPrefs = usePrefs((state) => state.resetPrefs);
  const phase = useVault((state) => state.phase);
  const unlocked = phase === "unlocked";
  const capabilities = useVault((state) => state.capabilities);
  const handleLocked = useVault((state) => state.handleLocked);
  const showToast = useVault((state) => state.showToast);

  const [dialog, setDialog] = useState<
    "password" | "export" | "restore" | "verify" | "import" | null
  >(null);
  const [verifyJson, setVerifyJson] = useState<string | null>(null);
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(
    null,
  );
  const [syncOverlay, setSyncOverlay] = useState(false);
  const mountedRef = useRef(true);

  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useBackButton(onClose);

  useEffect(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) {
      previousFocusRef.current = active;
    }
    closeRef.current?.focus();
    return () => {
      const previous = previousFocusRef.current;
      if (previous && previous.isConnected) {
        previous.focus();
      }
    };
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && dialog === null && !syncOverlay) {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [dialog, syncOverlay, onClose]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  function handleSessionLocked() {
    handleLocked();
    onClose();
  }

  async function handleVerifyPick() {
    try {
      const json = await api.pickBackup(language);
      if (!mountedRef.current) return;
      if (json === null) return;
      setVerifyJson(json);
      setDialog("verify");
    } catch (err) {
      if (!mountedRef.current) return;
      const normalized = normalizeError(err);
      if (normalized.code === "LOCKED") {
        handleSessionLocked();
        return;
      }
      showToast(normalized.message);
    }
  }

  async function handleImportPick() {
    try {
      const preview = await api.importPreview(language);
      if (!mountedRef.current) return;
      if (preview === null) return;
      setImportPreview(preview);
      setDialog("import");
    } catch (err) {
      if (!mountedRef.current) return;
      const normalized = normalizeError(err);
      if (normalized.code === "LOCKED") {
        handleSessionLocked();
        return;
      }
      showToast(normalized.message);
    }
  }

  const initial = reducedMotion ? { opacity: 0 } : { opacity: 0, y: 24 };
  const animate = reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 };
  const transition = reducedMotion
    ? { duration: 0.24 }
    : { duration: 0.24, ease: SHEET_EASE };

  return (
    <>
      <div
        inert={dialog !== null}
        aria-hidden={dialog !== null ? true : undefined}
        className="kv-scrim fixed inset-0 z-50 flex items-end justify-center overflow-y-auto px-4 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:items-center sm:p-6"
      >
        <motion.div
          initial={initial}
          animate={animate}
          transition={transition}
          className="w-full max-w-[520px]"
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            data-testid="panel-pengaturan"
            className="kv-panel kv-brackets relative flex max-h-[calc(100dvh-2rem)] flex-col"
          >
            <div className="flex min-h-0 flex-col gap-5 overflow-y-auto p-5 sm:p-6">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <span className="kv-icon-badge" aria-hidden="true">
                    <Palette className="size-5" strokeWidth={1.75} />
                  </span>
                  <div className="flex min-w-0 flex-col gap-1">
                    <p className="kv-eyebrow">{t.settings.eyebrow}</p>
                    <h2
                      id={titleId}
                      className="font-display text-2xl leading-tight text-kv-aluminium"
                    >
                      {t.settings.title}
                    </h2>
                  </div>
                </div>
                <button
                  ref={closeRef}
                  type="button"
                  aria-label={t.settings.close}
                  data-testid="tombol-tutup-pengaturan"
                  onClick={onClose}
                  className="kv-icon-btn"
                >
                  <X aria-hidden="true" className="size-4" />
                </button>
              </div>

              <AppearanceSettings />
              <GeneratorDefaults />

              {unlocked && (
                <>
                  <AutoLockSection onSessionLocked={handleSessionLocked} />
                  <VaultActionsSettings
                    onOpenChangePassword={() => setDialog("password")}
                    onOpenExport={() => setDialog("export")}
                    onOpenRestore={() => setDialog("restore")}
                    onVerifyBackup={() => void handleVerifyPick()}
                    onImport={() => void handleImportPick()}
                  />
                  {capabilities.autofill && (
                    <AutofillSection onSessionLocked={handleSessionLocked} />
                  )}
                  {capabilities.sync && (
                    <SyncSection
                      onOverlayChange={setSyncOverlay}
                      onSessionLocked={handleSessionLocked}
                    />
                  )}
                </>
              )}

              <div className="flex flex-col gap-2 border-t border-kv-line pt-4">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="tombol-reset-pengaturan"
                    onClick={resetPrefs}
                    className="kv-btn kv-btn-quiet min-h-11 px-3"
                  >
                    <RotateCcw aria-hidden="true" className="size-4" />
                    {t.settings.reset}
                  </button>
                  <button
                    type="button"
                    data-testid="tombol-selesai-pengaturan"
                    onClick={onClose}
                    className="kv-btn kv-btn-primary ml-auto min-h-11 px-4"
                  >
                    <Check aria-hidden="true" className="size-4" />
                    {t.settings.done}
                  </button>
                </div>
                <div className="flex items-center gap-3 pt-1">
                  <WaxSeal className="size-9 shrink-0 text-kv-amber" />
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <p className="font-mono text-xs font-medium uppercase tracking-[0.12em] text-kv-amber">
                      {t.ornaments.version(APP_VERSION)}
                    </p>
                    <p
                      data-testid="footer-suite"
                      className="text-xs leading-relaxed text-kv-fog"
                    >
                      {t.ornaments.footerSuite}
                    </p>
                  </div>
                </div>
                <p className="text-xs text-kv-fog">
                  {t.settings.storedNote}
                </p>
              </div>
            </div>
          </section>
        </motion.div>
      </div>
      {dialog === "password" && (
        <ChangePasswordDialog onClose={() => setDialog(null)} />
      )}
      {dialog === "export" && (
        <ExportBackupDialog onClose={() => setDialog(null)} />
      )}
      {dialog === "restore" && (
        <RestoreBackupDialog allowMerge onClose={() => setDialog(null)} />
      )}
      {dialog === "verify" && verifyJson !== null && (
        <VerifyBackupDialog
          backupJson={verifyJson}
          onClose={() => {
            setDialog(null);
            setVerifyJson(null);
          }}
        />
      )}
      {dialog === "import" && importPreview !== null && (
        <ImportDialog
          preview={importPreview}
          onClose={() => {
            setDialog(null);
            setImportPreview(null);
          }}
        />
      )}
    </>
  );
}
