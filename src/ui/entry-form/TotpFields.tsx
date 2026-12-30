import { useId, type RefObject } from "react";
import { CircleAlert, ShieldCheck } from "lucide-react";
import {
  TOTP_ALGORITHMS,
  TOTP_DIGITS,
} from "../../lib/constants";
import { translate } from "../../lib/i18n";
import type {
  TotpAlgorithm,
  TotpDigits,
} from "../../lib/types";
import { useI18n } from "../../lib/useI18n";

export type TotpChoice = "keep" | "remove" | "set";

const TOTP_CHOICES: TotpChoice[] = ["keep", "set", "remove"];
const TOTP_ERROR_ID = "galat-totp";

export interface TotpFieldsProps {
  hasExistingTotp: boolean;
  choice: TotpChoice;
  onChoiceChange(choice: TotpChoice): void;
  secret: string;
  onSecretChange(value: string): void;
  onSecretBlur(): void;
  algorithm: TotpAlgorithm;
  onAlgorithmChange(value: TotpAlgorithm): void;
  digits: TotpDigits;
  onDigitsChange(value: TotpDigits): void;
  error: string | null;
  secretRef: RefObject<HTMLInputElement | null>;
}

export function TotpFields({
  hasExistingTotp,
  choice,
  onChoiceChange,
  secret,
  onSecretChange,
  onSecretBlur,
  algorithm,
  onAlgorithmChange,
  digits,
  onDigitsChange,
  error,
  secretRef,
}: TotpFieldsProps) {
  const { language, t } = useI18n();
  const secretId = useId();
  const algorithmId = useId();
  const digitsId = useId();

  return (
    <fieldset className="flex min-w-0 flex-col gap-2.5 rounded-[4px] border border-kv-steel bg-kv-obsidian/60 px-3 py-3">
      <legend className="kv-label px-1.5">
        {t.entryForm.totpLegend}
      </legend>
      {hasExistingTotp ? (
        <>
          <p className="text-sm leading-relaxed text-kv-fog">
            {t.entryForm.totpExisting}
          </p>
          <div className="grid gap-2 sm:grid-cols-3">
            {TOTP_CHOICES.map((option) => {
              const selected = choice === option;
              const label =
                option === "keep"
                  ? t.entryForm.totpKeep
                  : option === "set"
                    ? t.entryForm.totpReplace
                    : t.entryForm.totpRemove;
              return (
                <label
                  key={option}
                  data-selected={selected}
                  className="kv-option min-w-0 gap-2 px-2.5 py-2"
                >
                  <input
                    type="radio"
                    name="totp-pilihan"
                    value={option}
                    checked={selected}
                    onChange={() => onChoiceChange(option)}
                    data-testid={`pilih-totp-${option}`}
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
          {choice === "remove" && (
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
            checked={choice === "set"}
            onChange={(event) =>
              onChoiceChange(event.target.checked ? "set" : "keep")
            }
            className="size-4 shrink-0 accent-kv-amber"
          />
          <ShieldCheck
            aria-hidden="true"
            strokeWidth={1.75}
            className={`size-4 shrink-0 ${
              choice === "set" ? "text-kv-amber" : "text-kv-fog"
            }`}
          />
          <span className="min-w-0 flex-1">
            {t.entryForm.totpEnable}
          </span>
        </label>
      )}
      {choice === "set" && (
        <div className="flex flex-col gap-3">
          <p className="text-xs text-kv-fog">
            {t.entryForm.totpIntro}
          </p>
          <p className="text-xs text-kv-fog">
            {t.entryForm.otpauthHint}
          </p>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={secretId} className="kv-label">
              {t.entryForm.totpSecret}
            </label>
            <input
              ref={secretRef}
              id={secretId}
              data-testid="input-totp-rahasia"
              type="text"
              value={secret}
              onChange={(event) => onSecretChange(event.target.value)}
              onBlur={onSecretBlur}
              placeholder={t.entryForm.totpSecretPlaceholder}
              aria-invalid={error ? "true" : undefined}
              aria-describedby={error ? TOTP_ERROR_ID : undefined}
              autoComplete="off"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              className="kv-input font-mono"
            />
            {error && (
              <p
                role="alert"
                id={TOTP_ERROR_ID}
                className="flex items-start gap-2 text-sm text-kv-alert"
              >
                <CircleAlert
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0"
                />
                <span>{translate(error, language)}</span>
              </p>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor={algorithmId} className="kv-label">
                {t.entryForm.totpAlgorithm}
              </label>
              <select
                id={algorithmId}
                data-testid="input-totp-algoritma"
                value={algorithm}
                onChange={(event) =>
                  onAlgorithmChange(event.target.value as TotpAlgorithm)
                }
                className="kv-input font-mono"
              >
                {TOTP_ALGORITHMS.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={digitsId} className="kv-label">
                {t.entryForm.totpDigits}
              </label>
              <select
                id={digitsId}
                data-testid="input-totp-digit"
                value={digits}
                onChange={(event) =>
                  onDigitsChange(Number(event.target.value) === 8 ? 8 : 6)
                }
                className="kv-input font-mono"
              >
                {TOTP_DIGITS.map((option) => (
                  <option key={option} value={option}>
                    {option}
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
  );
}
