import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { LoaderCircle, Upload } from "lucide-react";
import { motion } from "motion/react";
import { api, normalizeError } from "../lib/api";
import { useBackButton } from "../lib/backButton";
import { useCountdown } from "../lib/useCountdown";
import { useI18n } from "../lib/useI18n";
import type { ImportPreview, ImportResult } from "../lib/types";
import { useMotionReduced } from "../store/usePrefs";
import { useVault } from "../store/useVault";
import { AttemptError } from "./AttemptError";

const SHEET_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export interface ImportDialogProps {
  preview: ImportPreview;
  onClose(): void;
}

export function ImportDialog({ preview, onClose }: ImportDialogProps) {
  const { t } = useI18n();
  const reducedMotion = useMotionReduced();
  const handleLocked = useVault((state) => state.handleLocked);
  const reloadEntries = useVault((state) => state.reloadEntries);
  const showToast = useVault((state) => state.showToast);

  const titleId = useId();
  const passwordId = useId();

  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retryUntil, setRetryUntil] = useState<number | null>(null);

  const passwordRef = useRef<HTMLInputElement>(null);
  const closeResultRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const mountedRef = useRef(true);
  const completedRef = useRef(false);
  const cancelledRef = useRef(false);

  const cooling = useCountdown(retryUntil) > 0;

  function cancelOnce() {
    if (completedRef.current || cancelledRef.current) return;
    cancelledRef.current = true;
    void Promise.resolve()
      .then(() => api.importCancel(preview.token))
      .catch(() => {});
  }

  function handleCancel() {
    cancelOnce();
    onClose();
  }

  useBackButton(() => {
    if (!pending) handleCancel();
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
      queueMicrotask(() => {
        if (!mountedRef.current) cancelOnce();
      });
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
        handleCancel();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [pending, onClose]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      pending ||
      cooling ||
      preview.importable === 0 ||
      password.length === 0
    ) {
      return;
    }
    setError(null);
    setPending(true);
    try {
      const applied = await api.importApply(preview.token, password);
      if (!mountedRef.current) return;
      completedRef.current = true;
      setPending(false);
      setPassword("");
      setResult(applied);
      void reloadEntries();
    } catch (err) {
      if (!mountedRef.current) return;
      setPending(false);
      const normalized = normalizeError(err);
      if (normalized.code === "LOCKED") {
        cancelledRef.current = true;
        handleLocked();
        return;
      }
      if (normalized.code === "IMPORT_SESSION_EXPIRED") {
        cancelledRef.current = true;
        showToast(t.errors.IMPORT_SESSION_EXPIRED);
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

  const counts: Array<{ key: string; label: string; value: number }> = [
    { key: "total", label: t.import.totalRows, value: preview.totalRows },
    { key: "bisa", label: t.import.importable, value: preview.importable },
    { key: "duplikat", label: t.import.duplicates, value: preview.duplicates },
    { key: "dilewati", label: t.import.skipped, value: preview.skipped },
    {
      key: "totp",
      label: t.import.totpSkipped,
      value: preview.totpSkipped,
    },
  ];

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
          data-testid="dialog-impor"
          className="kv-panel kv-brackets relative flex max-h-[calc(100dvh-2rem)] flex-col"
        >
          <span className="kv-keyline" />
          <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-5 sm:p-6">
          <div className="flex items-start gap-3">
            <span className="kv-icon-badge" aria-hidden="true">
              <Upload className="size-5" strokeWidth={1.75} />
            </span>
            <div className="flex min-w-0 flex-col gap-1">
              <p className="kv-eyebrow">{t.settings.importLegend}</p>
              <h2
                id={titleId}
                className="font-display text-xl leading-tight text-kv-aluminium"
              >
                {t.import.title}
              </h2>
              <p className="text-sm leading-relaxed text-kv-fog">
                {t.import.intro}
              </p>
            </div>
          </div>

          {result !== null ? (
            <div
              data-testid="hasil-impor"
              className="flex flex-col gap-3 border-t border-kv-line pt-4"
            >
              <h3 className="font-display text-lg text-kv-aluminium">
                {t.import.resultTitle}
              </h3>
              <p className="text-sm text-kv-aluminium">
                {t.import.resultImported(result.imported)}
              </p>
              <p className="text-sm text-kv-fog">
                {t.import.resultSkippedDuplicates(result.skippedDuplicates)}
              </p>
              <button
                ref={closeResultRef}
                type="button"
                data-testid="tombol-tutup-impor"
                onClick={onClose}
                className="kv-btn kv-btn-primary w-full px-4"
              >
                {t.common.close}
              </button>
            </div>
          ) : (
            <>
              <dl className="grid grid-cols-2 gap-2 rounded-[4px] border border-kv-line bg-kv-obsidian/60 p-3 text-sm sm:grid-cols-3">
                {counts.map(({ key, label, value }) => (
                  <div
                    key={key}
                    data-testid={`impor-${key}`}
                    className="flex min-w-0 flex-col gap-0.5"
                  >
                    <dt className="text-xs text-kv-fog">{label}</dt>
                    <dd className="font-mono text-base text-kv-aluminium">
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>

              <AttemptError
                error={error}
                retryUntil={retryUntil}
                testId="galat-impor"
              />

              <form
                onSubmit={(event) => void handleSubmit(event)}
                className="flex flex-col gap-3.5"
                noValidate
              >
                <div className="flex flex-col gap-1.5">
                  <label htmlFor={passwordId} className="kv-label">
                    {t.import.masterPassword}
                  </label>
                  <input
                    ref={passwordRef}
                    id={passwordId}
                    data-testid="input-sandi-impor"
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
                    data-testid="tombol-impor-terapkan"
                    disabled={
                      pending ||
                      cooling ||
                      preview.importable === 0 ||
                      password.length === 0
                    }
                    className="kv-btn kv-btn-primary w-full px-4"
                  >
                    {pending ? (
                      <LoaderCircle
                        aria-hidden="true"
                        className="kv-spin size-4"
                      />
                    ) : (
                      <Upload aria-hidden="true" className="size-4" />
                    )}
                    {pending ? t.import.submitting : t.import.submit}
                  </button>
                  <button
                    type="button"
                    data-testid="tombol-batal-impor"
                    onClick={handleCancel}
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
