import { useId, useRef, useState, type FormEvent } from "react";
import {
  Fingerprint,
  KeyRound,
  LoaderCircle,
  Unlock,
  Upload,
} from "lucide-react";
import { useCountdown } from "../lib/useCountdown";
import { useI18n } from "../lib/useI18n";
import { useVault } from "../store/useVault";
import { AttemptError } from "./AttemptError";
import { BrandBar } from "./BrandBar";
import { RestoreBackupDialog } from "./RestoreBackupDialog";
import { SecurityStrip } from "./SecurityStrip";
import { DossierStamp, Fleuron, WaxSeal } from "./ornaments";

export function LockScreen() {
  const { t } = useI18n();
  const unlock = useVault((state) => state.unlock);
  const unlockBiometric = useVault((state) => state.unlockBiometric);
  const biometricUnlock = useVault((state) => state.biometricUnlock);
  const biometricAvailable = useVault((state) => state.biometricAvailable);
  const error = useVault((state) => state.error);
  const retryUntil = useVault((state) => state.retryUntil);
  const clearError = useVault((state) => state.clearError);

  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const errorId = useId();

  const cooling = useCountdown(retryUntil) > 0;
  const hasError = error !== null || cooling;
  const showBiometric = biometricUnlock && biometricAvailable;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || cooling) return;
    clearError();
    setSubmitting(true);
    const ok = await unlock(password);
    setSubmitting(false);
    if (!ok) {
      inputRef.current?.focus();
    }
  }

  async function handleBiometric() {
    if (submitting || cooling || !showBiometric) return;
    clearError();
    setSubmitting(true);
    await unlockBiometric();
    setSubmitting(false);
  }

  return (
    <section
      data-testid="layar-kunci"
      className="flex w-full flex-1 flex-col gap-6 py-4 lg:gap-8 lg:py-6"
    >
      <BrandBar status={t.common.status.locked} tone="locked" />

      <div className="flex flex-1 flex-col justify-center gap-8 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,440px)] lg:items-center lg:gap-16 xl:gap-24">
        <div className="flex flex-col gap-5">
          <p className="kv-eyebrow">{t.lock.eyebrow}</p>
          <h1 className="max-w-[12ch] font-display text-[clamp(2.25rem,5.4vw,3.9rem)] leading-[1.04] text-kv-aluminium">
            {t.lock.titleLead}
            <em className="kv-display-em">{t.lock.titleEm}</em>
          </h1>
          <p className="max-w-md text-base leading-relaxed text-kv-fog">
            {showBiometric
              ? t.lock.description
              : t.lock.descriptionNoBiometric}
          </p>
          <div
            data-testid="segel-kunci"
            className="flex items-center gap-3 lg:hidden"
          >
            <WaxSeal className="size-10 shrink-0 text-kv-amber" />
            <div className="flex min-w-0 flex-col gap-1">
              <p className="font-mono text-xs font-medium uppercase tracking-[0.16em] text-kv-amber">
                {t.ornaments.sealed}
              </p>
              <p className="font-mono text-xs leading-relaxed text-kv-fog">
                {t.ornaments.suite}
              </p>
            </div>
          </div>
          <SecurityStrip className="hidden lg:grid lg:max-w-md" />
        </div>

        <div className="kv-panel kv-brackets relative w-full p-5 sm:p-6 lg:p-7">
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-3">
              <Fleuron className="h-3 w-11 shrink-0 text-kv-amber" />
              <DossierStamp testId="cap-kunci">{t.ornaments.sealed}</DossierStamp>
            </div>
            {showBiometric && (
              <>
                <button
                  type="button"
                  data-testid="tombol-buka-sidik-jari"
                  onClick={() => void handleBiometric()}
                  disabled={submitting || cooling}
                  className="kv-btn kv-btn-secondary w-full px-4"
                >
                  {submitting ? (
                    <LoaderCircle
                      aria-hidden="true"
                      className="kv-spin size-4 text-kv-amber"
                    />
                  ) : (
                    <Fingerprint
                      aria-hidden="true"
                      strokeWidth={1.75}
                      className="size-4 text-kv-amber"
                    />
                  )}
                  {t.lock.biometric}
                </button>
                <div className="flex items-center gap-3">
                  <span className="h-px flex-1 bg-kv-line" />
                  <span className="font-mono text-xs uppercase tracking-[0.2em] text-kv-fog">
                    {t.common.or}
                  </span>
                  <span className="h-px flex-1 bg-kv-line" />
                </div>
              </>
            )}

            <form
              onSubmit={(event) => void handleSubmit(event)}
              className="flex flex-col gap-4"
              noValidate
            >
              <div className="flex flex-col gap-1.5">
                <label htmlFor={inputId} className="kv-label">
                  {t.lock.masterPassword}
                </label>
                <div className="relative">
                  <KeyRound
                    aria-hidden="true"
                    strokeWidth={1.75}
                    className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-kv-fog"
                  />
                  <input
                    ref={inputRef}
                    id={inputId}
                    data-testid="input-buka"
                    type="password"
                    value={password}
                    onChange={(event) => {
                      setPassword(event.target.value);
                      if (error) clearError();
                    }}
                    autoComplete="current-password"
                    aria-describedby={hasError ? errorId : undefined}
                    aria-invalid={hasError ? true : undefined}
                    className="kv-input kv-input-icon"
                  />
                </div>
              </div>

              <AttemptError
                error={error}
                retryUntil={retryUntil}
                id={errorId}
                testId="galat"
              />

              <button
                type="submit"
                data-testid="tombol-buka"
                disabled={submitting || cooling}
                className="kv-btn kv-btn-primary w-full px-4"
              >
                {submitting ? (
                  <LoaderCircle aria-hidden="true" className="kv-spin size-4" />
                ) : (
                  <Unlock aria-hidden="true" className="size-4" />
                )}
                {t.lock.submit}
              </button>
            </form>

            <div className="border-t border-kv-line pt-4">
              <button
                type="button"
                data-testid="tombol-pulihkan-cadangan"
                onClick={() => setRestoreOpen(true)}
                className="kv-btn kv-btn-quiet w-full px-4"
              >
                <Upload aria-hidden="true" className="size-4" />
                {t.lock.restoreLink}
              </button>
            </div>
          </div>
        </div>
      </div>

      {restoreOpen && (
        <RestoreBackupDialog onClose={() => setRestoreOpen(false)} />
      )}
    </section>
  );
}
