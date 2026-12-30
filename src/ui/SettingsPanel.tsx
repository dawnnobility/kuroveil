import { useEffect, useId, useRef, useState } from "react";
import {
  Check,
  CircleAlert,
  CloudFog,
  Download,
  Droplet,
  FileText,
  KeyRound,
  Languages,
  LoaderCircle,
  Moon,
  Palette,
  RotateCcw,
  ShieldCheck,
  Sun,
  Upload,
  X,
} from "lucide-react";
import { motion } from "motion/react";
import { api, normalizeError } from "../lib/api";
import { useBackButton } from "../lib/backButton";
import {
  APP_VERSION,
  BACKGROUND_GRACE_CHOICES_MS,
  IDLE_LOCK_CHOICES_MS,
  PASSPHRASE_WORDS_MAX,
  PASSPHRASE_WORDS_MIN,
  PASSWORD_LEN_MAX,
  PASSWORD_LEN_MIN,
} from "../lib/constants";
import { LANGUAGES, translate } from "../lib/i18n";
import type {
  AutofillStatus,
  ImportPreview,
  VaultSettings,
} from "../lib/types";
import { useI18n } from "../lib/useI18n";
import {
  useMotionReduced,
  usePrefs,
  type AccentPref,
  type MotionPref,
  type ThemePref,
} from "../store/usePrefs";
import { useVault } from "../store/useVault";
import { ChangePasswordDialog } from "./ChangePasswordDialog";
import { ExportBackupDialog } from "./ExportBackupDialog";
import { ImportDialog } from "./ImportDialog";
import { RestoreBackupDialog } from "./RestoreBackupDialog";
import { VerifyBackupDialog } from "./VerifyBackupDialog";
import { WaxSeal } from "./ornaments";

const SHEET_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

const THEME_OPTIONS: Array<{
  id: ThemePref;
  preview: string;
  icon: typeof Moon;
}> = [
  { id: "malam", preview: "kv-preview-malam", icon: Moon },
  { id: "tinta", preview: "kv-preview-tinta", icon: Droplet },
  { id: "fajar", preview: "kv-preview-fajar", icon: Sun },
  { id: "kabut", preview: "kv-preview-kabut", icon: CloudFog },
];

const ACCENT_OPTIONS: Array<{
  id: AccentPref;
  swatch: string;
}> = [
  { id: "emas", swatch: "bg-kv-swatch-emas" },
  { id: "zamrud", swatch: "bg-kv-swatch-zamrud" },
  { id: "nilam", swatch: "bg-kv-swatch-nilam" },
  { id: "delima", swatch: "bg-kv-swatch-delima" },
  { id: "kecubung", swatch: "bg-kv-swatch-kecubung" },
  { id: "pirus", swatch: "bg-kv-swatch-pirus" },
  { id: "koral", swatch: "bg-kv-swatch-koral" },
  { id: "perak", swatch: "bg-kv-swatch-perak" },
];

const MOTION_IDS: MotionPref[] = ["system", "full", "reduced"];

type ToggleKey = "lowercase" | "uppercase" | "digits" | "symbols";

const TOGGLE_KEYS: ToggleKey[] = ["lowercase", "uppercase", "digits", "symbols"];

export interface SettingsPanelProps {
  onClose(): void;
}

