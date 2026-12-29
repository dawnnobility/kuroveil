import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { motion, useReducedMotion } from "motion/react";
import { api, normalizeError } from "../lib/api";
import { useVault } from "../store/useVault";

const SHEET_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export interface VerifySheetProps {
  entryId: string;
  onClose: () => void;
  onVerified: () => void;
}

export function VerifySheet({ entryId, onClose, onVerified }: VerifySheetProps) {
  const reducedMotion = useReducedMotion();
  const handleLocked = useVault((state) => state.handleLocked);
  const titleId = useId();
  const passwordId = useId();
  const [passwordMode, setPasswordMode] = useState(false);
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const biometricRef = useRef<HTMLButtonElement>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const active = document.activeElement;
    if (active instanceof HTMLElement) {
      previousFocusRef.current = active;
    }
    biometricRef.current?.focus();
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

  async function handleBiometric() {
    if (pending) return;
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
      setError(normalized.message);
    }
  }

  async function handlePasswordSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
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
      setError(normalized.message);
    }
  }

  function handleOpenPassword() {
    if (pending) return;
    setError(null);
    setPasswordMode(true);
  }

  const initial = reducedMotion ? { opacity: 0 } : { opacity: 0, y: 24 };
  const animate = reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 };
  const transition = reducedMotion
    ? { duration: 0.26 }
    : { duration: 0.26, ease: SHEET_EASE };

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-kv-obsidian/[0.72] px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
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
          className="flex flex-col gap-4 rounded-[2px] border border-kv-steel bg-kv-graphite p-5"
        >
          <div className="flex flex-col gap-1.5">
            <h2 id={titleId} className="text-xl leading-tight text-kv-aluminium">
              Verifikasi diperlukan
            </h2>
            <p className="text-sm leading-relaxed text-kv-fog">
              Verifikasi untuk mengakses rahasia entri ini.
            </p>
          </div>

          {error && (
            <p role="alert" className="text-sm text-kv-alert">
              {error}
            </p>
          )}

          <button
            ref={biometricRef}
            type="button"
            data-testid="tombol-gunakan-sidik-jari"
            onClick={() => void handleBiometric()}
            disabled={pending}
            className="inline-flex min-h-11 items-center justify-center rounded-[2px] bg-kv-amber px-4 py-2 text-sm font-semibold text-kv-obsidian transition-colors hover:bg-kv-ember disabled:cursor-not-allowed disabled:opacity-40"
          >
            Gunakan sidik jari
          </button>

          <button
            type="button"
            data-testid="tombol-pakai-kata-sandi-induk"
            onClick={handleOpenPassword}
            disabled={pending}
            aria-expanded={passwordMode}
            className="inline-flex min-h-11 items-center justify-center rounded-[2px] border border-kv-steel bg-kv-obsidian px-4 py-2 text-sm font-medium text-kv-amber transition-colors hover:border-kv-fog disabled:cursor-not-allowed disabled:opacity-40"
          >
            Pakai kata sandi induk
          </button>

          {passwordMode && (
            <form
              onSubmit={(event) => void handlePasswordSubmit(event)}
              className="flex flex-col gap-3"
              noValidate
            >
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor={passwordId}
                  className="text-sm font-medium text-kv-aluminium"
                >
                  Kata sandi induk
                </label>
                <input
                  ref={passwordInputRef}
                  id={passwordId}
                  data-testid="input-verifikasi-kata-sandi"
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  disabled={pending}
                  autoComplete="current-password"
                  className="min-h-11 w-full rounded-[2px] border border-kv-steel bg-kv-obsidian px-3 py-2 text-base text-kv-aluminium"
                />
              </div>
              <button
                type="submit"
                data-testid="tombol-verifikasi"
                disabled={pending}
                className="inline-flex min-h-11 items-center justify-center rounded-[2px] bg-kv-amber px-4 py-2 text-sm font-semibold text-kv-obsidian transition-colors hover:bg-kv-ember disabled:cursor-not-allowed disabled:opacity-40"
              >
                Verifikasi
              </button>
            </form>
          )}

          <button
            type="button"
            onClick={onClose}
            disabled={pending}
            className="inline-flex min-h-11 items-center justify-center rounded-[2px] border border-kv-steel bg-kv-graphite px-4 py-2 text-sm font-medium text-kv-fog transition-colors hover:border-kv-fog hover:text-kv-aluminium disabled:cursor-not-allowed disabled:opacity-40"
          >
            Batal
          </button>
        </div>
      </motion.div>
    </div>
  );
}
