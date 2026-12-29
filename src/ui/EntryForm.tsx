import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  Check,
  CircleAlert,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Link2,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  SquarePen,
  Star,
  StickyNote,
  UserRound,
  Wand2,
} from "lucide-react";
import { motion } from "motion/react";
import { api, type ApiError } from "../lib/api";
import { useBackButton } from "../lib/backButton";
import {
  DEFAULT_TOTP_ALGORITHM,
  DEFAULT_TOTP_DIGITS,
  TOTP_ALGORITHMS,
  TOTP_DIGITS,
  TOTP_PERIOD_SECONDS,
} from "../lib/constants";
import { translate } from "../lib/i18n";
import {
  passwordStrength,
  type StrengthScore,
} from "../lib/passwordStrength";
import { attemptSecretAction } from "../lib/secretAction";
import type {
  EntryInput,
  EntryMeta,
  TotpAlgorithm,
  TotpChange,
  TotpDigits,
} from "../lib/types";
import { useI18n } from "../lib/useI18n";
import {
  trimWhitespace,
  validateEntryInput,
  type EntryFieldErrors,
} from "../lib/validation";
import { useMotionReduced } from "../store/usePrefs";
import { useVault } from "../store/useVault";
import { GeneratorPanel } from "./GeneratorPanel";
import { VerifySheet } from "./VerifySheet";

const SHEET_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];
const PASSWORD_LOAD_CANCELLED =
  "Verifikasi dibatalkan. Kata sandi entri belum dimuat.";
const NOTES_LOAD_CANCELLED =
  "Verifikasi dibatalkan. Catatan entri belum dimuat.";
const HIDDEN_LOAD_CANCELLED =
  "Aplikasi tersembunyi. Muat ulang kata sandi dan catatan entri.";

type FieldName = keyof EntryFieldErrors;

const FIELD_ORDER: FieldName[] = [
  "title",
  "username",
  "password",
  "url",
  "notes",
];

const ERROR_IDS: Record<FieldName, string> = {
  title: "galat-judul",
  username: "galat-username",
  password: "galat-password",
  url: "galat-url",
  notes: "galat-notes",
};

const STRENGTH_BAR: Record<StrengthScore, string> = {
  0: "bg-kv-steel",
  1: "bg-kv-alert",
  2: "bg-kv-fog",
  3: "bg-kv-amber",
  4: "bg-kv-amber",
};

export interface EntryFormProps {
  entry: EntryMeta | null;
  onClose(): void;
  onSaved(meta: EntryMeta): void;
}

interface EntryPayload {
  title: string;
  username: string;
  password: string;
  url: string;
  favorite: boolean;
  notes: string;
  totp: TotpChange;
}

type TotpChoice = "keep" | "remove" | "set";

const TOTP_CHOICES: TotpChoice[] = ["keep", "set", "remove"];