export function SettingsPanel({ onClose }: SettingsPanelProps) {
  const { t } = useI18n();
  const reducedMotion = useMotionReduced();
  const theme = usePrefs((state) => state.theme);
  const accent = usePrefs((state) => state.accent);
  const motionPref = usePrefs((state) => state.motion);
  const language = usePrefs((state) => state.language);
  const generator = usePrefs((state) => state.generator);
  const setTheme = usePrefs((state) => state.setTheme);
  const setAccent = usePrefs((state) => state.setAccent);
  const setMotion = usePrefs((state) => state.setMotion);
  const setLanguage = usePrefs((state) => state.setLanguage);
  const setGeneratorMode = usePrefs((state) => state.setGeneratorMode);
  const setGeneratorOptions = usePrefs((state) => state.setGeneratorOptions);
  const setGeneratorWords = usePrefs((state) => state.setGeneratorWords);
  const resetPrefs = usePrefs((state) => state.resetPrefs);
  const phase = useVault((state) => state.phase);
  const unlocked = phase === "unlocked";
  const handleLocked = useVault((state) => state.handleLocked);
  const showToast = useVault((state) => state.showToast);

  const [dialog, setDialog] = useState<
    "password" | "export" | "restore" | "verify" | "import" | null
  >(null);
  const [verifyJson, setVerifyJson] = useState<string | null>(null);
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(
    null,
  );
  const [autofillStatus, setAutofillStatus] = useState<AutofillStatus | null>(
    null,
  );
  const [autofillLoading, setAutofillLoading] = useState(false);
  const [lockSettings, setLockSettings] = useState<VaultSettings | null>(null);
  const [lockLoading, setLockLoading] = useState(false);
  const [lockSaving, setLockSaving] = useState(false);
  const [lockError, setLockError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  const titleId = useId();
  const lengthId = useId();
  const wordsId = useId();
  const wordsHintId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const [wordsText, setWordsText] = useState(() => String(generator.words));

  useBackButton(onClose);

  useEffect(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) {
      previousFocusRef.current = active;
    }
    closeRef.current?.focus();
    return () => {
      const previous = previousFocusRef.current;
      if (previous && previous.isConnected) {
        previous.focus();
      }
    };
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && dialog === null) {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [dialog, onClose]);

  useEffect(() => {
    setWordsText(String(generator.words));
  }, [generator.words]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  async function loadLockSettings() {
    setLockLoading(true);
    setLockError(null);
    try {
      const result = await api.lockSettings();
      if (!mountedRef.current) return;
      setLockSettings(result);
      setLockLoading(false);
    } catch (err) {
      if (!mountedRef.current) return;
      setLockLoading(false);
      const normalized = normalizeError(err);
      if (normalized.code === "LOCKED") {
        handleLocked();
        onClose();
        return;
      }
      setLockError(normalized.message);
    }
  }

  useEffect(() => {
    if (!unlocked) return;
    void loadLockSettings();
  }, [unlocked]);

  async function loadAutofillStatus() {
    setAutofillLoading(true);
    try {
      const status = await api.autofillStatus();
      if (!mountedRef.current) return;
      setAutofillStatus(status);
    } catch (err) {
      if (!mountedRef.current) return;
      const normalized = normalizeError(err);
      if (normalized.code === "LOCKED") {
        handleLocked();
        onClose();
        return;
      }
      setAutofillStatus({ available: false, enabled: false });
    } finally {
      if (mountedRef.current) setAutofillLoading(false);
    }
  }

  useEffect(() => {
    if (!unlocked) {
      setAutofillStatus(null);
      return;
    }
    void loadAutofillStatus();
    function handleVisibility() {
      if (document.visibilityState === "visible") {
        void loadAutofillStatus();
      }
    }
    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
  }, [unlocked]);

  async function handleVerifyPick() {
    try {
      const json = await api.pickBackup(language);
      if (!mountedRef.current) return;
      if (json === null) return;
      setVerifyJson(json);
      setDialog("verify");
    } catch (err) {
      if (!mountedRef.current) return;
      const normalized = normalizeError(err);
      if (normalized.code === "LOCKED") {
        handleLocked();
        onClose();
        return;
      }
      showToast(normalized.message);
    }
  }

  async function handleImportPick() {
    try {
      const preview = await api.importPreview(language);
      if (!mountedRef.current) return;
      if (preview === null) return;
      setImportPreview(preview);
      setDialog("import");
    } catch (err) {
      if (!mountedRef.current) return;
      const normalized = normalizeError(err);
      if (normalized.code === "LOCKED") {
        handleLocked();
        onClose();
        return;
      }
      showToast(normalized.message);
    }
  }

  async function handleOpenAutofillSettings() {
    try {
      await api.openAutofillSettings();
    } catch (err) {
      if (!mountedRef.current) return;
      const normalized = normalizeError(err);
      if (normalized.code === "LOCKED") {
        handleLocked();
        onClose();
        return;
      }
      showToast(
        normalized.code === "AUTOFILL_SETTINGS_FAILED"
          ? t.errors.AUTOFILL_SETTINGS_FAILED
          : normalized.message,
      );
    }
  }

  async function saveLockSettings(next: VaultSettings) {
    if (lockSaving) return;
    setLockSaving(true);
    setLockError(null);
    try {
      const saved = await api.saveSettings(next);
      if (!mountedRef.current) return;
      setLockSettings(saved);
      useVault.getState().setIdleLockMs(saved.idleLockMs);
      setLockSaving(false);
      showToast(t.toasts.autoLockSaved);
    } catch (err) {
      if (!mountedRef.current) return;
      setLockSaving(false);
      const normalized = normalizeError(err);
      if (normalized.code === "LOCKED") {
        handleLocked();
        onClose();
        return;
      }
      setLockError(normalized.message);
    }
  }

  function lockLabel(ms: number) {
    return ms >= 60_000 && ms % 60_000 === 0
      ? t.settings.minutes(ms / 60_000)
      : t.settings.seconds(ms / 1000);
  }

  const parsedWords = Number(wordsText);
  const wordsValid =
    wordsText.trim() !== "" &&
    Number.isInteger(parsedWords) &&
    parsedWords >= PASSPHRASE_WORDS_MIN &&
    parsedWords <= PASSPHRASE_WORDS_MAX;

  function handleWordsChange(value: string) {
    setWordsText(value);
    const parsed = Number(value);
    if (
      value.trim() !== "" &&
      Number.isInteger(parsed) &&
      parsed >= PASSPHRASE_WORDS_MIN &&
      parsed <= PASSPHRASE_WORDS_MAX
    ) {
      setGeneratorWords(parsed);
    }
  }

  function handleWordsBlur() {
    if (!wordsValid) {
      setWordsText(String(generator.words));
    }
  }

  const enabledCount = TOGGLE_KEYS.filter(
    (key) => generator.options[key],
  ).length;

  function toggleOption(key: ToggleKey) {
    if (generator.options[key] && enabledCount <= 1) return;
    setGeneratorOptions({
      ...generator.options,
      [key]: !generator.options[key],
    });
  }

  const tabClass = (active: boolean) =>
    `inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-[3px] border px-3 py-2 text-sm font-medium transition-colors duration-150 ${
      active
        ? "border-kv-amber bg-kv-obsidian text-kv-amber"
        : "border-transparent text-kv-fog hover:bg-kv-graphite hover:text-kv-aluminium"
    }`;

  const optionClass = "kv-option flex-col items-stretch gap-2 p-2.5";

  const autofillText =
    autofillStatus === null
      ? null
      : !autofillStatus.available
        ? t.settings.autofillUnavailable
        : autofillStatus.enabled
          ? t.settings.autofillActive
          : t.settings.autofillInactive;

  const initial = reducedMotion ? { opacity: 0 } : { opacity: 0, y: 24 };
  const animate = reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 };
  const transition = reducedMotion
    ? { duration: 0.24 }
    : { duration: 0.24, ease: SHEET_EASE };

  return (
    <>
    <div
      inert={dialog !== null}
      aria-hidden={dialog !== null ? true : undefined}
      className="kv-scrim fixed inset-0 z-50 flex items-end justify-center overflow-y-auto px-4 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:items-center sm:p-6"
    >
      <motion.div
        initial={initial}
        animate={animate}
        transition={transition}
        className="w-full max-w-[520px]"
      >
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          data-testid="panel-pengaturan"
          className="kv-panel kv-brackets relative flex max-h-[calc(100dvh-2rem)] flex-col"
        >
          <div className="flex min-h-0 flex-col gap-5 overflow-y-auto p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <span className="kv-icon-badge" aria-hidden="true">
                <Palette className="size-5" strokeWidth={1.75} />
              </span>
              <div className="flex min-w-0 flex-col gap-1">
                <p className="kv-eyebrow">{t.settings.eyebrow}</p>
                <h2
                  id={titleId}
                  className="font-display text-2xl leading-tight text-kv-aluminium"
                >
                  {t.settings.title}
                </h2>
              </div>
            </div>
            <button
              ref={closeRef}
              type="button"
              aria-label={t.settings.close}
              data-testid="tombol-tutup-pengaturan"
              onClick={onClose}
              className="kv-icon-btn"
            >
              <X aria-hidden="true" className="size-4" />
            </button>
          </div>

          <fieldset className="min-w-0 border-t border-kv-line pt-3">
            <legend className="kv-label px-1.5">{t.settings.themeLegend}</legend>
            <div className="mt-1 grid grid-cols-2 gap-2.5">
              {THEME_OPTIONS.map(({ id, preview, icon: Icon }) => {
                const selected = theme === id;
                const { label, hint } = t.settings.themes[id];
                return (
                  <label
                    key={id}
                    data-selected={selected}
                    className={optionClass}
                  >
                    <input
                      type="radio"
                      name="tema"
                      value={id}
                      checked={selected}
                      onChange={() => setTheme(id)}
                      data-testid={`pilih-tema-${id}`}
                      className="sr-only"
                    />
                    <span
                      aria-hidden="true"
                      className={`${preview} block h-12 w-full rounded-[3px] border border-kv-line`}
                    />
                    <span className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5 text-sm font-semibold text-kv-aluminium">
                        <Icon
                          aria-hidden="true"
                          strokeWidth={1.75}
                          className="size-3.5 shrink-0 text-kv-amber"
                        />
                        {label}
                      </span>
                      <span className="kv-radio-dot" aria-hidden="true" />
                    </span>
                    <span className="text-xs font-normal text-kv-fog">
                      {hint}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <fieldset className="min-w-0 border-t border-kv-line pt-3">
            <legend className="kv-label px-1.5">{t.settings.accentLegend}</legend>
            <div className="mt-1 grid grid-cols-2 gap-2">
              {ACCENT_OPTIONS.map(({ id, swatch }) => {
                const selected = accent === id;
                const label = t.settings.accents[id];
                return (
                  <label
                    key={id}
                    data-selected={selected}
                    className="kv-option min-w-0 gap-2 px-2.5 py-2"
                  >
                    <input
                      type="radio"
                      name="aksen"
                      value={id}
                      checked={selected}
                      onChange={() => setAccent(id)}
                      data-testid={`pilih-aksen-${id}`}
                      className="sr-only"
                    />
                    <span
                      aria-hidden="true"
                      className={`size-4 shrink-0 rounded-full border border-kv-edge ${swatch}`}
                    />
                    <span className="min-w-0 flex-1 text-sm font-medium">
                      {label}
                    </span>
                    <span className="kv-radio-dot" aria-hidden="true" />
                  </label>
                );
              })}
            </div>
          </fieldset>

          <fieldset className="min-w-0 border-t border-kv-line pt-3">
            <legend className="kv-label px-1.5">{t.settings.motionLegend}</legend>
            <div className="mt-1 grid gap-2 sm:grid-cols-3">
              {MOTION_IDS.map((id) => {
                const selected = motionPref === id;
                const { label, hint } = t.settings.motions[id];
                return (
                  <label
                    key={id}
                    data-selected={selected}
                    className={optionClass}
                  >
                    <input
                      type="radio"
                      name="gerakan"
                      value={id}
                      checked={selected}
                      onChange={() => setMotion(id)}
                      data-testid={`pilih-gerakan-${id}`}
                      className="sr-only"
                    />
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-kv-aluminium">
                        {label}
                      </span>
                      <span className="kv-radio-dot" aria-hidden="true" />
                    </span>
                    <span className="text-xs font-normal text-kv-fog">
                      {hint}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <fieldset className="min-w-0 border-t border-kv-line pt-3">
            <legend className="kv-label px-1.5">{t.settings.languageLegend}</legend>
            <div className="mt-1 grid grid-cols-2 gap-2">
              {LANGUAGES.map((id) => {
                const selected = language === id;
                return (
                  <label
                    key={id}
                    data-selected={selected}
                    className="kv-option min-w-0 gap-2 px-2.5 py-2"
                  >
                    <input
                      type="radio"
                      name="bahasa"
                      value={id}
                      checked={selected}
                      onChange={() => setLanguage(id)}
                      data-testid={`pilih-bahasa-${id}`}
                      className="sr-only"
                    />
                    <Languages
                      aria-hidden="true"
                      strokeWidth={1.75}
                      className="size-4 shrink-0 text-kv-amber"
                    />
                    <span className="min-w-0 flex-1 text-sm font-medium">
                      {t.settings.languages[id]}
                    </span>
                    <span className="kv-radio-dot" aria-hidden="true" />
                  </label>
                );
              })}
            </div>
          </fieldset>

          <fieldset className="min-w-0 border-t border-kv-line pt-3">
            <legend className="kv-label px-1.5">{t.settings.generatorLegend}</legend>
            <div className="mt-1 flex flex-col gap-3">
            <p className="text-sm leading-relaxed text-kv-fog">
              {t.settings.generatorIntro}
            </p>
            <div
              className="flex gap-1 rounded-[4px] border border-kv-steel bg-kv-graphite/70 p-1"
              role="group"
              aria-label={t.settings.generatorModeAria}
            >
              <button
                type="button"
                aria-pressed={generator.mode === "password"}
                data-testid="mode-bawaan-password"
                onClick={() => setGeneratorMode("password")}
                className={tabClass(generator.mode === "password")}
              >
                <KeyRound
                  aria-hidden="true"
                  strokeWidth={1.75}
                  className="size-4 shrink-0"
                />
                {t.settings.passwordMode}
              </button>
              <button
                type="button"
                aria-pressed={generator.mode === "passphrase"}
                data-testid="mode-bawaan-passphrase"
                onClick={() => setGeneratorMode("passphrase")}
                className={tabClass(generator.mode === "passphrase")}
              >
                <FileText
                  aria-hidden="true"
                  strokeWidth={1.75}
                  className="size-4 shrink-0"
                />
                {t.settings.passphraseMode}
              </button>
            </div>

            {generator.mode === "password" ? (
              <div className="flex flex-col gap-2.5">
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={lengthId}
                      className="text-sm font-medium text-kv-aluminium"
                    >
                      {t.settings.passwordLength}
                    </label>
                    <span className="rounded-[3px] border border-kv-steel bg-kv-obsidian px-2 py-0.5 font-mono text-xs tabular-nums text-kv-aluminium">
                      {generator.options.length}
                    </span>
                  </div>
                  <input
                    id={lengthId}
                    data-testid="bawaan-panjang"
                    type="range"
                    min={PASSWORD_LEN_MIN}
                    max={PASSWORD_LEN_MAX}
                    value={generator.options.length}
                    onChange={(event) =>
                      setGeneratorOptions({
                        ...generator.options,
                        length: Number(event.target.value),
                      })
                    }
                    className="min-h-11 w-full accent-kv-amber"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {TOGGLE_KEYS.map((key) => {
                    const lockedOn =
                      generator.options[key] && enabledCount <= 1;
                    return (
                      <label
                        key={key}
                        className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[4px] border border-kv-steel bg-kv-obsidian/70 px-3 text-sm text-kv-aluminium transition-colors hover:border-kv-edge has-[:checked]:border-kv-edge has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-70"
                      >
                        <input
                          type="checkbox"
                          checked={generator.options[key]}
                          disabled={lockedOn}
                          onChange={() => toggleOption(key)}
                          data-testid={`bawaan-${key}`}
                          className="size-4 shrink-0 accent-kv-amber"
                        />
                        {t.generator.toggles[key]}
                      </label>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor={wordsId}
                  className="text-sm font-medium text-kv-aluminium"
                >
                  {t.settings.wordCount}
                </label>
                <input
                  id={wordsId}
                  data-testid="bawaan-jumlah-kata"
                  type="number"
                  min={PASSPHRASE_WORDS_MIN}
                  max={PASSPHRASE_WORDS_MAX}
                  step={1}
                  value={wordsText}
                  onChange={(event) => handleWordsChange(event.target.value)}
                  onBlur={handleWordsBlur}
                  aria-invalid={wordsValid ? undefined : "true"}
                  aria-describedby={wordsHintId}
                  className="kv-input font-mono"
                />
                <p
                  id={wordsHintId}
                  className={`text-xs ${
                    wordsValid ? "text-kv-fog" : "text-kv-alert"
                  }`}
                >
                  {wordsValid
                    ? t.settings.wordsValid(
                        PASSPHRASE_WORDS_MIN,
                        PASSPHRASE_WORDS_MAX,
                      )
                    : t.settings.wordsInvalid(
                        PASSPHRASE_WORDS_MIN,
                        PASSPHRASE_WORDS_MAX,
                      )}
                </p>
              </div>
            )}
            </div>
          </fieldset>

          {unlocked && (
            <>
              <fieldset
                data-testid="bagian-kunci-otomatis"
                className="min-w-0 border-t border-kv-line pt-3"
              >
                <legend className="kv-label px-1.5">
                  {t.settings.autoLockLegend}
                </legend>
                <div className="mt-1 flex flex-col gap-3">
                  <p className="text-sm leading-relaxed text-kv-fog">
                    {t.settings.autoLockIntro}
                  </p>
                  {lockLoading && (
                    <p
                      role="status"
                      className="flex items-center gap-2.5 rounded-[4px] border border-kv-line bg-kv-graphite/60 px-3 py-2.5 text-sm text-kv-fog"
                    >
                      <LoaderCircle
                        aria-hidden="true"
                        className="kv-spin size-4 shrink-0 text-kv-amber"
                      />
                      {t.settings.autoLockLoading}
                    </p>
                  )}
                  {lockError !== null && (
                    <div className="flex flex-col items-start gap-2.5 rounded-[4px] border border-kv-alert/50 bg-kv-obsidian px-3 py-2.5">
                      <p
                        role="alert"
                        className="flex items-start gap-2 text-sm text-kv-alert"
                      >
                        <CircleAlert
                          aria-hidden="true"
                          className="mt-0.5 size-4 shrink-0"
                        />
                        <span>{translate(lockError, language)}</span>
                      </p>
                      <button
                        type="button"
                        onClick={() => void loadLockSettings()}
                        className="kv-btn kv-btn-secondary min-h-11 px-3"
                      >
                        <RotateCcw aria-hidden="true" className="size-4" />
                        {t.common.retry}
                      </button>
                    </div>
                  )}
                  {lockSettings !== null && (
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="flex flex-col gap-1.5">
                        <span
                          id="label-kunci-diam"
                          className="kv-label"
                        >
                          {t.settings.idleLabel}
                        </span>
                        <div
                          role="radiogroup"
                          aria-labelledby="label-kunci-diam"
                          className="grid grid-cols-2 gap-2"
                        >
                          {IDLE_LOCK_CHOICES_MS.map((ms) => {
                            const selected = lockSettings.idleLockMs === ms;
                            return (
                              <label
                                key={ms}
                                data-selected={selected}
                                className="kv-option min-w-0 px-2.5 py-2 text-sm"
                              >
                                <input
                                  type="radio"
                                  name="kunci-diam"
                                  value={ms}
                                  checked={selected}
                                  disabled={lockSaving}
                                  onChange={() =>
                                    void saveLockSettings({
                                      ...lockSettings,
                                      idleLockMs: ms,
                                    })
                                  }
                                  data-testid={`pilih-kunci-diam-${ms}`}
                                  className="sr-only"
                                />
                                <span className="min-w-0 flex-1 font-medium">
                                  {lockLabel(ms)}
                                </span>
                                <span
                                  className="kv-radio-dot"
                                  aria-hidden="true"
                                />
                              </label>
                            );
                          })}
                        </div>
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <span
                          id="label-kunci-latar"
                          className="kv-label"
                        >
                          {t.settings.graceLabel}
                        </span>
                        <div
                          role="radiogroup"
                          aria-labelledby="label-kunci-latar"
                          className="grid grid-cols-2 gap-2"
                        >
                          {BACKGROUND_GRACE_CHOICES_MS.map((ms) => {
                            const selected =
                              lockSettings.backgroundGraceMs === ms;
                            return (
                              <label
                                key={ms}
                                data-selected={selected}
                                className="kv-option min-w-0 px-2.5 py-2 text-sm"
                              >
                                <input
                                  type="radio"
                                  name="kunci-latar"
                                  value={ms}
                                  checked={selected}
                                  disabled={lockSaving}
                                  onChange={() =>
                                    void saveLockSettings({
                                      ...lockSettings,
                                      backgroundGraceMs: ms,
                                    })
                                  }
                                  data-testid={`pilih-kunci-latar-${ms}`}
                                  className="sr-only"
                                />
                                <span className="min-w-0 flex-1 font-medium">
                                  {lockLabel(ms)}
                                </span>
                                <span
                                  className="kv-radio-dot"
                                  aria-hidden="true"
                                />
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}
                  {lockSaving && (
                    <p
                      role="status"
                      className="text-xs font-mono text-kv-fog"
                    >
                      {t.settings.autoLockSaving}
                    </p>
                  )}
                </div>
              </fieldset>

              <fieldset className="min-w-0 border-t border-kv-line pt-3">
                <legend className="kv-label px-1.5">
                  {t.settings.passwordLegend}
                </legend>
                <div className="mt-1">
                  <button
                    type="button"
                    data-testid="tombol-ganti-sandi-induk"
                    onClick={() => setDialog("password")}
                    className="kv-btn kv-btn-secondary min-h-11 w-full px-4 sm:w-auto"
                  >
                    <KeyRound aria-hidden="true" className="size-4" />
                    {t.settings.changePassword}
                  </button>
                </div>
              </fieldset>

              <fieldset className="min-w-0 border-t border-kv-line pt-3">
                <legend className="kv-label px-1.5">
                  {t.settings.backupLegend}
                </legend>
                <div className="mt-1 flex flex-col gap-3">
                  <p className="text-sm leading-relaxed text-kv-fog">
                    {t.settings.backupIntro}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      data-testid="tombol-ekspor-cadangan-pengaturan"
                      onClick={() => setDialog("export")}
                      className="kv-btn kv-btn-secondary min-h-11 px-4"
                    >
                      <Download aria-hidden="true" className="size-4" />
                      {t.backup.exportButton}
                    </button>
                    <button
                      type="button"
                      data-testid="tombol-uji-cadangan"
                      onClick={() => void handleVerifyPick()}
                      className="kv-btn kv-btn-quiet min-h-11 px-4"
                    >
                      <ShieldCheck aria-hidden="true" className="size-4" />
                      {t.settings.verifyBackup}
                    </button>
                    <button
                      type="button"
                      data-testid="tombol-pulihkan-cadangan-pengaturan"
                      onClick={() => setDialog("restore")}
                      className="kv-btn kv-btn-quiet min-h-11 px-4"
                    >
                      <Upload aria-hidden="true" className="size-4" />
                      {t.backup.restoreButton}
                    </button>
                  </div>
                </div>
              </fieldset>

              <fieldset
                data-testid="bagian-impor"
                className="min-w-0 border-t border-kv-line pt-3"
              >
                <legend className="kv-label px-1.5">
                  {t.settings.importLegend}
                </legend>
                <div className="mt-1 flex flex-col gap-3">
                  <p className="text-sm leading-relaxed text-kv-fog">
                    {t.settings.importIntro}
                  </p>
                  <div>
                    <button
                      type="button"
                      data-testid="tombol-impor"
                      onClick={() => void handleImportPick()}
                      className="kv-btn kv-btn-secondary min-h-11 px-4"
                    >
                      <FileText aria-hidden="true" className="size-4" />
                      {t.settings.importButton}
                    </button>
                  </div>
                </div>
              </fieldset>

              <fieldset
                data-testid="bagian-autofill"
                className="min-w-0 border-t border-kv-line pt-3"
              >
                <legend className="kv-label px-1.5">
                  {t.settings.autofillLegend}
                </legend>
                <div className="mt-1 flex flex-col gap-3">
                  <p className="text-sm leading-relaxed text-kv-fog">
                    {t.settings.autofillIntro}
                  </p>
                  {autofillLoading && autofillStatus === null ? (
                    <p
                      role="status"
                      className="flex items-center gap-2 text-sm text-kv-fog"
                    >
                      <LoaderCircle
                        aria-hidden="true"
                        className="kv-spin size-4"
                      />
                      {t.settings.autofillLoading}
                    </p>
                  ) : autofillText !== null ? (
                    <p
                      data-testid="status-autofill"
                      className="flex items-center gap-2.5 rounded-[4px] border border-kv-line bg-kv-obsidian/60 px-3 py-2.5 text-sm text-kv-aluminium"
                    >
                      <ShieldCheck
                        aria-hidden="true"
                        className="size-4 shrink-0 text-kv-amber"
                      />
                      {autofillText}
                    </p>
                  ) : null}
                  {autofillStatus?.available && (
                    <div>
                      <button
                        type="button"
                        data-testid="tombol-pengaturan-autofill"
                        onClick={() => void handleOpenAutofillSettings()}
                        className="kv-btn kv-btn-secondary min-h-11 px-4"
                      >
                        <ShieldCheck aria-hidden="true" className="size-4" />
                        {t.settings.autofillOpenSettings}
                      </button>
                    </div>
                  )}
                </div>
              </fieldset>
            </>
          )}

          <div className="flex flex-col gap-2 border-t border-kv-line pt-4">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="tombol-reset-pengaturan"
                onClick={resetPrefs}
                className="kv-btn kv-btn-quiet min-h-11 px-3"
              >
                <RotateCcw aria-hidden="true" className="size-4" />
                {t.settings.reset}
              </button>
              <button
                type="button"
                data-testid="tombol-selesai-pengaturan"
                onClick={onClose}
                className="kv-btn kv-btn-primary ml-auto min-h-11 px-4"
              >
                <Check aria-hidden="true" className="size-4" />
                {t.settings.done}
              </button>
            </div>
            <div className="flex items-center gap-3 pt-1">
              <WaxSeal className="size-9 shrink-0 text-kv-amber" />
              <div className="flex min-w-0 flex-col gap-0.5">
                <p className="font-mono text-xs font-medium uppercase tracking-[0.12em] text-kv-amber">
                  {t.ornaments.version(APP_VERSION)}
                </p>
                <p
                  data-testid="footer-suite"
                  className="text-xs leading-relaxed text-kv-fog"
                >
                  {t.ornaments.footerSuite}
                </p>
              </div>
            </div>
            <p className="text-xs text-kv-fog">
              {t.settings.storedNote}
            </p>
          </div>
          </div>
        </section>
      </motion.div>
    </div>
    {dialog === "password" && (
      <ChangePasswordDialog onClose={() => setDialog(null)} />
    )}
    {dialog === "export" && (
      <ExportBackupDialog onClose={() => setDialog(null)} />
    )}
    {dialog === "restore" && (
      <RestoreBackupDialog allowMerge onClose={() => setDialog(null)} />
    )}
    {dialog === "verify" && verifyJson !== null && (
      <VerifyBackupDialog
        backupJson={verifyJson}
        onClose={() => {
          setDialog(null);
          setVerifyJson(null);
        }}
      />
    )}
    {dialog === "import" && importPreview !== null && (
      <ImportDialog
        preview={importPreview}
        onClose={() => {
          setDialog(null);
          setImportPreview(null);
        }}
      />
    )}
    </>
  );
}
