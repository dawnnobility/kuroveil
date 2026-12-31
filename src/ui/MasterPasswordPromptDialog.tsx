import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { CircleAlert, LoaderCircle, LockKeyhole } from "lucide-react";
import { motion } from "motion/react";
import { useBackButton } from "../lib/backButton";
import { useI18n } from "../lib/useI18n";
import { useMotionReduced } from "../store/usePrefs";

const SHEET_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export interface MasterPasswordPromptDialogProps {
  title: string;
  description?: string;
  confirmLabel: string;
  busy?: boolean;
  cancelWhileBusy?: boolean;
  error?: string | null;
  onSubmit(password: string): void;
  onCancel(): void;
}

export function MasterPasswordPromptDialog({
  title,
  description,
  confirmLabel,
  busy = false,
  cancelWhileBusy = false,
  error = null,
  onSubmit,
  onCancel,
}: MasterPasswordPromptDialogProps) {
  const canCancel = !busy || cancelWhileBusy;
  const { t } = useI18n();
  const reducedMotion = useMotionReduced();
  const titleId = useId();
  const descriptionId = useId();
  const passwordId = useId();
  const errorId = useId();

  const [password, setPassword] = useState("");
  const passwordRef = useRef<HTMLInputElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useBackButton(() => {
    if (canCancel) onCancel();
  });

  useEffect(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) {
      previousFocusRef.current = active;
    }
    passwordRef.current?.focus();
    return () => {
      const previous = previousFocusRef.current;
      if (previous && previous.isConnected) {
        previous.focus();
      }
    };
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      if (canCancel) onCancel();
    }
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [canCancel, onCancel]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const value = password;
    setPassword("");
    onSubmit(value);
  }

  const descriptionText = description ?? t.sync.prompt.description;
  const initial = reducedMotion ? { opacity: 0 } : { opacity: 0, y: 24 };
  const animate = reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 };
  const transition = reducedMotion
    ? { duration: 0.24 }
    : { duration: 0.24, ease: SHEET_EASE };

  return (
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
          aria-labelledby={titleId}
          aria-describedby={descriptionId}
          aria-busy={busy ? true : undefined}
          data-testid="dialog-kata-sandi-induk"
          className="kv-panel kv-brackets relative flex max-h-[calc(100dvh-2rem)] flex-col"
        >
          <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-5 sm:p-6">
            <div className="flex items-start gap-3">
              <span className="kv-icon-badge" aria-hidden="true">
                <LockKeyhole className="size-5" strokeWidth={1.75} />
              </span>
              <div className="flex min-w-0 flex-col gap-1">
                <p className="kv-eyebrow">{t.sync.prompt.eyebrow}</p>
                <h2
                  id={titleId}
                  className="font-display text-xl leading-tight text-kv-aluminium"
                >
                  {title}
                </h2>
                <p
                  id={descriptionId}
                  className="text-sm leading-relaxed text-kv-fog"
                >
                  {descriptionText}
                </p>
              </div>
            </div>

            {error && (
              <p
                id={errorId}
                role="alert"
                data-testid="galat-sandi-induk"
                className="flex items-start gap-2 rounded-[4px] border border-kv-alert/50 bg-kv-obsidian px-3 py-2 text-sm text-kv-alert"
              >
                <CircleAlert
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0"
                />
                <span>{error}</span>
              </p>
            )}

            <form
              onSubmit={handleSubmit}
              className="flex flex-col gap-3.5"
              noValidate
            >
              <div className="flex flex-col gap-1.5">
                <label htmlFor={passwordId} className="kv-label">
                  {t.sync.prompt.passwordLabel}
                </label>
                <input
                  ref={passwordRef}
                  id={passwordId}
                  data-testid="input-sandi-induk"
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  disabled={busy}
                  autoComplete="current-password"
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? errorId : undefined}
                  className="kv-input"
                />
              </div>

              <div className="flex flex-col gap-2 border-t border-kv-line pt-4">
                <button
                  type="submit"
                  data-testid="tombol-kirim-sandi-induk"
                  disabled={busy}
                  className="kv-btn kv-btn-primary w-full px-4"
                >
                  {busy ? (
                    <LoaderCircle
                      aria-hidden="true"
                      className="kv-spin size-4"
                    />
                  ) : (
                    <LockKeyhole aria-hidden="true" className="size-4" />
                  )}
                  {confirmLabel}
                </button>
                <button
                  type="button"
                  data-testid="tombol-batal-sandi-induk"
                  onClick={() => {
                    if (canCancel) onCancel();
                  }}
                  disabled={!canCancel}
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
