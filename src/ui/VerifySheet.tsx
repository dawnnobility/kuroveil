import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
  Fingerprint,
  KeyRound,
  LoaderCircle,
  ShieldCheck,
} from "lucide-react";
import { motion } from "motion/react";
import { api, normalizeError } from "../lib/api";
import { useBackButton } from "../lib/backButton";
import { useCountdown } from "../lib/useCountdown";
import { useI18n } from "../lib/useI18n";
import { useMotionReduced } from "../store/usePrefs";
import { useVault } from "../store/useVault";
import { AttemptError } from "./AttemptError";

const SHEET_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export interface VerifySheetProps {
  entryId: string;
  onClose: () => void;
  onVerified: () => void;
}

export function VerifySheet({ entryId, onClose, onVerified }: VerifySheetProps) {
  const { t } = useI18n();
  const reducedMotion = useMotionReduced();
  const handleLocked = useVault((state) => state.handleLocked);
  const capabilities = useVault((state) => state.capabilities);
  const biometricAvailable = useVault((state) => state.biometricAvailable);
  const canBiometric = capabilities.biometric && biometricAvailable;
  const titleId = useId();
  const passwordId = useId();
  const [passwordMode, setPasswordMode] = useState(!canBiometric);
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryUntil, setRetryUntil] = useState<number | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const biometricRef = useRef<HTMLButtonElement>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);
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
    if (canBiometric) {
      biometricRef.current?.focus();
    }
    return () => {
      mountedRef.current = false;
      const previous = previousFocusRef.current;
      if (
        document.visibilityState !== "hidden" &&
        previous &&
        previous.isConnected
      ) {
        previous.focus();
      }
    };
  }, []);

  useEffect(() => {
    if (!canBiometric) {
      setPasswordMode(true);
    }
  }, [canBiometric]);

  useEffect(() => {
    if (passwordMode) {
      passwordInputRef.current?.focus();
    }
  }, [passwordMode]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !pending) {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [pending, onClose]);

  function handleFailure(err: unknown) {
    if (!mountedRef.current) {
      return;
    }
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

  async function handleBiometric() {
    if (pending || cooling || !canBiometric) return;
    setError(null);
    setPending(true);
    try {
      await api.verifyBiometric(entryId);
      if (!mountedRef.current) {
        return;
      }
      setPending(false);
      onVerified();
    } catch (err) {
      handleFailure(err);
    }
  }

  async function handlePasswordSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || cooling) return;
    setError(null);
    setPending(true);
    try {
      await api.verifyMasterPassword(entryId, password);
      if (!mountedRef.current) {
        return;
      }
      setPending(false);
      onVerified();
    } catch (err) {
      handleFailure(err);
    }
  }

  function handleOpenPassword() {
    if (pending || cooling) return;
    setError(null);
    setPasswordMode(true);
  }

  const initial = reducedMotion ? { opacity: 0 } : { opacity: 0, y: 24 };
  const animate = reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 };
  const transition = reducedMotion
    ? { duration: 0.26 }
    : { duration: 0.26, ease: SHEET_EASE };

  return (
    <div className="kv-scrim fixed inset-0 z-40 flex items-end justify-center px-4 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:items-center sm:p-6">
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
          data-testid="lembar-verifikasi"
          className="kv-panel kv-brackets relative flex flex-col gap-4 p-5 sm:p-6"
        >
          <div className="flex items-start gap-3">
            <span className="kv-icon-badge" aria-hidden="true">
              <ShieldCheck className="size-5" strokeWidth={1.75} />
            </span>
            <div className="flex min-w-0 flex-col gap-1">
              <p className="kv-eyebrow">{t.verify.eyebrow}</p>
              <h2
                id={titleId}
                className="font-display text-xl leading-tight text-kv-aluminium"
              >
                {t.verify.title}
              </h2>
              <p className="text-sm leading-relaxed text-kv-fog">
                {t.verify.description}
              </p>
            </div>
          </div>

          <AttemptError error={error} retryUntil={retryUntil} />

          {canBiometric && (
            <div className="flex flex-col gap-2">
              <button
                ref={biometricRef}
                type="button"
                data-testid="tombol-gunakan-sidik-jari"
                onClick={() => void handleBiometric()}
                disabled={pending || cooling}
                className="kv-btn kv-btn-primary w-full px-4"
              >
                {pending ? (
                  <LoaderCircle aria-hidden="true" className="kv-spin size-4" />
                ) : (
                  <Fingerprint aria-hidden="true" className="size-4" />
                )}
                {t.verify.biometric}
              </button>

              <button
                type="button"
                data-testid="tombol-pakai-kata-sandi-induk"
                onClick={handleOpenPassword}
                disabled={pending || cooling}
                aria-expanded={passwordMode}
                className="kv-btn kv-btn-secondary w-full px-4"
              >
                <KeyRound aria-hidden="true" className="size-4" />
                {t.verify.useMasterPassword}
              </button>
            </div>
          )}

          {passwordMode && (
            <form
              onSubmit={(event) => void handlePasswordSubmit(event)}
              className="kv-inset flex flex-col gap-3 rounded-[4px] p-3.5"
              noValidate
            >
              <div className="flex flex-col gap-1.5">
                <label htmlFor={passwordId} className="kv-label">
                  {t.verify.masterPassword}
                </label>
                <div className="relative">
                  <KeyRound
                    aria-hidden="true"
                    strokeWidth={1.75}
                    className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-kv-fog"
                  />
                  <input
                    ref={passwordInputRef}
                    id={passwordId}
                    data-testid="input-verifikasi-kata-sandi"
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    disabled={pending}
                    autoComplete="current-password"
                    className="kv-input kv-input-icon"
                  />
                </div>
              </div>
              <button
                type="submit"
                data-testid="tombol-verifikasi"
                disabled={pending || cooling}
                className="kv-btn kv-btn-primary w-full px-4"
              >
                {pending ? (
                  <LoaderCircle aria-hidden="true" className="kv-spin size-4" />
                ) : (
                  <ShieldCheck aria-hidden="true" className="size-4" />
                )}
                {t.verify.submit}
              </button>
            </form>
          )}

          <button
            type="button"
            onClick={onClose}
            disabled={pending}
            className="kv-btn kv-btn-quiet w-full px-4"
          >
            {t.common.cancel}
          </button>
        </div>
      </motion.div>
    </div>
  );
}
