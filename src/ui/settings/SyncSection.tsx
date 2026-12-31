import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  CircleAlert,
  CloudFog,
  Copy,
  Eye,
  Link2,
  LoaderCircle,
  LockKeyhole,
  RefreshCw,
  TriangleAlert,
} from "lucide-react";
import { motion } from "motion/react";
import { normalizeError } from "../../lib/api";
import { errorCodeMessage } from "../../lib/i18n";
import { useI18n } from "../../lib/useI18n";
import { useMotionReduced } from "../../store/usePrefs";
import { useVault } from "../../store/useVault";
import { ConfirmDialog } from "../ConfirmDialog";
import { MasterPasswordPromptDialog } from "../MasterPasswordPromptDialog";
import { SyncJoinForm } from "../SyncJoinForm";

const SHEET_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

type SyncDialog =
  | { kind: "enable" }
  | { kind: "reveal"; thenCopy: boolean }
  | { kind: "rotate" }
  | { kind: "reconnect" }
  | { kind: "reconnectPassword"; code: string }
  | { kind: "detachConfirm" }
  | { kind: "disableConfirm" }
  | { kind: "disable" };

export interface SyncSectionProps {
  onOverlayChange?: (open: boolean) => void;
  onSessionLocked?: () => void;
}

export function SyncSection({
  onOverlayChange,
  onSessionLocked,
}: SyncSectionProps = {}) {
  const { language, t } = useI18n();
  const reducedMotion = useMotionReduced();
  const syncStatus = useVault((state) => state.syncStatus);
  const syncRunning = useVault((state) => state.syncRunning);
  const syncErrorCode = useVault((state) => state.syncErrorCode);
  const syncEnable = useVault((state) => state.syncEnable);
  const syncNow = useVault((state) => state.syncNow);
  const syncRotate = useVault((state) => state.syncRotate);
  const syncReconnect = useVault((state) => state.syncReconnect);
  const syncDetachLocal = useVault((state) => state.syncDetachLocal);
  const syncDisable = useVault((state) => state.syncDisable);
  const syncRevealCode = useVault((state) => state.revealSyncCode);
  const showToast = useVault((state) => state.showToast);
  const handleLocked = useVault((state) => state.handleLocked);

  const [dialog, setDialog] = useState<SyncDialog | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [connectCode, setConnectCode] = useState<string | null>(null);
  const [revealBusy, setRevealBusy] = useState(false);
  const mountedRef = useRef(true);
  const revealInFlightRef = useRef(false);
  const revealGenerationRef = useRef(0);
  const reconnectTitleId = useId();

  const active = syncStatus.active;
  const showCodeBlock =
    active &&
    syncStatus.revision !== null &&
    !syncStatus.pendingKey &&
    syncErrorCode !== "SYNC_UNAUTHORIZED";
  const canRotate =
    active && syncStatus.revision !== null && !syncStatus.pendingKey;
  const canDisable = active && syncStatus.revision !== null;
  const overlayOpen = dialog !== null;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      revealGenerationRef.current += 1;
    };
  }, []);

  useEffect(() => {
    onOverlayChange?.(overlayOpen);
  }, [overlayOpen, onOverlayChange]);

  useEffect(
    () => () => {
      onOverlayChange?.(false);
    },
    [onOverlayChange],
  );

  useEffect(() => {
    if (!showCodeBlock) setConnectCode(null);
  }, [showCodeBlock]);

  useEffect(() => {
    if (dialog?.kind !== "reconnect") return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      if (!syncRunning) {
        setDialog(null);
        setDialogError(null);
      }
    }
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [dialog, syncRunning]);

  function closeSyncDialog() {
    revealGenerationRef.current += 1;
    revealInFlightRef.current = false;
    setRevealBusy(false);
    setDialog(null);
    setDialogError(null);
  }

  function handleLockedError() {
    closeSyncDialog();
    setConnectCode(null);
    if (onSessionLocked) onSessionLocked();
    else handleLocked();
  }

  function applyActionResultError() {
    const state = useVault.getState();
    if (state.phase !== "unlocked") {
      handleLockedError();
      return;
    }
    const code = state.syncErrorCode ?? "SYNC_BUSY";
    setDialogError(errorCodeMessage(code, language));
  }

  function openDialog(next: SyncDialog) {
    setDialogError(null);
    setDialog(next);
  }

  async function handlePasswordSubmit(password: string) {
    const current = dialog;
    if (current === null) return;

    if (current.kind === "reveal") {
      if (revealInFlightRef.current) return;
      const generation = revealGenerationRef.current;
      const isStale = () =>
        !mountedRef.current || generation !== revealGenerationRef.current;
      revealInFlightRef.current = true;
      setRevealBusy(true);
      let code: string;
      try {
        code = await syncRevealCode(password);
      } catch (err) {
        if (isStale()) return;
        revealInFlightRef.current = false;
        setRevealBusy(false);
        const normalized = normalizeError(err);
        if (normalized.code === "LOCKED") {
          handleLockedError();
          return;
        }
        setConnectCode(null);
        const errorCode =
          normalized.code === "UNKNOWN" ? "INTERNAL" : normalized.code;
        setDialogError(errorCodeMessage(errorCode, language));
        return;
      }
      if (isStale()) return;
      revealInFlightRef.current = false;
      setRevealBusy(false);
      if (current.thenCopy) {
        closeSyncDialog();
        let copied = false;
        try {
          await navigator.clipboard.writeText(code);
          copied = true;
        } catch {
          copied = false;
        }
        if (!mountedRef.current) return;
        setConnectCode(null);
        showToast(copied ? t.sync.codeCopied : t.sync.codeCopyFailed);
      } else {
        setConnectCode(code);
        closeSyncDialog();
      }
      return;
    }

    let result = null;
    if (current.kind === "enable") {
      result = await syncEnable(password);
    } else if (current.kind === "rotate") {
      result = await syncRotate(password);
    } else if (current.kind === "reconnectPassword") {
      result = await syncReconnect(current.code, password);
    } else if (current.kind === "disable") {
      result = await syncDisable(password);
    } else {
      return;
    }
    if (!mountedRef.current) return;
    if (result !== null) {
      setConnectCode(null);
      closeSyncDialog();
    } else {
      applyActionResultError();
    }
  }

  async function handleDetach() {
    const result = await syncDetachLocal();
    if (!mountedRef.current) return;
    setConnectCode(null);
    closeSyncDialog();
    if (result === null && useVault.getState().phase !== "unlocked") {
      handleLockedError();
    }
  }

  const statusText = syncRunning
    ? t.sync.status.syncing
    : syncStatus.pendingKey
      ? t.sync.status.pendingKey
      : syncStatus.revision === null
        ? t.sync.status.waitingFirstUpload
        : syncStatus.dirty
          ? t.sync.status.pendingChanges
          : t.sync.status.synced;

  const passwordDialog = (() => {
    if (dialog === null) return null;
    switch (dialog.kind) {
      case "enable":
        return {
          title: t.sync.dialogs.enableTitle,
          description: t.sync.dialogs.enableDescription,
          confirmLabel: t.sync.dialogs.enableConfirm,
        };
      case "reveal":
        return {
          title: dialog.thenCopy
            ? t.sync.dialogs.codeCopyTitle
            : t.sync.dialogs.codeTitle,
          description: t.sync.dialogs.codeDescription,
          confirmLabel: t.sync.dialogs.codeConfirm,
        };
      case "rotate":
        return {
          title: t.sync.dialogs.rotateTitle,
          description: t.sync.dialogs.rotateDescription,
          confirmLabel: t.sync.dialogs.rotateConfirm,
        };
      case "reconnectPassword":
        return {
          title: t.sync.reconnectTitle,
          description: t.sync.dialogs.reconnectDescription,
          confirmLabel: t.sync.dialogs.reconnectConfirm,
        };
      case "disable":
        return {
          title: t.sync.disableTitle,
          description: t.sync.dialogs.disableDescription,
          confirmLabel: t.sync.dialogs.disableConfirm,
        };
      default:
        return null;
    }
  })();

  const initial = reducedMotion ? { opacity: 0 } : { opacity: 0, y: 24 };
  const animate = reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 };
  const transition = reducedMotion
    ? { duration: 0.24 }
    : { duration: 0.24, ease: SHEET_EASE };

  return (
    <>
      <fieldset
        data-testid="bagian-sinkronisasi"
        className="min-w-0 border-t border-kv-line pt-3"
      >
        <legend className="kv-label px-1.5">{t.sync.legend}</legend>
        <div className="mt-1 flex flex-col gap-3">
          {!active ? (
            <>
              <p className="text-sm leading-relaxed text-kv-fog">
                {t.sync.inactiveIntro}
              </p>
              <div>
                <button
                  type="button"
                  data-testid="tombol-aktifkan-sinkronisasi"
                  onClick={() => {
                    setConnectCode(null);
                    openDialog({ kind: "enable" });
                  }}
                  className="kv-btn kv-btn-primary min-h-11 px-4"
                >
                  <CloudFog aria-hidden="true" className="size-4" />
                  {t.sync.enable}
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p
                  data-testid="status-sinkronisasi"
                  role="status"
                  className="flex items-center gap-2 rounded-[4px] border border-kv-line bg-kv-obsidian/60 px-3 py-2.5 text-sm text-kv-aluminium"
                >
                  {syncRunning ? (
                    <LoaderCircle
                      aria-hidden="true"
                      className="kv-spin size-4 shrink-0 text-kv-amber"
                    />
                  ) : (
                    <CloudFog
                      aria-hidden="true"
                      className="size-4 shrink-0 text-kv-amber"
                    />
                  )}
                  {statusText}
                </p>
                <button
                  type="button"
                  data-testid="tombol-sinkronkan-sekarang"
                  onClick={() => void syncNow()}
                  disabled={syncRunning}
                  className="kv-btn kv-btn-secondary min-h-11 px-3"
                >
                  {syncRunning ? (
                    <LoaderCircle
                      aria-hidden="true"
                      className="kv-spin size-4"
                    />
                  ) : (
                    <RefreshCw aria-hidden="true" className="size-4" />
                  )}
                  {t.sync.syncNow}
                </button>
              </div>

              {syncErrorCode && syncErrorCode !== "SYNC_UNAUTHORIZED" && (
                <p
                  role="alert"
                  data-testid="galat-sinkronisasi"
                  className="flex items-start gap-2 rounded-[4px] border border-kv-alert/50 bg-kv-obsidian px-3 py-2 text-sm text-kv-alert"
                >
                  <CircleAlert
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0"
                  />
                  <span>{errorCodeMessage(syncErrorCode, language)}</span>
                </p>
              )}

              {syncErrorCode === "SYNC_UNAUTHORIZED" && (
                <div
                  role="alert"
                  data-testid="peringatan-kode-perlu-diperbarui"
                  className="flex flex-col gap-2.5 rounded-[4px] border border-kv-alert/50 bg-kv-obsidian px-3 py-3 text-sm"
                >
                  <div className="flex items-start gap-2">
                    <TriangleAlert
                      aria-hidden="true"
                      className="mt-0.5 size-4 shrink-0 text-kv-alert"
                    />
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <p className="font-medium text-kv-alert">
                        {t.sync.unauthorizedTitle}
                      </p>
                      <p className="leading-relaxed text-kv-fog">
                        {errorCodeMessage("SYNC_UNAUTHORIZED", language)}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      data-testid="tombol-hubungkan-ulang"
                      onClick={() => {
                        setConnectCode(null);
                        openDialog({ kind: "reconnect" });
                      }}
                      className="kv-btn kv-btn-primary min-h-11 px-3"
                    >
                      <Link2 aria-hidden="true" className="size-4" />
                      {t.sync.reconnect}
                    </button>
                    <button
                      type="button"
                      data-testid="tombol-lepas-sinkronisasi"
                      onClick={() => {
                        setConnectCode(null);
                        openDialog({ kind: "detachConfirm" });
                      }}
                      className="kv-btn kv-btn-secondary min-h-11 px-3"
                    >
                      {t.sync.detach}
                    </button>
                  </div>
                </div>
              )}

              {showCodeBlock && (
                <div className="flex flex-col gap-2 rounded-[4px] border border-kv-line bg-kv-obsidian/60 p-3">
                  <p className="kv-label">{t.sync.codeLegend}</p>
                  <p
                    data-testid="kode-penghubung"
                    aria-label={
                      connectCode === null
                        ? t.sync.codeHiddenLabel
                        : t.sync.codeLegend
                    }
                    className="break-all rounded-[4px] border border-kv-line bg-kv-obsidian px-3 py-2 font-mono text-sm text-kv-aluminium"
                  >
                    {connectCode ?? "••••••"}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      data-testid="tombol-lihat-kode"
                      onClick={() => {
                        setConnectCode(null);
                        openDialog({ kind: "reveal", thenCopy: false });
                      }}
                      className="kv-btn kv-btn-secondary min-h-11 px-3"
                    >
                      <Eye aria-hidden="true" className="size-4" />
                      {t.sync.showCode}
                    </button>
                    <button
                      type="button"
                      data-testid="tombol-salin-kode"
                      onClick={() => {
                        setConnectCode(null);
                        openDialog({ kind: "reveal", thenCopy: true });
                      }}
                      className="kv-btn kv-btn-secondary min-h-11 px-3"
                    >
                      <Copy aria-hidden="true" className="size-4" />
                      {t.sync.copyCode}
                    </button>
                  </div>
                  <p className="text-xs leading-relaxed text-kv-fog">
                    {t.sync.codeWarning}
                  </p>
                </div>
              )}

              <div className="flex flex-col gap-2 border-t border-kv-line pt-3">
                <p className="kv-label">{t.sync.advancedLegend}</p>
                <div className="flex flex-wrap gap-2">
                  {canRotate && (
                    <button
                      type="button"
                      data-testid="tombol-ganti-kode"
                      onClick={() => {
                        setConnectCode(null);
                        openDialog({ kind: "rotate" });
                      }}
                      className="kv-btn kv-btn-quiet min-h-11 px-3"
                    >
                      <LockKeyhole aria-hidden="true" className="size-4" />
                      {t.sync.rotate}
                    </button>
                  )}
                  {syncErrorCode !== "SYNC_UNAUTHORIZED" && (
                    <>
                      <button
                        type="button"
                        data-testid="tombol-hubungkan-ulang"
                        onClick={() => {
                          setConnectCode(null);
                          openDialog({ kind: "reconnect" });
                        }}
                        className="kv-btn kv-btn-quiet min-h-11 px-3"
                      >
                        <Link2 aria-hidden="true" className="size-4" />
                        {t.sync.reconnect}
                      </button>
                      <button
                        type="button"
                        data-testid="tombol-lepas-sinkronisasi"
                        onClick={() => {
                          setConnectCode(null);
                          openDialog({ kind: "detachConfirm" });
                        }}
                        className="kv-btn kv-btn-quiet min-h-11 px-3"
                      >
                        {t.sync.detach}
                      </button>
                    </>
                  )}
                  {canDisable && (
                    <button
                      type="button"
                      data-testid="tombol-matikan-sinkronisasi"
                      onClick={() => {
                        setConnectCode(null);
                        openDialog({ kind: "disableConfirm" });
                      }}
                      className="kv-btn kv-btn-quiet min-h-11 px-3"
                    >
                      {t.sync.disable}
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </fieldset>

      {createPortal(
        <>
          {passwordDialog !== null && (
            <MasterPasswordPromptDialog
              title={passwordDialog.title}
              description={passwordDialog.description}
              confirmLabel={passwordDialog.confirmLabel}
              busy={syncRunning || revealBusy}
              cancelWhileBusy={dialog?.kind === "reveal"}
              error={dialogError}
              onSubmit={(password) => void handlePasswordSubmit(password)}
              onCancel={closeSyncDialog}
            />
          )}

          {dialog?.kind === "reconnect" && (
            <div className="kv-scrim fixed inset-0 z-[80] flex items-end justify-center overflow-y-auto px-4 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:items-center sm:p-6">
              <motion.div
                initial={initial}
                animate={animate}
                transition={transition}
                className="w-full max-w-[440px]"
              >
                <div
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby={reconnectTitleId}
                  data-testid="dialog-hubungkan-ulang"
                  className="kv-panel kv-brackets relative flex max-h-[calc(100dvh-2rem)] flex-col"
                >
                  <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-5 sm:p-6">
                    <div className="flex items-start gap-3">
                      <span className="kv-icon-badge" aria-hidden="true">
                        <Link2 className="size-5" strokeWidth={1.75} />
                      </span>
                      <div className="flex min-w-0 flex-col gap-1">
                        <p className="kv-eyebrow">{t.sync.legend}</p>
                        <h2
                          id={reconnectTitleId}
                          className="font-display text-xl leading-tight text-kv-aluminium"
                        >
                          {t.sync.reconnectTitle}
                        </h2>
                        <p className="text-sm leading-relaxed text-kv-fog">
                          {t.sync.reconnectDescription}
                        </p>
                      </div>
                    </div>
                    <SyncJoinForm
                      busy={syncRunning}
                      error={null}
                      onJoin={(code) => {
                        setDialogError(null);
                        setDialog({ kind: "reconnectPassword", code });
                      }}
                      onCancel={closeSyncDialog}
                    />
                  </div>
                </div>
              </motion.div>
            </div>
          )}

          {dialog?.kind === "detachConfirm" && (
            <ConfirmDialog
              title={t.sync.detachTitle}
              message={t.sync.detachMessage}
              confirmLabel={t.sync.detachConfirm}
              busy={syncRunning}
              onConfirm={() => void handleDetach()}
              onCancel={closeSyncDialog}
            />
          )}

          {dialog?.kind === "disableConfirm" && (
            <ConfirmDialog
              title={t.sync.disableTitle}
              message={t.sync.disableMessage}
              confirmLabel={t.sync.disableConfirm}
              busy={syncRunning}
              onConfirm={() => openDialog({ kind: "disable" })}
              onCancel={closeSyncDialog}
            />
          )}
        </>,
        document.body,
      )}
    </>
  );
}