export function EntryForm({ entry, onClose, onSaved }: EntryFormProps) {
  const { language, t } = useI18n();
  const reducedMotion = useMotionReduced();
  const handleLocked = useVault((state) => state.handleLocked);

  const [title, setTitle] = useState(entry ? entry.title : "");
  const [username, setUsername] = useState(entry ? entry.username : "");
  const [password, setPassword] = useState("");
  const [url, setUrl] = useState(entry ? entry.url : "");
  const [favorite, setFavorite] = useState(entry ? entry.favorite : false);
  const [notes, setNotes] = useState("");
  const [totpChoice, setTotpChoice] = useState<TotpChoice>("keep");
  const [totpSecret, setTotpSecret] = useState("");
  const [totpAlgorithm, setTotpAlgorithm] = useState<TotpAlgorithm>(
    DEFAULT_TOTP_ALGORITHM,
  );
  const [totpDigits, setTotpDigits] = useState<TotpDigits>(DEFAULT_TOTP_DIGITS);
  const [totpError, setTotpError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const [loading, setLoading] = useState(entry !== null);
  const [passwordLoadError, setPasswordLoadError] = useState<string | null>(
    null,
  );
  const [notesLoadError, setNotesLoadError] = useState<string | null>(null);
  const [notesLoading, setNotesLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<EntryFieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [verifyOpen, setVerifyOpen] = useState(false);

  const titleFieldId = useId();
  const usernameFieldId = useId();
  const passwordFieldId = useId();
  const urlFieldId = useId();
  const notesFieldId = useId();
  const totpSecretId = useId();
  const totpAlgorithmId = useId();
  const totpDigitsId = useId();
  const dialogTitleId = useId();
  const totpErrorId = "galat-totp";

  const titleRef = useRef<HTMLInputElement>(null);
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const notesRef = useRef<HTMLTextAreaElement>(null);
  const totpSecretRef = useRef<HTMLInputElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const retryPasswordRef = useRef<HTMLButtonElement>(null);
  const retryNotesRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const pendingActionRef = useRef<(() => void) | null>(null);
  const pendingCancelRef = useRef<(() => void) | null>(null);
  const mountedRef = useRef(true);
  const savingRef = useRef(false);
  const notesLoadingRef = useRef(false);
  const generationRef = useRef(0);

  useBackButton(() => {
    if (verifyOpen || saving || loading || notesLoading) return;
    onClose();
  });

  function isCurrent(generation: number) {
    return mountedRef.current && generationRef.current === generation;
  }

  useEffect(() => {
    mountedRef.current = true;
    const active = document.activeElement;
    if (active instanceof HTMLElement) {
      previousFocusRef.current = active;
    }
    return () => {
      mountedRef.current = false;
      generationRef.current += 1;
      pendingActionRef.current = null;
      pendingCancelRef.current = null;
      const previous = previousFocusRef.current;
      if (previous && previous.isConnected) {
        previous.focus();
      }
    };
  }, []);

  useEffect(() => {
    if (entry === null) {
      titleRef.current?.focus();
    }
  }, [entry]);

  useEffect(() => {
    if (loading || document.visibilityState === "hidden") return;
    if (passwordLoadError !== null) {
      retryPasswordRef.current?.focus();
      return;
    }
    if (notesLoadError !== null) {
      retryNotesRef.current?.focus();
      return;
    }
    if (entry !== null) {
      saveRef.current?.focus();
    }
  }, [entry, loading, passwordLoadError, notesLoadError]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (verifyOpen || saving || loading || notesLoading) return;
      onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [verifyOpen, saving, loading, notesLoading, onClose]);

  useEffect(() => {
    function handleVisibilityChange() {
      if (document.visibilityState !== "hidden") return;
      generationRef.current += 1;
      pendingActionRef.current = null;
      pendingCancelRef.current = null;
      setVerifyOpen(false);
      savingRef.current = false;
      setSaving(false);
      setLoading(false);
      notesLoadingRef.current = false;
      setNotesLoading(false);
      setPassword("");
      setNotes("");
      setTotpChoice("keep");
      setTotpSecret("");
      setTotpAlgorithm(DEFAULT_TOTP_ALGORITHM);
      setTotpDigits(DEFAULT_TOTP_DIGITS);
      setTotpError(null);
      setShowPassword(false);
      setGeneratorOpen(false);
      setSubmitError(null);
      if (entry !== null) {
        setPasswordLoadError(HIDDEN_LOAD_CANCELLED);
        setNotesLoadError(null);
      } else {
        setPasswordLoadError(null);
        setNotesLoadError(null);
      }
    }
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, [entry]);

  function handleLockedOrAlert(error: ApiError, onOther: (message: string) => void) {
    if (error.code === "LOCKED") {
      handleLocked();
      return;
    }
    onOther(error.message);
  }

  function requestVerify(action: () => void, onCancel?: () => void) {
    pendingActionRef.current = action;
    pendingCancelRef.current = onCancel ?? null;
    setVerifyOpen(true);
  }

  function handleVerifyClose() {
    const onCancel = pendingCancelRef.current;
    pendingActionRef.current = null;
    pendingCancelRef.current = null;
    setVerifyOpen(false);
    if (onCancel) {
      onCancel();
    }
  }

  function handleVerified() {
    if (!mountedRef.current) return;
    const action = pendingActionRef.current;
    pendingActionRef.current = null;
    pendingCancelRef.current = null;
    setVerifyOpen(false);
    if (action) {
      action();
    }
  }

  function handleClose() {
    if (verifyOpen || saving) return;
    onClose();
  }

  async function loadNotes(current: EntryMeta, generation: number) {
    notesLoadingRef.current = true;
    setNotesLoading(true);
    const result = await attemptSecretAction(() =>
      api.reveal(current.id, "notes"),
    );
    if (!isCurrent(generation)) return;
    if (result.ok) {
      notesLoadingRef.current = false;
      setNotes(result.value);
      setNotesLoadError(null);
      setNotesLoading(false);
      setLoading(false);
      return;
    }
    if (result.verificationRequired) {
      requestVerify(
        () => {
          if (isCurrent(generation)) {
            void loadNotes(current, generation);
          }
        },
        () => {
          if (!isCurrent(generation)) return;
          notesLoadingRef.current = false;
          setNotesLoading(false);
          setLoading(false);
          setNotesLoadError(NOTES_LOAD_CANCELLED);
        },
      );
      return;
    }
    notesLoadingRef.current = false;
    handleLockedOrAlert(result.error, (message) => {
      setNotesLoading(false);
      setLoading(false);
      setNotesLoadError(message);
    });
  }

  async function loadPassword(current: EntryMeta, generation: number) {
    const result = await attemptSecretAction(() =>
      api.reveal(current.id, "password"),
    );
    if (!isCurrent(generation)) return;
    if (result.ok) {
      setPassword(result.value);
      setPasswordLoadError(null);
      if (current.hasNotes) {
        await loadNotes(current, generation);
      } else {
        setLoading(false);
      }
      return;
    }
    if (result.verificationRequired) {
      requestVerify(
        () => {
          if (isCurrent(generation)) {
            void loadPassword(current, generation);
          }
        },
        () => {
          if (!isCurrent(generation)) return;
          setLoading(false);
          setPasswordLoadError(PASSWORD_LOAD_CANCELLED);
        },
      );
      return;
    }
    handleLockedOrAlert(result.error, (message) => {
      setLoading(false);
      setPasswordLoadError(message);
    });
  }

  function retryPasswordLoad() {
    if (entry === null || loading) return;
    generationRef.current += 1;
    const generation = generationRef.current;
    setPasswordLoadError(null);
    setNotesLoadError(null);
    notesLoadingRef.current = false;
    setNotesLoading(false);
    setLoading(true);
    void loadPassword(entry, generation);
  }

  function retryNotesLoad() {
    if (entry === null || notesLoadingRef.current) return;
    generationRef.current += 1;
    const generation = generationRef.current;
    setNotesLoadError(null);
    void loadNotes(entry, generation);
  }

  useEffect(() => {
    if (entry === null) return;
    generationRef.current += 1;
    const generation = generationRef.current;
    setTitle(entry.title);
    setUsername(entry.username);
    setUrl(entry.url);
    setFavorite(entry.favorite);
    setPassword("");
    setNotes("");
    setTotpChoice("keep");
    setTotpSecret("");
    setTotpAlgorithm(DEFAULT_TOTP_ALGORITHM);
    setTotpDigits(DEFAULT_TOTP_DIGITS);
    setTotpError(null);
    setPasswordLoadError(null);
    setNotesLoadError(null);
    setNotesLoading(false);
    setLoading(true);
    void loadPassword(entry, generation);
    // Muat saat entri berubah; percobaan ulang memakai aksi tertunda atau tombol Coba lagi.
  }, [entry]);

  function focusField(field: FieldName) {
    if (field === "title") titleRef.current?.focus();
    else if (field === "username") usernameRef.current?.focus();
    else if (field === "password") passwordRef.current?.focus();
    else if (field === "url") urlRef.current?.focus();
    else notesRef.current?.focus();
  }

  function clearFieldError(field: FieldName) {
    setErrors((prev) => {
      if (prev[field] === undefined) return prev;
      return { ...prev, [field]: undefined };
    });
  }

  async function runSave(values: EntryPayload, generation: number) {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setSubmitError(null);
    const input: EntryInput = {
      id: entry?.id ?? null,
      title: values.title,
      username: values.username,
      password: values.password,
      url: values.url,
      favorite: values.favorite,
      notes: values.notes,
      totp: values.totp,
    };
    const result = await attemptSecretAction(() => api.saveEntry(input));
    if (!isCurrent(generation)) {
      savingRef.current = false;
      return;
    }
    if (result.ok) {
      savingRef.current = false;
      setSaving(false);
      onSaved(result.value);
      return;
    }
    savingRef.current = false;
    setSaving(false);
    if (result.verificationRequired) {
      requestVerify(() => {
        if (isCurrent(generation)) {
          void runSave(values, generation);
        }
      });
      return;
    }
    if (result.error.code === "LOCKED") {
      handleLocked();
      return;
    }
    setSubmitError(result.error.message);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      savingRef.current ||
      loading ||
      notesLoading ||
      passwordLoadError !== null ||
      notesLoadError !== null
    ) {
      return;
    }
    setSubmitError(null);
    const nextErrors = validateEntryInput(
      {
        title,
        username,
        password,
        url,
        notes,
      },
      language,
    );
    setErrors(nextErrors);
    const firstInvalid = FIELD_ORDER.find((field) => nextErrors[field]);
    if (firstInvalid) {
      focusField(firstInvalid);
      return;
    }
    if (totpChoice === "set" && trimWhitespace(totpSecret) === "") {
      setTotpError(t.errors.totpSecretRequired);
      totpSecretRef.current?.focus();
      return;
    }
    setTotpError(null);
    const totp: TotpChange =
      totpChoice === "remove"
        ? { action: "remove" }
        : totpChoice === "set"
          ? {
              action: "set",
              value: {
                secret: trimWhitespace(totpSecret),
                algorithm: totpAlgorithm,
                digits: totpDigits,
                period: TOTP_PERIOD_SECONDS,
              },
            }
          : { action: "keep" };
    const values: EntryPayload = {
      title: trimWhitespace(title),
      username: trimWhitespace(username),
      password,
      url: trimWhitespace(url),
      favorite,
      notes,
      totp,
    };
    await runSave(values, generationRef.current);
  }

  function errorId(field: FieldName) {
    return errors[field] ? ERROR_IDS[field] : undefined;
  }

  function invalid(field: FieldName) {
    return errors[field] ? "true" : undefined;
  }

  const initial = reducedMotion ? { opacity: 0 } : { opacity: 0, y: 24 };
  const animate = reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 };
  const transition = reducedMotion
    ? { duration: 0.26 }
    : { duration: 0.26, ease: SHEET_EASE };

  const strength =
    password === "" ? null : passwordStrength(password, language);

  const fieldError = (field: FieldName) =>
    errors[field] ? (
      <p
        role="alert"
        id={ERROR_IDS[field]}
        className="flex items-start gap-2 text-sm text-kv-alert"
      >
        <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span>{errors[field]}</span>
      </p>
    ) : null;

  return (
    <>
      <div
        inert={verifyOpen}
        aria-hidden={verifyOpen ? true : undefined}
        className="kv-scrim fixed inset-0 z-40 flex items-end justify-center overflow-y-auto px-4 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:items-center sm:p-6"
      >
        <motion.div
          initial={initial}
          animate={animate}
          transition={transition}
          className="w-full max-w-[460px]"
        >
          <section
            role="dialog"
            aria-modal={verifyOpen ? undefined : "true"}
            aria-labelledby={dialogTitleId}
            data-testid="formulir-entri"
            className="kv-panel kv-brackets relative flex max-h-[calc(100dvh-2rem)] flex-col gap-4 overflow-y-auto p-5 sm:p-6"
          >
            <span className="kv-keyline" />
            <div className="flex items-start gap-3">
              <span className="kv-icon-badge" aria-hidden="true">
                <SquarePen className="size-5" strokeWidth={1.75} />
              </span>
              <div className="flex min-w-0 flex-col gap-1">
                <p className="kv-eyebrow">
                  {entry ? t.entryForm.eyebrowEdit : t.entryForm.eyebrowNew}
                </p>
                <h2
                  id={dialogTitleId}
                  className="font-display text-2xl leading-tight text-kv-aluminium"
                >
                  {entry ? t.entryForm.titleEdit : t.entryForm.titleNew}
                </h2>
              </div>
            </div>

            {loading ? (
              <div className="flex flex-col gap-3">
                <p
                  role="status"
                  className="flex items-center gap-2.5 rounded-[4px] border border-kv-line bg-kv-obsidian px-4 py-3 text-sm text-kv-fog"
                >
                  <LoaderCircle
                    aria-hidden="true"
                    className="kv-spin size-4 shrink-0 text-kv-amber"
                  />
                  {t.entryForm.loading}
                </p>
                <button
                  type="button"
                  onClick={handleClose}
                  className="kv-btn kv-btn-quiet w-full px-4"
                >
                  {t.common.cancel}
                </button>
              </div>
            ) : (
              <form
                onSubmit={(event) => void handleSubmit(event)}
                noValidate
                className="flex flex-col gap-4"
              >
                {submitError && (
                  <p
                    role="alert"
                    className="flex items-start gap-2 rounded-[4px] border border-kv-alert/50 bg-kv-obsidian px-3 py-2 text-sm text-kv-alert"
                  >
                    <CircleAlert
                      aria-hidden="true"
                      className="mt-0.5 size-4 shrink-0"
                    />
                    <span>{translate(submitError, language)}</span>
                  </p>
                )}

                {passwordLoadError && (
                  <div className="flex flex-col items-start gap-2.5 rounded-[4px] border border-kv-alert/50 bg-kv-obsidian px-3 py-2.5">
                    <p
                      role="alert"
                      className="flex items-start gap-2 text-sm text-kv-alert"
                    >
                      <CircleAlert
                        aria-hidden="true"
                        className="mt-0.5 size-4 shrink-0"
                      />
                      <span>{translate(passwordLoadError, language)}</span>
                    </p>
                    <button
                      ref={retryPasswordRef}
                      type="button"
                      onClick={retryPasswordLoad}
                      className="kv-btn kv-btn-secondary min-h-11 px-3"
                    >
                      <RefreshCw aria-hidden="true" className="size-4" />
                      {t.common.retry}
                    </button>
                  </div>
                )}

                {notesLoadError && (
                  <div className="flex flex-col items-start gap-2.5 rounded-[4px] border border-kv-alert/50 bg-kv-obsidian px-3 py-2.5">
                    <p
                      role="alert"
                      className="flex items-start gap-2 text-sm text-kv-alert"
                    >
                      <CircleAlert
                        aria-hidden="true"
                        className="mt-0.5 size-4 shrink-0"
                      />
                      <span>{translate(notesLoadError, language)}</span>
                    </p>
                    <button
                      ref={retryNotesRef}
                      type="button"
                      onClick={retryNotesLoad}
                      disabled={notesLoading}
                      className="kv-btn kv-btn-secondary min-h-11 px-3"
                    >
                      <RefreshCw aria-hidden="true" className="size-4" />
                      {t.common.retry}
                    </button>
                  </div>
                )}

                <div className="flex flex-col gap-1.5">
                  <label htmlFor={titleFieldId} className="kv-label">
                    {t.entryForm.title}
                  </label>
                  <div className="relative">
                    <FileText
                      aria-hidden="true"
                      strokeWidth={1.75}
                      className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-kv-fog"
                    />
                    <input
                      ref={titleRef}
                      id={titleFieldId}
                      data-testid="input-judul"
                      type="text"
                      value={title}
                      onChange={(event) => {
                        setTitle(event.target.value);
                        clearFieldError("title");
                      }}
                      aria-invalid={invalid("title")}
                      aria-describedby={errorId("title")}
                      autoComplete="off"
                      className="kv-input kv-input-icon"
                    />
                  </div>
                  {fieldError("title")}
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor={usernameFieldId} className="kv-label">
                    {t.entryForm.username}
                  </label>
                  <div className="relative">
                    <UserRound
                      aria-hidden="true"
                      strokeWidth={1.75}
                      className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-kv-fog"
                    />
                    <input
                      ref={usernameRef}
                      id={usernameFieldId}
                      data-testid="input-username"
                      type="text"
                      value={username}
                      onChange={(event) => {
                        setUsername(event.target.value);
                        clearFieldError("username");
                      }}
                      aria-invalid={invalid("username")}
                      aria-describedby={errorId("username")}
                      autoComplete="off"
                      className="kv-input kv-input-icon"
                    />
                  </div>
                  {fieldError("username")}
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor={passwordFieldId} className="kv-label">
                    {t.entryForm.password}
                  </label>
                  <div className="relative">
                    <KeyRound
                      aria-hidden="true"
                      strokeWidth={1.75}
                      className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-kv-fog"
                    />
                    <input
                      ref={passwordRef}
                      id={passwordFieldId}
                      data-testid="input-password"
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(event) => {
                        setPassword(event.target.value);
                        clearFieldError("password");
                      }}
                      aria-invalid={invalid("password")}
                      aria-describedby={errorId("password")}
                      autoComplete="off"
                      className="kv-input kv-input-icon font-mono"
                    />
                  </div>
                  {strength && (
                    <div
                      data-testid="kekuatan-sandi"
                      data-score={strength.score}
                      className="flex items-center gap-2.5 pt-0.5"
                    >
                      <span
                        aria-hidden="true"
                        className="flex flex-1 items-center gap-1"
                      >
                        {[1, 2, 3, 4].map((step) => (
                          <span
                            key={step}
                            className={`h-1 flex-1 rounded-full transition-colors duration-200 ${
                              step <= strength.score
                                ? STRENGTH_BAR[strength.score]
                                : "bg-kv-steel"
                            }`}
                          />
                        ))}
                      </span>
                      <span
                        aria-live="polite"
                        className="font-mono text-xs text-kv-fog"
                      >
                        {t.entryForm.strengthPrefix}
                        <span className="text-kv-aluminium">
                          {strength.label}
                        </span>
                      </span>
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="kv-btn kv-btn-secondary min-h-11 px-3"
                    >
                      {showPassword ? (
                        <EyeOff aria-hidden="true" className="size-4" />
                      ) : (
                        <Eye aria-hidden="true" className="size-4" />
                      )}
                      {showPassword ? t.common.hide : t.common.show}
                    </button>
                    <button
                      type="button"
                      aria-expanded={generatorOpen}
                      onClick={() => setGeneratorOpen((prev) => !prev)}
                      className="kv-btn kv-btn-secondary min-h-11 px-3"
                    >
                      <Wand2 aria-hidden="true" className="size-4" />
                      {t.entryForm.generator}
                    </button>
                  </div>
                  {fieldError("password")}
                  {generatorOpen && (
                    <GeneratorPanel
                      onUse={(value) => {
                        setPassword(value);
                        clearFieldError("password");
                      }}
                    />
                  )}
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor={urlFieldId} className="kv-label">
                    URL{" "}
                    <span className="font-normal text-kv-fog">
                      {t.entryForm.optional}
                    </span>
                  </label>
                  <div className="relative">
                    <Link2
                      aria-hidden="true"
                      strokeWidth={1.75}
                      className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-kv-fog"
                    />
                    <input
                      ref={urlRef}
                      id={urlFieldId}
                      data-testid="input-url"
                      type="url"
                      inputMode="url"
                      value={url}
                      onChange={(event) => {
                        setUrl(event.target.value);
                        clearFieldError("url");
                      }}
                      placeholder={t.entryForm.urlPlaceholder}
                      aria-invalid={invalid("url")}
                      aria-describedby={errorId("url")}
                      autoComplete="url"
                      autoCapitalize="off"
                      autoCorrect="off"
                      spellCheck={false}
                      className="kv-input kv-input-icon font-mono"
                    />
                  </div>
                  {fieldError("url")}
                </div>

                <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-[4px] border border-kv-steel bg-kv-obsidian/60 px-3 py-2 text-sm text-kv-aluminium transition-colors has-[:checked]:border-kv-amber/70 has-[:checked]:bg-kv-amber/10">
                  <input
                    type="checkbox"
                    data-testid="input-favorit"
                    checked={favorite}
                    onChange={(event) => setFavorite(event.target.checked)}
                    className="size-4 shrink-0 accent-kv-amber"
                  />
                  <Star
                    aria-hidden="true"
                    strokeWidth={1.75}
                    className={`size-4 shrink-0 ${
                      favorite ? "fill-current text-kv-amber" : "text-kv-fog"
                    }`}
                  />
                  <span className="min-w-0 flex-1">
                    {t.entryForm.favorite}
                  </span>
                </label>

                <fieldset className="flex min-w-0 flex-col gap-2.5 rounded-[4px] border border-kv-steel bg-kv-obsidian/60 px-3 py-3">
                  <legend className="kv-label px-1.5">
                    {t.entryForm.totpLegend}
                  </legend>
                  {entry?.hasTotp ? (
                    <>
                      <p className="text-sm leading-relaxed text-kv-fog">
                        {t.entryForm.totpExisting}
                      </p>
                      <div className="grid gap-2 sm:grid-cols-3">
                        {TOTP_CHOICES.map((choice) => {
                          const selected = totpChoice === choice;
                          const label =
                            choice === "keep"
                              ? t.entryForm.totpKeep
                              : choice === "set"
                                ? t.entryForm.totpReplace
                                : t.entryForm.totpRemove;
                          return (
                            <label
                              key={choice}
                              data-selected={selected}
                              className="kv-option min-w-0 gap-2 px-2.5 py-2"
                            >
                              <input
                                type="radio"
                                name="totp-pilihan"
                                value={choice}
                                checked={selected}
                                onChange={() => {
                                  setTotpChoice(choice);
                                  setTotpError(null);
                                }}
                                data-testid={`pilih-totp-${choice}`}
                                className="sr-only"
                              />
                              <span className="min-w-0 flex-1 text-sm font-medium">
                                {label}
                              </span>
                              <span className="kv-radio-dot" aria-hidden="true" />
                            </label>
                          );
                        })}
                      </div>
                      {totpChoice === "remove" && (
                        <p className="text-sm text-kv-alert">
                          {t.entryForm.totpRemoveHint}
                        </p>
                      )}
                    </>
                  ) : (
                    <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-kv-aluminium">
                      <input
                        type="checkbox"
                        data-testid="input-totp-aktif"
                        checked={totpChoice === "set"}
                        onChange={(event) => {
                          setTotpChoice(event.target.checked ? "set" : "keep");
                          setTotpError(null);
                        }}
                        className="size-4 shrink-0 accent-kv-amber"
                      />
                      <ShieldCheck
                        aria-hidden="true"
                        strokeWidth={1.75}
                        className={`size-4 shrink-0 ${
                          totpChoice === "set" ? "text-kv-amber" : "text-kv-fog"
                        }`}
                      />
                      <span className="min-w-0 flex-1">
                        {t.entryForm.totpEnable}
                      </span>
                    </label>
                  )}
                  {totpChoice === "set" && (
                    <div className="flex flex-col gap-3">
                      <p className="text-xs text-kv-fog">
                        {t.entryForm.totpIntro}
                      </p>
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor={totpSecretId} className="kv-label">
                          {t.entryForm.totpSecret}
                        </label>
                        <input
                          ref={totpSecretRef}
                          id={totpSecretId}
                          data-testid="input-totp-rahasia"
                          type="text"
                          value={totpSecret}
                          onChange={(event) => {
                            setTotpSecret(event.target.value);
                            setTotpError(null);
                          }}
                          placeholder={t.entryForm.totpSecretPlaceholder}
                          aria-invalid={totpError ? "true" : undefined}
                          aria-describedby={totpError ? totpErrorId : undefined}
                          autoComplete="off"
                          autoCapitalize="characters"
                          autoCorrect="off"
                          spellCheck={false}
                          className="kv-input font-mono"
                        />
                        {totpError && (
                          <p
                            role="alert"
                            id={totpErrorId}
                            className="flex items-start gap-2 text-sm text-kv-alert"
                          >
                            <CircleAlert
                              aria-hidden="true"
                              className="mt-0.5 size-4 shrink-0"
                            />
                            <span>{totpError}</span>
                          </p>
                        )}
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="flex flex-col gap-1.5">
                          <label htmlFor={totpAlgorithmId} className="kv-label">
                            {t.entryForm.totpAlgorithm}
                          </label>
                          <select
                            id={totpAlgorithmId}
                            data-testid="input-totp-algoritma"
                            value={totpAlgorithm}
                            onChange={(event) =>
                              setTotpAlgorithm(
                                event.target.value as TotpAlgorithm,
                              )
                            }
                            className="kv-input font-mono"
                          >
                            {TOTP_ALGORITHMS.map((algorithm) => (
                              <option key={algorithm} value={algorithm}>
                                {algorithm}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="flex flex-col gap-1.5">
                          <label htmlFor={totpDigitsId} className="kv-label">
                            {t.entryForm.totpDigits}
                          </label>
                          <select
                            id={totpDigitsId}
                            data-testid="input-totp-digit"
                            value={totpDigits}
                            onChange={(event) =>
                              setTotpDigits(
                                Number(event.target.value) === 8 ? 8 : 6,
                              )
                            }
                            className="kv-input font-mono"
                          >
                            {TOTP_DIGITS.map((digits) => (
                              <option key={digits} value={digits}>
                                {digits}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                      <p className="text-xs text-kv-fog">
                        {t.entryForm.totpPeriod}:{" "}
                        <span className="text-kv-aluminium">
                          {t.entryForm.totpPeriodValue}
                        </span>
                      </p>
                    </div>
                  )}
                </fieldset>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor={notesFieldId} className="kv-label">
                    {t.entryForm.notes}
                  </label>
                  <div className="relative">
                    <StickyNote
                      aria-hidden="true"
                      strokeWidth={1.75}
                      className="pointer-events-none absolute left-3 top-3 size-4 text-kv-fog"
                    />
                    <textarea
                      ref={notesRef}
                      id={notesFieldId}
                      data-testid="input-notes"
                      rows={5}
                      value={notes}
                      onChange={(event) => {
                        setNotes(event.target.value);
                        clearFieldError("notes");
                      }}
                      aria-invalid={invalid("notes")}
                      aria-describedby={errorId("notes")}
                      className="kv-input kv-input-icon font-mono"
                    />
                  </div>
                  {fieldError("notes")}
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-kv-line pt-4">
                  <button
                    ref={saveRef}
                    type="submit"
                    data-testid="tombol-simpan"
                    disabled={
                      saving ||
                      notesLoading ||
                      passwordLoadError !== null ||
                      notesLoadError !== null
                    }
                    className="kv-btn kv-btn-primary min-h-11 flex-1 px-4 sm:flex-none"
                  >
                    {saving ? (
                      <LoaderCircle
                        aria-hidden="true"
                        className="kv-spin size-4"
                      />
                    ) : (
                      <Check aria-hidden="true" className="size-4" />
                    )}
                    {t.entryForm.save}
                  </button>
                  <button
                    type="button"
                    onClick={handleClose}
                    disabled={saving}
                    className="kv-btn kv-btn-quiet min-h-11 px-4"
                  >
                    {t.common.cancel}
                  </button>
                </div>
              </form>
            )}
          </section>
        </motion.div>
      </div>

      {verifyOpen && (
        <VerifySheet
          entryId={entry?.id ?? ""}
          onClose={handleVerifyClose}
          onVerified={handleVerified}
        />
      )}
    </>
  );
}
