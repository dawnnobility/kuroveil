import { useId, type RefObject } from "react";
import type { CardFields as CardValues } from "../../lib/types";
import type { EntryFieldErrors } from "../../lib/validation";
import { useI18n } from "../../lib/useI18n";
import { describedBy, FieldError, invalidAttr } from "./fieldErrors";

export interface CardInputRefs {
  holder: RefObject<HTMLInputElement | null>;
  number: RefObject<HTMLInputElement | null>;
  expiry: RefObject<HTMLInputElement | null>;
  securityCode: RefObject<HTMLInputElement | null>;
}

export interface CardFieldsProps {
  value: CardValues;
  onChange(field: keyof CardValues, value: string): void;
  errors: EntryFieldErrors;
  inputRefs: CardInputRefs;
}

export function CardFields({
  value,
  onChange,
  errors,
  inputRefs,
}: CardFieldsProps) {
  const { t } = useI18n();
  const holderId = useId();
  const numberId = useId();
  const expiryId = useId();
  const securityId = useId();

  return (
    <fieldset className="flex min-w-0 flex-col gap-2.5 rounded-[4px] border border-kv-steel bg-kv-obsidian/60 px-3 py-3">
      <legend className="kv-label px-1.5">{t.entryForm.cardLegend}</legend>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={holderId} className="kv-label">
          {t.entryForm.cardHolder}
        </label>
        <input
          ref={inputRefs.holder}
          id={holderId}
          data-testid="input-card-holder"
          type="text"
          value={value.holder}
          onChange={(event) => onChange("holder", event.target.value)}
          aria-invalid={invalidAttr("cardHolder", errors)}
          aria-describedby={describedBy("cardHolder", errors)}
          autoComplete="off"
          className="kv-input"
        />
        <FieldError field="cardHolder" errors={errors} />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={numberId} className="kv-label">
          {t.entryForm.cardNumber}
        </label>
        <input
          ref={inputRefs.number}
          id={numberId}
          data-testid="input-card-number"
          type="text"
          inputMode="numeric"
          value={value.number}
          onChange={(event) => onChange("number", event.target.value)}
          aria-invalid={invalidAttr("cardNumber", errors)}
          aria-describedby={describedBy("cardNumber", errors)}
          autoComplete="off"
          className="kv-input font-mono"
        />
        <FieldError field="cardNumber" errors={errors} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={expiryId} className="kv-label">
            {t.entryForm.cardExpiry}
          </label>
          <input
            ref={inputRefs.expiry}
            id={expiryId}
            data-testid="input-card-expiry"
            type="text"
            inputMode="numeric"
            value={value.expiry}
            onChange={(event) => onChange("expiry", event.target.value)}
            placeholder={t.entryForm.cardExpiryPlaceholder}
            aria-invalid={invalidAttr("cardExpiry", errors)}
            aria-describedby={describedBy("cardExpiry", errors)}
            autoComplete="off"
            className="kv-input font-mono"
          />
          <FieldError field="cardExpiry" errors={errors} />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={securityId} className="kv-label">
            {t.entryForm.cardSecurityCode}
          </label>
          <input
            ref={inputRefs.securityCode}
            id={securityId}
            data-testid="input-card-security"
            type="text"
            inputMode="numeric"
            value={value.securityCode}
            onChange={(event) => onChange("securityCode", event.target.value)}
            aria-invalid={invalidAttr("cardSecurityCode", errors)}
            aria-describedby={describedBy("cardSecurityCode", errors)}
            autoComplete="off"
            className="kv-input font-mono"
          />
          <FieldError field="cardSecurityCode" errors={errors} />
        </div>
      </div>
    </fieldset>
  );
}
