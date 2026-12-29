import { useEffect, useId, useRef, useState } from "react";
import {
  Check,
  CircleAlert,
  Copy,
  Dices,
  FileText,
  KeyRound,
} from "lucide-react";
import { api, normalizeError } from "../lib/api";
import {
  PASSPHRASE_WORDS_MAX,
  PASSPHRASE_WORDS_MIN,
  PASSWORD_LEN_MAX,
  PASSWORD_LEN_MIN,
} from "../lib/constants";
import { translate } from "../lib/i18n";
import type { PasswordOptions } from "../lib/types";
import { useI18n } from "../lib/useI18n";
import { usePrefs, type GeneratorMode } from "../store/usePrefs";
import { useVault } from "../store/useVault";

export interface GeneratorPanelProps {
  onUse(password: string): void;
}

type ToggleKey = "lowercase" | "uppercase" | "digits" | "symbols";

const TOGGLE_KEYS: ToggleKey[] = ["lowercase", "uppercase", "digits", "symbols"];

export function GeneratorPanel({ onUse }: GeneratorPanelProps) {
  const { language, t } = useI18n();
  const showToast = useVault((state) => state.showToast);
  const handleLocked = useVault((state) => state.handleLocked);
  const setGeneratorMode = usePrefs((state) => state.setGeneratorMode);
  const setGeneratorOptions = usePrefs((state) => state.setGeneratorOptions);
  const setGeneratorWords = usePrefs((state) => state.setGeneratorWords);

  const [mode, setMode] = useState<GeneratorMode>(
    () => usePrefs.getState().generator.mode,
  );
  const [options, setOptions] = useState<PasswordOptions>(() => ({
    ...usePrefs.getState().generator.options,
  }));
  const [wordsText, setWordsText] = useState(() =>
    String(usePrefs.getState().generator.words),
  );
  const [result, setResult] = useState("");
  const [error, setError] = useState<string | null>(null);

  const lengthId = useId();
  const wordsId = useId();
  const requestRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestRef.current += 1;
    };
  }, []);

  const parsedWords = Number(wordsText);
  const wordsValid =
    wordsText.trim() !== "" &&
    Number.isInteger(parsedWords) &&
    parsedWords >= PASSPHRASE_WORDS_MIN &&
    parsedWords <= PASSPHRASE_WORDS_MAX;

  async function runGenerate() {
    if (mode === "passphrase" && !wordsValid) {
      requestRef.current += 1;
      setResult("");
      setError(null);
      return;
    }
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    setError(null);
    try {
      const value =
        mode === "password"
          ? await api.generatePassword({
              length: options.length,
              lowercase: options.lowercase,
              uppercase: options.uppercase,
              digits: options.digits,
              symbols: options.symbols,
            })
          : await api.generatePassphrase(parsedWords);
      if (!mountedRef.current || requestRef.current !== requestId) {
        return;
      }
      setResult(value);
    } catch (err) {
      if (!mountedRef.current || requestRef.current !== requestId) {
        return;
      }
      setResult("");
      const normalized = normalizeError(err);
      if (normalized.code === "LOCKED") {
        handleLocked();
        return;
      }
      setError(normalized.message);
    }
  }

  useEffect(() => {
    // Dipanggil ulang setiap opsi berubah, tanpa debounce.
    void runGenerate();
  }, [mode, options, wordsText]);

  const enabledCount = TOGGLE_KEYS.filter((key) => options[key]).length;

  function updateMode(next: GeneratorMode) {
    setMode(next);
    setGeneratorMode(next);
  }

  function updateOptions(next: PasswordOptions) {
    setOptions(next);
    setGeneratorOptions(next);
  }

  function toggleOption(key: ToggleKey) {
    if (options[key] && enabledCount <= 1) return;
    updateOptions({ ...options, [key]: !options[key] });
  }

  function updateWordsText(value: string) {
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

  async function handleCopy() {
    if (result === "") return;
    try {
      await api.copyGenerated(result);
      if (!mountedRef.current) return;
      showToast(t.generator.copied);
    } catch (err) {
      if (!mountedRef.current) return;
      const normalized = normalizeError(err);
      if (normalized.code === "LOCKED") {
        handleLocked();
        return;
      }
      showToast(normalized.message);
    }
  }

  const tabClass = (active: boolean) =>
    `inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-[3px] border px-3 py-2 text-sm font-medium transition-colors duration-150 ${
      active
        ? "border-kv-amber/60 bg-kv-amber/15 text-kv-amber"
        : "border-transparent text-kv-fog hover:bg-kv-graphite hover:text-kv-aluminium"
    }`;

  return (
    <section
      data-testid="panel-generator"
      className="kv-inset flex flex-col gap-3.5 rounded-[4px] p-3.5"
    >
      <div
        className="flex gap-1 rounded-[4px] border border-kv-steel bg-kv-graphite/70 p-1"
        role="group"
        aria-label={t.generator.ariaLabel}
      >
        <button
          type="button"
          aria-pressed={mode === "password"}
          onClick={() => updateMode("password")}
          className={tabClass(mode === "password")}
        >
          <KeyRound
            aria-hidden="true"
            strokeWidth={1.75}
            className="size-4 shrink-0"
          />
          {t.generator.password}
        </button>
        <button
          type="button"
          aria-pressed={mode === "passphrase"}
          onClick={() => updateMode("passphrase")}
          className={tabClass(mode === "passphrase")}
        >
          <FileText
            aria-hidden="true"
            strokeWidth={1.75}
            className="size-4 shrink-0"
          />
          {t.generator.passphrase}
        </button>
      </div>

      {mode === "password" ? (
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor={lengthId}
                className="text-sm font-medium text-kv-aluminium"
              >
                {t.generator.length}
              </label>
              <span className="rounded-[3px] border border-kv-steel bg-kv-obsidian px-2 py-0.5 font-mono text-xs tabular-nums text-kv-aluminium">
                {options.length}
              </span>
            </div>
            <input
              id={lengthId}
              data-testid="slider-panjang"
              type="range"
              min={PASSWORD_LEN_MIN}
              max={PASSWORD_LEN_MAX}
              value={options.length}
              onChange={(event) =>
                updateOptions({
                  ...options,
                  length: Number(event.target.value),
                })
              }
              className="min-h-11 w-full accent-kv-amber"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            {TOGGLE_KEYS.map((key) => {
              const lockedOn = options[key] && enabledCount <= 1;
              return (
                <label
                  key={key}
                  className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[4px] border border-kv-steel bg-kv-obsidian/70 px-3 text-sm text-kv-aluminium transition-colors hover:border-kv-edge has-[:checked]:border-kv-edge has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-70"
                >
                  <input
                    type="checkbox"
                    checked={options[key]}
                    disabled={lockedOn}
                    onChange={() => toggleOption(key)}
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
            {t.generator.words}
          </label>
          <input
            id={wordsId}
            data-testid="input-jumlah-kata"
            type="number"
            min={PASSPHRASE_WORDS_MIN}
            max={PASSPHRASE_WORDS_MAX}
            step={1}
            value={wordsText}
            onChange={(event) => updateWordsText(event.target.value)}
            className="kv-input font-mono"
          />
        </div>
      )}

      {error && (
        <p
          role="alert"
          className="flex items-start gap-2 text-sm text-kv-alert"
        >
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>{translate(error, language)}</span>
        </p>
      )}

      <div className="flex flex-col gap-1.5">
        <span className="font-mono text-xs uppercase tracking-[0.16em] text-kv-fog">
          {t.generator.result}
        </span>
        <output
          data-testid="hasil-generator"
          className="block min-h-11 w-full break-all rounded-[4px] border border-kv-steel bg-kv-obsidian px-3 py-2.5 font-mono text-sm leading-relaxed text-kv-amber"
        >
          {result}
        </output>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void runGenerate()}
          className="kv-btn kv-btn-secondary min-h-11 px-3"
        >
          <Dices aria-hidden="true" className="size-4" />
          {t.generator.regenerate}
        </button>
        <button
          type="button"
          onClick={() => void handleCopy()}
          disabled={result === ""}
          className="kv-btn kv-btn-quiet min-h-11 px-3"
        >
          <Copy aria-hidden="true" className="size-4" />
          {t.generator.copy}
        </button>
        <button
          type="button"
          onClick={() => onUse(result)}
          disabled={result === ""}
          className="kv-btn kv-btn-primary min-h-11 ml-auto px-4"
        >
          <Check aria-hidden="true" className="size-4" />
          {t.generator.use}
        </button>
      </div>
    </section>
  );
}
