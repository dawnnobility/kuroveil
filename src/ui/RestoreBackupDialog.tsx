import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { FolderOpen, LoaderCircle, RotateCcw, TriangleAlert } from "lucide-react";
import { motion } from "motion/react";
import { api, normalizeError } from "../lib/api";
import { useBackButton } from "../lib/backButton";
import { useCountdown } from "../lib/useCountdown";
import { useI18n } from "../lib/useI18n";
import { useMotionReduced } from "../store/usePrefs";
import { useVault } from "../store/useVault";
import { AttemptError } from "./AttemptError";

const SHEET_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export interface RestoreBackupDialogProps {
  onClose(): void;
  onRestored?: () => void;
}

export function RestoreBackupDialog({
  onClose,
  onRestored,
}: RestoreBackupDialogProps) {
  const { t } = useI18n();
  const reducedMotion = useMotionReduced();
  const handleLocked = useVault((state) => state.handleLocked);
  const handleRestored = useVault((state) => state.handleRestored);

  const titleId = useId();
  const passwordId = useId();

  const [backupJson, setBackupJson] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [picking, setPicking] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryUntil, setRetryUntil] = useState<number | null>(null);

  const passwordRef = useRef<HTMLInputElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const mountedRef = useRef(true);

  const busy = picking || restoring;
  const cooling = useCountdown(retryUntil) > 0;

  useBackButton(() => {
    if (!busy) onClose();
  });

  useEffect(() => {
    mountedRef.current = true;
    const active = document.activeElement;
    if (active instanceof HTMLElement) {
      previousFocusRef.current = active;
    }
    return () => {
      mountedRef.current = false;
      const previous = previousFocusRef.current;
      if (previous && previous.isConnected) {
        previous.focus();
      }
    };
  }, []);

  useEffect(() => {
    if (backupJson !== null) {
      passwordRef.current?.focus();
    }
  }, [backupJson]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [busy, onClose]);

  function handleFailure(err: unknown) {
    if (!mountedRef.current) return;
    const normalized = normalizeError(err);
    if (normalized.code === "LOCKED") {
      handleLocked();
      onClose();
      return;
    }
    if (
      normalized.code === "TOO_MANY_ATTEMPTS" &&
      normalized.retryAfterSeconds !== null
    ) {
      setError(null);
      setRetryUntil(Date.now() + normalized.retryAfterSeconds * 1000);
      return;
    }
    setError(normalized.message);
  }

  async function handlePick() {
    if (busy) return;
    setError(null);
    setPicking(true);
    try {
      const json = await api.pickBackup();
      if (!mountedRef.current) return;
      setPicking(false);
      if (json === null) return;
      setBackupJson(json);
    } catch (err) {
      if (!mountedRef.current) return;
      setPicking(false);
      handleFailure(err);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || cooling || backupJson === null) return;
    setError(null);
    setRestoring(true);
    try {
      const status = await api.restoreBackup(backupJson, password);
      if (!mountedRef.current) return;
      setRestoring(false);
      setPassword("");
      handleRestored(status);
      onClose();
      onRestored?.();
    } catch (err) {
      if (!mountedRef.current) return;
      setRestoring(false);
      handleFailure(err);
    }
  }

  const initial = reducedMotion ? { opacity: 0 } : { opacity: 0, y: 24 };
  const animate = reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 };
  const transition = reducedMotion
    ? { duration: 0.24 }
    : { duration: 0.24, ease: SHEET_EASE };

  return (
    <div className="kv-scrim fixed inset-0 z-[60] flex items-end justify-center overflow-y-auto px-4 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:items-center sm:p-6">
      <motion.div
        initial={initial}
        animate={animate}
        transition={transition}
        className="w-full max-w-[440px]"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          data-testid="dialog-pulihkan-cadangan"
          className="kv-panel kv-brackets relative flex max-h-[calc(100dvh-2rem)] flex-col gap-4 overflow-y-auto p-5 sm:p-6"
        >
          <span className="kv-keyline" />
          <div className="flex items-start gap-3">
            <span className="kv-icon-badge" aria-hidden="true">
              <RotateCcw className="size-5" strokeWidth={1.75} />
            </span>
            <div className="flex min-w-0 flex-col gap-1">
              <p className="kv-eyebrow">{t.backup.restoreEyebrow}</p>
              <h2
                id={titleId}
                className="font-display text-xl leading-tight text-kv-aluminium"
              >
                {t.backup.restoreTitle}
              </h2>
              <p className="text-sm leading-relaxed text-kv-fog">
                {t.backup.restoreDescription}
              </p>
            </div>
          </div>

          <p className="flex items-start gap-2 rounded-[4px] border border-kv-alert/50 bg-kv-obsidian px-3 py-2 text-sm text-kv-alert">
            <TriangleAlert
              aria-hidden="true"
              strokeWidth={1.75}
              className="mt-0.5 size-4 shrink-0"
            />
            <span>{t.backup.restoreWarning}</span>
          </p>

          <AttemptError error={error} retryUntil={retryUntil} testId="galat-pulihkan-cadangan" />

          {backupJson === null ? (
            <div className="flex flex-col gap-2 border-t border-kv-line pt-4">
              <button
                type="button"
                data-testid="tombol-pilih-cadangan"
                onClick={() => void handlePick()}
                disabled={picking}
                className="kv-btn kv-btn-primary w-full px-4"
              >
                {picking ? (
                  <LoaderCircle aria-hidden="true" className="kv-spin size-4" />
                ) : (
                  <FolderOpen aria-hidden="true" className="size-4" />
                )}
                {picking ? t.backup.picking : t.backup.restorePick}
              </button>
              <button
                type="button"
                data-testid="tombol-batal-pulihkan"
                onClick={onClose}
                disabled={picking}
                className="kv-btn kv-btn-secondary w-full px-4"
              >
                {t.common.cancel}
              </button>
            </div>
          ) : (
            <form
              onSubmit={(event) => void handleSubmit(event)}
              className="flex flex-col gap-3.5"
              noValidate
            >
              <div className="flex flex-col gap-1.5">
                <label htmlFor={passwordId} className="kv-label">
                  {t.backup.restorePassword}
                </label>
                <input
                  ref={passwordRef}
                  id={passwordId}
                  data-testid="input-sandi-pulihkan"
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  disabled={restoring}
                  autoComplete="current-password"
                  className="kv-input"
                />
              </div>
              <div className="flex flex-col gap-2 border-t border-kv-line pt-4">
                <button
                  type="submit"
                  data-testid="tombol-pulihkan-cadangan"
                  disabled={restoring || cooling}
                  className="kv-btn kv-btn-primary w-full px-4"
                >
                  {restoring ? (
                    <LoaderCircle aria-hidden="true" className="kv-spin size-4" />
                  ) : (
                    <RotateCcw aria-hidden="true" className="size-4" />
                  )}
                  {restoring ? t.backup.restoring : t.backup.restoreSubmit}
                </button>
                <button
                  type="button"
                  data-testid="tombol-batal-pulihkan"
                  onClick={onClose}
                  disabled={restoring}
                  className="kv-btn kv-btn-secondary w-full px-4"
                >
                  {t.common.cancel}
                </button>
              </div>
            </form>
          )}
        </div>
      </motion.div>
    </div>
  );
}
