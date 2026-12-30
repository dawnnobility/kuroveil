import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Download, LoaderCircle } from "lucide-react";
import { motion } from "motion/react";
import { api, normalizeError } from "../lib/api";
import { useBackButton } from "../lib/backButton";
import { backupFileName } from "../lib/backup";
import { useCountdown } from "../lib/useCountdown";
import { useI18n } from "../lib/useI18n";
import { useMotionReduced, usePrefs } from "../store/usePrefs";
import { useVault } from "../store/useVault";
import { AttemptError } from "./AttemptError";
import { DossierStamp, WaxSeal } from "./ornaments";

const SHEET_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export interface ExportBackupDialogProps {
  onClose(): void;
}

export function ExportBackupDialog({ onClose }: ExportBackupDialogProps) {
  const { language, t } = useI18n();
  const reducedMotion = useMotionReduced();
  const markBackupExported = usePrefs((state) => state.markBackupExported);
  const handleLocked = useVault((state) => state.handleLocked);
  const showToast = useVault((state) => state.showToast);

  const titleId = useId();
  const passwordId = useId();

  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryUntil, setRetryUntil] = useState<number | null>(null);

  const passwordRef = useRef<HTMLInputElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const mountedRef = useRef(true);

  const cooling = useCountdown(retryUntil) > 0;

  useBackButton(() => {
    if (!pending) onClose();
  });

  useEffect(() => {
    mountedRef.current = true;
    const active = document.activeElement;
    if (active instanceof HTMLElement) {
      previousFocusRef.current = active;
    }
    passwordRef.current?.focus();
    return () => {
      mountedRef.current = false;
      const previous = previousFocusRef.current;
      if (previous && previous.isConnected) {
        previous.focus();
      }
    };
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !pending) {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [pending, onClose]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || cooling) return;
    setError(null);
    setPending(true);
    try {
      const saved = await api.exportBackup(
        password,
        backupFileName(),
        language,
      );
      if (saved !== null) {
        markBackupExported(Date.now());
        showToast(t.toasts.backupExported(saved));
      }
      if (!mountedRef.current) return;
      setPending(false);
      setPassword("");
      onClose();
    } catch (err) {
      if (!mountedRef.current) return;
      setPending(false);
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
          data-testid="dialog-ekspor-cadangan"
          className="kv-panel kv-brackets relative flex max-h-[calc(100dvh-2rem)] flex-col"
        >
          <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-5 sm:p-6">
          <div className="flex items-start gap-3">
            <span className="kv-icon-badge" aria-hidden="true">
              <Download className="size-5" strokeWidth={1.75} />
            </span>
            <div className="flex min-w-0 flex-col gap-1">
              <p className="kv-eyebrow">{t.backup.exportEyebrow}</p>
              <h2
                id={titleId}
                className="font-display text-xl leading-tight text-kv-aluminium"
              >
                {t.backup.exportTitle}
              </h2>
              <p className="text-sm leading-relaxed text-kv-fog">
                {t.backup.exportDescription}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <WaxSeal className="size-7 shrink-0 text-kv-amber" />
            <DossierStamp testId="cap-ekspor">
              {t.ornaments.encrypted}
            </DossierStamp>
          </div>

          <AttemptError error={error} retryUntil={retryUntil} testId="galat-ekspor-cadangan" />

          <form
            onSubmit={(event) => void handleSubmit(event)}
            className="flex flex-col gap-3.5"
            noValidate
          >
            <div className="flex flex-col gap-1.5">
              <label htmlFor={passwordId} className="kv-label">
                {t.backup.exportPassword}
              </label>
              <input
                ref={passwordRef}
                id={passwordId}
                data-testid="input-sandi-ekspor"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                disabled={pending}
                autoComplete="current-password"
                className="kv-input"
              />
            </div>

            <div className="flex flex-col gap-2 border-t border-kv-line pt-4">
              <button
                type="submit"
                data-testid="tombol-ekspor-cadangan"
                disabled={pending || cooling}
                className="kv-btn kv-btn-primary w-full px-4"
              >
                {pending ? (
                  <LoaderCircle aria-hidden="true" className="kv-spin size-4" />
                ) : (
                  <Download aria-hidden="true" className="size-4" />
                )}
                {pending ? t.backup.exporting : t.backup.exportSubmit}
              </button>
              <button
                type="button"
                data-testid="tombol-batal-ekspor"
                onClick={onClose}
                disabled={pending}
                className="kv-btn kv-btn-secondary w-full px-4"
              >
                {t.common.cancel}
              </button>
            </div>
          </form>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
