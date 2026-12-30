import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Check, KeyRound, LoaderCircle } from "lucide-react";
import { motion } from "motion/react";
import { api, normalizeError } from "../lib/api";
import { useBackButton } from "../lib/backButton";
import { useCountdown } from "../lib/useCountdown";
import { useI18n } from "../lib/useI18n";
import { useMotionReduced } from "../store/usePrefs";
import { useVault } from "../store/useVault";
import { AttemptError } from "./AttemptError";

const SHEET_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export interface ChangePasswordDialogProps {
  onClose(): void;
}

export function ChangePasswordDialog({ onClose }: ChangePasswordDialogProps) {
  const { t } = useI18n();
  const reducedMotion = useMotionReduced();
  const handleLocked = useVault((state) => state.handleLocked);
  const showToast = useVault((state) => state.showToast);

  const titleId = useId();
  const currentId = useId();
  const nextId = useId();
  const repeatId = useId();
  const hintId = useId();
  const errorId = useId();

  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorField, setErrorField] = useState<
    "current" | "next" | "repeat" | null
  >(null);
  const [retryUntil, setRetryUntil] = useState<number | null>(null);

  const currentRef = useRef<HTMLInputElement>(null);
  const nextRef = useRef<HTMLInputElement>(null);
  const repeatRef = useRef<HTMLInputElement>(null);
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
    currentRef.current?.focus();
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

  // Fokus dipindahkan setelah input aktif kembali; saat menunggu input dinonaktifkan.
  useEffect(() => {
    if (pending || errorField === null) return;
    const target =
      errorField === "current"
        ? currentRef
        : errorField === "next"
          ? nextRef
          : repeatRef;
    target.current?.focus();
  }, [pending, errorField]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || cooling) return;
    setError(null);
    setErrorField(null);
    if (next !== repeat) {
      setError(t.changePassword.mismatch);
      setErrorField("repeat");
      repeatRef.current?.focus();
      return;
    }
    setPending(true);
    try {
      await api.changeMasterPassword(current, next);
      if (!mountedRef.current) return;
      setPending(false);
      showToast(t.toasts.passwordChanged);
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
      if (normalized.code === "INVALID_CREDENTIALS") {
        setErrorField("current");
        currentRef.current?.focus();
      } else if (normalized.code === "INVALID_MASTER_PASSWORD") {
        setErrorField("next");
        nextRef.current?.focus();
      }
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
          data-testid="dialog-ganti-sandi"
          className="kv-panel kv-brackets relative flex max-h-[calc(100dvh-2rem)] flex-col"
        >
          <span className="kv-keyline" />
          <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-5 sm:p-6">
          <div className="flex items-start gap-3">
            <span className="kv-icon-badge" aria-hidden="true">
              <KeyRound className="size-5" strokeWidth={1.75} />
            </span>
            <div className="flex min-w-0 flex-col gap-1">
              <p className="kv-eyebrow">{t.changePassword.eyebrow}</p>
              <h2
                id={titleId}
                className="font-display text-xl leading-tight text-kv-aluminium"
              >
                {t.changePassword.title}
              </h2>
              <p className="text-sm leading-relaxed text-kv-fog">
                {t.changePassword.description}
              </p>
            </div>
          </div>

          <AttemptError error={error} retryUntil={retryUntil} id={errorId} testId="galat-ganti-sandi" />

          <form
            onSubmit={(event) => void handleSubmit(event)}
            className="flex flex-col gap-3.5"
            noValidate
          >
            <div className="flex flex-col gap-1.5">
              <label htmlFor={currentId} className="kv-label">
                {t.changePassword.current}
              </label>
              <input
                ref={currentRef}
                id={currentId}
                data-testid="input-sandi-sekarang"
                type="password"
                value={current}
                onChange={(event) => {
                  setCurrent(event.target.value);
                  if (errorField === "current") {
                    setErrorField(null);
                    setError(null);
                  }
                }}
                disabled={pending}
                autoComplete="current-password"
                aria-invalid={errorField === "current" ? true : undefined}
                aria-describedby={
                  error && errorField === "current" ? errorId : undefined
                }
                className="kv-input"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={nextId} className="kv-label">
                {t.changePassword.next}
              </label>
              <input
                ref={nextRef}
                id={nextId}
                data-testid="input-sandi-baru"
                type="password"
                value={next}
                onChange={(event) => {
                  setNext(event.target.value);
                  if (errorField === "next") {
                    setErrorField(null);
                    setError(null);
                  }
                }}
                disabled={pending}
                autoComplete="new-password"
                aria-invalid={errorField === "next" ? true : undefined}
                aria-describedby={
                  error && errorField === "next"
                    ? `${hintId} ${errorId}`
                    : hintId
                }
                className="kv-input"
              />
              <p id={hintId} className="text-xs text-kv-fog">
                {t.changePassword.hint}
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={repeatId} className="kv-label">
                {t.changePassword.repeat}
              </label>
              <input
                ref={repeatRef}
                id={repeatId}
                data-testid="input-sandi-ulang"
                type="password"
                value={repeat}
                onChange={(event) => {
                  setRepeat(event.target.value);
                  if (errorField === "repeat") {
                    setErrorField(null);
                    setError(null);
                  }
                }}
                disabled={pending}
                autoComplete="new-password"
                aria-invalid={errorField === "repeat" ? true : undefined}
                aria-describedby={
                  error && errorField === "repeat" ? errorId : undefined
                }
                className="kv-input"
              />
            </div>

            <div className="flex flex-col gap-2 border-t border-kv-line pt-4">
              <button
                type="submit"
                data-testid="tombol-simpan-sandi-baru"
                disabled={pending || cooling}
                className="kv-btn kv-btn-primary w-full px-4"
              >
                {pending ? (
                  <LoaderCircle aria-hidden="true" className="kv-spin size-4" />
                ) : (
                  <Check aria-hidden="true" className="size-4" />
                )}
                {pending ? t.changePassword.saving : t.changePassword.submit}
              </button>
              <button
                type="button"
                data-testid="tombol-batal-ganti-sandi"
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
