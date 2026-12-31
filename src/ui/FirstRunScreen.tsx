import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
  CircleAlert,
  KeyRound,
  Link2,
  LoaderCircle,
  LockKeyhole,
  ShieldPlus,
} from "lucide-react";
import { motion } from "motion/react";
import { MASTER_PASSWORD_MAX_LEN, MASTER_PASSWORD_MIN_LEN } from "../lib/constants";
import { errorCodeMessage, translate } from "../lib/i18n";
import { useI18n } from "../lib/useI18n";
import { useMotionReduced } from "../store/usePrefs";
import { useVault } from "../store/useVault";
import { BrandHeader } from "./BrandHeader";
import { MasterPasswordPromptDialog } from "./MasterPasswordPromptDialog";
import { SecurityStrip } from "./SecurityStrip";
import { SyncJoinForm } from "./SyncJoinForm";
import { WrapChoiceDialog } from "./WrapChoiceDialog";
import { DossierStamp, Fleuron, WaxSeal } from "./ornaments";

const SHEET_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export function FirstRunScreen() {
  const { language, t } = useI18n();
  const reducedMotion = useMotionReduced();
  const createVault = useVault((state) => state.createVault);
  const error = useVault((state) => state.error);
  const clearError = useVault((state) => state.clearError);
  const syncEnabled = useVault((state) => state.capabilities.sync);
  const syncPrompt = useVault((state) => state.syncPrompt);
  const syncRunning = useVault((state) => state.syncRunning);
  const syncJoin = useVault((state) => state.syncJoin);
  const submitSyncPassword = useVault((state) => state.submitSyncPassword);
  const submitSyncWrapChoice = useVault((state) => state.submitSyncWrapChoice);
  const cancelSyncPrompt = useVault((state) => state.cancelSyncPrompt);
  const bootstrap = useVault((state) => state.bootstrap);

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [understood, setUnderstood] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  const passwordId = useId();
  const confirmId = useId();
  const understandId = useId();
  const hintId = useId();
  const errorId = useId();
  const mismatchId = useId();
  const submitHintId = useId();
  const joinTitleId = useId();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      useVault.getState().stopSyncTimers();
    };
  }, []);

  useEffect(() => {
    if (!joinOpen) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      if (syncPrompt === null && !syncRunning) {
        setJoinError(null);
        setPasswordError(null);
        setJoinOpen(false);
      }
    }
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [joinOpen, syncPrompt, syncRunning]);

  function openJoin() {
    setJoinError(null);
    setPasswordError(null);
    setJoinOpen(true);
  }

  function closeJoin() {
    setJoinError(null);
    setPasswordError(null);
    setJoinOpen(false);
    if (useVault.getState().syncPrompt !== null) {
      void cancelSyncPrompt();
    }
  }

  async function handleJoin(code: string) {
    setJoinError(null);
    setPasswordError(null);
    const result = await syncJoin(code);
    if (!mountedRef.current) return;
    if (result === null) {
      const state = useVault.getState();
      setJoinError(
        errorCodeMessage(state.syncErrorCode ?? "SYNC_BUSY", language),
      );
      return;
    }
    if (result.kind === "done") {
      setJoinOpen(false);
      await bootstrap();
    }
  }

  async function handleCloudPassword(password: string) {
    setPasswordError(null);
    const result = await submitSyncPassword(password);
    if (!mountedRef.current) return;
    if (result === null) {
      const state = useVault.getState();
      const message = errorCodeMessage(
        state.syncErrorCode ?? "SYNC_BUSY",
        language,
      );
      setPasswordError(message);
      setJoinError(message);
      return;
    }
    if (result.kind === "done") {
      setJoinOpen(false);
      await bootstrap();
    }
  }

  function cancelCloudPassword() {
    setPasswordError(null);
    void cancelSyncPrompt();
  }

  async function handleWrapChoice(choice: "local" | "cloud") {
    const result = await submitSyncWrapChoice(choice);
    if (!mountedRef.current) return;
    if (result === null) {
      const state = useVault.getState();
      setJoinError(
        errorCodeMessage(state.syncErrorCode ?? "SYNC_BUSY", language),
      );
      return;
    }
    if (result.kind === "done") {
      setJoinOpen(false);
      await bootstrap();
    }
  }

  const length = [...password].length;
  const meterOn = [
    length >= 1,
    length >= MASTER_PASSWORD_MIN_LEN,
    length >= 16,
    length >= 24,
  ];
  const canSubmit =
    length >= MASTER_PASSWORD_MIN_LEN &&
    length <= MASTER_PASSWORD_MAX_LEN &&
    /\S/.test(password) &&
    password === confirm &&
    understood;
  const mismatch = confirm !== "" && password !== confirm;
  const confirmDescribedBy =
    [mismatch ? mismatchId : null, error ? errorId : null]
      .filter(Boolean)
      .join(" ") || undefined;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || submitting) return;
    clearError();
    setSubmitting(true);
    await createVault(password);
    setSubmitting(false);
  }

  const sheetInitial = reducedMotion ? { opacity: 0 } : { opacity: 0, y: 24 };
  const sheetAnimate = reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 };
  const sheetTransition = reducedMotion
    ? { duration: 0.24 }
    : { duration: 0.24, ease: SHEET_EASE };

  return (
    <>
      <section
        data-testid="layar-buat"
        className="flex w-full flex-1 flex-col gap-6 py-4 lg:gap-8 lg:py-6"
      >
      <BrandHeader status={t.common.status.starting} tone="starting" />

      <div className="flex flex-1 flex-col justify-center gap-8 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,460px)] lg:items-center lg:gap-16 xl:gap-24">
        <div className="flex flex-col gap-5">
          <p className="kv-eyebrow">{t.firstRun.eyebrow}</p>
          <h1 className="max-w-[14ch] font-display text-[clamp(2.1rem,4.6vw,3.3rem)] leading-[1.06] text-kv-aluminium">
            {t.firstRun.titleLead}
            <em className="kv-display-em">{t.firstRun.titleEm}</em>
          </h1>
          <p
            id={hintId}
            className="max-w-md text-base leading-relaxed text-kv-fog"
          >
            {t.firstRun.hint}
          </p>
          <div
            data-testid="segel-buat"
            className="flex items-center gap-3 lg:hidden"
          >
            <WaxSeal className="size-10 shrink-0 text-kv-amber" />
            <p className="font-mono text-xs font-medium uppercase tracking-[0.16em] text-kv-amber">
              {t.ornaments.localKey}
            </p>
          </div>
          <SecurityStrip className="hidden lg:grid lg:max-w-md" />
        </div>

        <div className="kv-panel kv-brackets relative flex w-full flex-col gap-4 p-5 sm:p-6 lg:p-7">
          <div className="flex items-center justify-between gap-3">
            <Fleuron className="h-3 w-11 shrink-0 text-kv-amber" />
            <DossierStamp testId="cap-buat">{t.ornaments.localKey}</DossierStamp>
          </div>
          <form
            onSubmit={(event) => void handleSubmit(event)}
            className="flex flex-col gap-4"
            noValidate
          >
            <div className="flex flex-col gap-1.5">
              <label htmlFor={passwordId} className="kv-label">
                {t.firstRun.masterPassword}
              </label>
              <div className="relative">
                <KeyRound
                  aria-hidden="true"
                  strokeWidth={1.75}
                  className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-kv-fog"
                />
                <input
                  id={passwordId}
                  data-testid="input-kata-sandi-induk"
                  type="password"
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    if (error) clearError();
                  }}
                  autoComplete="new-password"
                  aria-describedby={error ? `${hintId} ${errorId}` : hintId}
                  aria-invalid={error ? true : undefined}
                  className="kv-input kv-input-icon"
                />
              </div>
              <div className="flex items-center gap-3 pt-0.5">
                <div
                  aria-hidden="true"
                  className="flex flex-1 items-center gap-1.5"
                >
                  {meterOn.map((on, index) => (
                    <span
                      key={index}
                      className={`h-1 flex-1 rounded-full transition-colors duration-200 ${
                        on ? "bg-kv-amber" : "bg-kv-steel"
                      }`}
                    />
                  ))}
                </div>
                <span className="font-mono text-xs text-kv-fog">
                  {t.firstRun.charCount(length)}
                </span>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor={confirmId} className="kv-label">
                {t.firstRun.repeatMasterPassword}
              </label>
              <div className="relative">
                <LockKeyhole
                  aria-hidden="true"
                  strokeWidth={1.75}
                  className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-kv-fog"
                />
                <input
                  id={confirmId}
                  data-testid="input-ulangi"
                  type="password"
                  value={confirm}
                  onChange={(event) => {
                    setConfirm(event.target.value);
                    if (error) clearError();
                  }}
                  autoComplete="new-password"
                  aria-describedby={confirmDescribedBy}
                  aria-invalid={mismatch || error ? true : undefined}
                  className="kv-input kv-input-icon"
                />
              </div>
              {mismatch && (
                <p
                  id={mismatchId}
                  data-testid="galat-ulangi"
                  className="flex items-start gap-2 text-sm text-kv-alert"
                >
                  <CircleAlert
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0"
                  />
                  <span>{t.firstRun.repeatMismatch}</span>
                </p>
              )}
            </div>

            <label
              htmlFor={understandId}
              className="flex min-h-11 cursor-pointer items-start gap-3 rounded-[4px] border border-kv-line bg-kv-obsidian/60 px-3 py-2.5 text-sm leading-relaxed text-kv-fog transition-colors hover:border-kv-edge has-[:checked]:border-kv-amber/50"
            >
              <input
                id={understandId}
                data-testid="cek-paham"
                type="checkbox"
                checked={understood}
                onChange={(event) => {
                  setUnderstood(event.target.checked);
                  if (error) clearError();
                }}
                className="mt-1 size-4 shrink-0 accent-kv-amber"
              />
              {t.firstRun.understand}
            </label>

            {error && (
              <p
                id={errorId}
                role="alert"
                data-testid="galat"
                className="flex items-start gap-2 rounded-[4px] border border-kv-alert/50 bg-kv-obsidian px-3 py-2 text-sm text-kv-alert"
              >
                <CircleAlert
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0"
                />
                <span>{translate(error, language)}</span>
              </p>
            )}

            {submitting && (
              <p role="status" className="flex items-center gap-2 text-sm text-kv-fog">
                <LoaderCircle
                  aria-hidden="true"
                  className="kv-spin size-4 text-kv-amber"
                />
                {t.firstRun.creating}
              </p>
            )}

            <button
              type="submit"
              data-testid="tombol-buat"
              disabled={!canSubmit || submitting}
              aria-describedby={!canSubmit ? submitHintId : undefined}
              className="kv-btn kv-btn-primary w-full px-4"
            >
              {submitting ? (
                <LoaderCircle aria-hidden="true" className="kv-spin size-4" />
              ) : (
                <ShieldPlus aria-hidden="true" className="size-4" />
              )}
              {t.firstRun.submit}
            </button>

            {!canSubmit && (
              <p
                id={submitHintId}
                data-testid="petunjuk-buat"
                className="text-xs leading-relaxed text-kv-fog"
              >
                {t.firstRun.submitHint}
              </p>
            )}
          </form>

          {syncEnabled && (
            <div className="flex flex-col gap-2 border-t border-kv-line pt-4">
              <button
                type="button"
                data-testid="tombol-kode-penghubung"
                onClick={openJoin}
                className="kv-btn kv-btn-secondary min-h-11 w-full px-4"
              >
                <Link2 aria-hidden="true" className="size-4" />
                {t.sync.join.link}
              </button>
            </div>
          )}
        </div>
      </div>
      </section>

      {joinOpen && syncPrompt === null && (
        <div className="kv-scrim fixed inset-0 z-[80] flex items-end justify-center overflow-y-auto px-4 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:items-center sm:p-6">
          <motion.div
            initial={sheetInitial}
            animate={sheetAnimate}
            transition={sheetTransition}
            className="w-full max-w-[440px]"
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby={joinTitleId}
              data-testid="dialog-kode-penghubung"
              className="kv-panel kv-brackets relative flex max-h-[calc(100dvh-2rem)] flex-col"
            >
              <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-5 sm:p-6">
                <div className="flex items-start gap-3">
                  <span className="kv-icon-badge" aria-hidden="true">
                    <Link2 className="size-5" strokeWidth={1.75} />
                  </span>
                  <div className="flex min-w-0 flex-col gap-1">
                    <p className="kv-eyebrow">{t.sync.join.eyebrow}</p>
                    <h2
                      id={joinTitleId}
                      className="font-display text-xl leading-tight text-kv-aluminium"
                    >
                      {t.sync.join.title}
                    </h2>
                    <p className="text-sm leading-relaxed text-kv-fog">
                      {t.sync.join.description}
                    </p>
                  </div>
                </div>
                <SyncJoinForm
                  busy={syncRunning}
                  error={joinError}
                  onJoin={(code) => void handleJoin(code)}
                  onCancel={closeJoin}
                />
              </div>
            </div>
          </motion.div>
        </div>
      )}

      {syncPrompt?.kind === "password" &&
        syncPrompt.purpose === "join" && (
          <MasterPasswordPromptDialog
            title={t.sync.join.cloudPassword}
            description={t.sync.join.cloudPasswordDescription}
            confirmLabel={t.sync.join.openVault}
            busy={syncRunning}
            error={passwordError}
            onSubmit={(password) => void handleCloudPassword(password)}
            onCancel={cancelCloudPassword}
          />
        )}

      {syncPrompt?.kind === "wrapChoice" && (
        <WrapChoiceDialog
          localWrapHash={syncPrompt.localWrapHash}
          cloudWrapHash={syncPrompt.cloudWrapHash}
          busy={syncRunning}
          onChoose={(choice) => void handleWrapChoice(choice)}
          onCancel={() => {
            void cancelSyncPrompt();
          }}
        />
      )}
    </>
  );
}
