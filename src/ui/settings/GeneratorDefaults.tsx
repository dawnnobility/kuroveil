import { useEffect, useId, useState } from "react";
import { FileText, KeyRound } from "lucide-react";
import {
  PASSPHRASE_WORDS_MAX,
  PASSPHRASE_WORDS_MIN,
  PASSWORD_LEN_MAX,
  PASSWORD_LEN_MIN,
} from "../../lib/constants";
import { useI18n } from "../../lib/useI18n";
import { usePrefs } from "../../store/usePrefs";

type ToggleKey = "lowercase" | "uppercase" | "digits" | "symbols";

const TOGGLE_KEYS: ToggleKey[] = ["lowercase", "uppercase", "digits", "symbols"];

export function GeneratorDefaults() {
  const { t } = useI18n();
  const generator = usePrefs((state) => state.generator);
  const setGeneratorMode = usePrefs((state) => state.setGeneratorMode);
  const setGeneratorOptions = usePrefs((state) => state.setGeneratorOptions);
  const setGeneratorWords = usePrefs((state) => state.setGeneratorWords);

  const lengthId = useId();
  const wordsId = useId();
  const wordsHintId = useId();
  const [wordsText, setWordsText] = useState(() => String(generator.words));

  useEffect(() => {
    setWordsText(String(generator.words));
  }, [generator.words]);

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

  return (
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
  );
}
