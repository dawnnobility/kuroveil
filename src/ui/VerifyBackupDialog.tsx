import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { LoaderCircle, ShieldCheck } from "lucide-react";
import { motion } from "motion/react";
import { api, normalizeError } from "../lib/api";
import { useBackButton } from "../lib/backButton";
import { useCountdown } from "../lib/useCountdown";
import { useI18n } from "../lib/useI18n";
import type { BackupCheck } from "../lib/types";
import { useMotionReduced } from "../store/usePrefs";
import { useVault } from "../store/useVault";
import { AttemptError } from "./AttemptError";

const SHEET_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export interface VerifyBackupDialogProps {
  backupJson: string;
  onClose(): void;
}

export function VerifyBackupDialog({
  backupJson,
  onClose,
}: VerifyBackupDialogProps) {
  const { t } = useI18n();
  const reducedMotion = useMotionReduced();
  const handleLocked = useVault((state) => state.handleLocked);

  const titleId = useId();
  const passwordId = useId();

  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<BackupCheck | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retryUntil, setRetryUntil] = useState<number | null>(null);

  const passwordRef = useRef<HTMLInputElement>(null);
  const closeResultRef = useRef<HTMLButtonElement>(null);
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
    if (result !== null) {
      closeResultRef.current?.focus();
    }
  }, [result]);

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
      const check = await api.verifyBackup(backupJson, password);
      if (!mountedRef.current) return;
      setPending(false);
      setPassword("");
      setResult(check);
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
          data-testid="dialog-uji-cadangan"
          className="kv-panel kv-brackets relative flex max-h-[calc(100dvh-2rem)] flex-col"
        >
          <span className="kv-keyline" />
          <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-5 sm:p-6">
          <div className="flex items-start gap-3">
            <span className="kv-icon-badge" aria-hidden="true">
              <ShieldCheck className="size-5" strokeWidth={1.75} />
            </span>
            <div className="flex min-w-0 flex-col gap-1">
              <p className="kv-eyebrow">{t.backup.verifyEyebrow}</p>
              <h2
                id={titleId}
                className="font-display text-xl leading-tight text-kv-aluminium"
              >
                {t.backup.verifyTitle}
              </h2>
              <p className="text-sm leading-relaxed text-kv-fog">
                {t.backup.verifyDescription}
              </p>
            </div>
          </div>

          {result !== null ? (
            <div
              data-testid="hasil-uji-cadangan"
              className="flex flex-col gap-3 border-t border-kv-line pt-4"
            >
              <div className="flex flex-wrap gap-2">
                <span className="rounded-[3px] border border-kv-steel bg-kv-obsidian px-2.5 py-1 font-mono text-xs text-kv-aluminium">
                  {t.backup.verifyEntries(result.entries)}
                </span>
                <span className="rounded-[3px] border border-kv-steel bg-kv-obsidian px-2.5 py-1 font-mono text-xs text-kv-aluminium">
                  {t.backup.verifySchema(result.schema)}
                </span>
              </div>
              <p className="text-sm text-kv-fog">
                {result.sameVault
                  ? t.backup.fromSameVault
                  : t.backup.fromOtherVault}
              </p>
              <button
                ref={closeResultRef}
                type="button"
                data-testid="tombol-tutup-uji-cadangan"
                onClick={onClose}
                className="kv-btn kv-btn-primary w-full px-4"
              >
                {t.common.close}
              </button>
            </div>
          ) : (
            <>
              <AttemptError
                error={error}
                retryUntil={retryUntil}
                testId="galat-uji-cadangan"
              />
              <form
                onSubmit={(event) => void handleSubmit(event)}
                className="flex flex-col gap-3.5"
                noValidate
              >
                <div className="flex flex-col gap-1.5">
                  <label htmlFor={passwordId} className="kv-label">
                    {t.backup.verifyPassword}
                  </label>
                  <input
                    ref={passwordRef}
                    id={passwordId}
                    data-testid="input-sandi-uji-cadangan"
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
                    data-testid="tombol-submit-uji-cadangan"
                    disabled={pending || cooling}
                    className="kv-btn kv-btn-primary w-full px-4"
                  >
                    {pending ? (
                      <LoaderCircle
                        aria-hidden="true"
                        className="kv-spin size-4"
                      />
                    ) : (
                      <ShieldCheck aria-hidden="true" className="size-4" />
                    )}
                    {pending ? t.backup.verifying : t.backup.verifySubmit}
                  </button>
                  <button
                    type="button"
                    data-testid="tombol-batal-uji-cadangan"
                    onClick={onClose}
                    disabled={pending}
                    className="kv-btn kv-btn-secondary w-full px-4"
                  >
                    {t.common.cancel}
                  </button>
                </div>
              </form>
            </>
          )}
          </div>
        </div>
      </motion.div>
    </div>
  );
}
