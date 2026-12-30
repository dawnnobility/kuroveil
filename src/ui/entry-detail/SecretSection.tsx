import type { ReactNode } from "react";
import { Check, Copy, Eye, EyeOff } from "lucide-react";
import type { SecretField } from "../../lib/types";
import { useI18n } from "../../lib/useI18n";
import { DossierStamp } from "../ornaments";

export const SECRET_TEST_IDS: Record<SecretField, string> = {
  password: "password",
  notes: "catatan",
  cardHolder: "card-holder",
  cardNumber: "card-number",
  cardExpiry: "card-expiry",
  cardSecurityCode: "card-security-code",
};

const PASSWORD_MASK = "••••••••••••";

export interface SecretSectionOptions {
  field: SecretField;
  label: string;
  icon: ReactNode;
  multiline?: boolean;
  format?: (value: string) => string;
}

export interface SecretSectionProps extends SecretSectionOptions {
  value: string | undefined;
  blocked: boolean;
  copiedField: boolean;
  onHide(field: SecretField): void;
  onReveal(field: SecretField): void;
  onCopy(field: SecretField): void;
}

export function SecretSection({
  field,
  label,
  icon,
  multiline = false,
  format,
  value,
  blocked,
  copiedField,
  onHide,
  onReveal,
  onCopy,
}: SecretSectionProps) {
  const { t } = useI18n();
  const testId = SECRET_TEST_IDS[field];
  const visible = !blocked && value !== undefined;
  const copyAria =
    field === "password"
      ? t.entryDetail.copyPasswordAria
      : t.entry.copySecretAria(label);

  return (
    <section
      aria-label={label}
      className="kv-inset flex flex-col gap-2.5 rounded-[4px] p-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-medium text-kv-aluminium">
          {icon}
          {label}
        </h3>
        {visible ? (
          <DossierStamp testId={`cap-terlihat-${testId}`}>
            {t.entryDetail.visible}
          </DossierStamp>
        ) : (
          <span className="font-mono text-xs uppercase tracking-[0.14em] text-kv-fog">
            {t.entryDetail.hidden}
          </span>
        )}
      </div>
      {visible ? (
        <output
          data-testid={`nilai-${testId}`}
          className={`kv-fade block break-all rounded-[4px] border border-kv-steel bg-kv-obsidian px-3 py-2.5 font-mono text-sm leading-relaxed ${
            multiline ? "whitespace-pre-wrap text-kv-aluminium" : "text-kv-amber"
          }`}
        >
          {format ? format(value) : value}
        </output>
      ) : (
        <p className="rounded-[4px] border border-kv-line bg-kv-obsidian px-3 py-2.5 font-mono text-sm tracking-[0.18em] text-kv-fog">
          {PASSWORD_MASK}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {visible ? (
          <button
            type="button"
            data-testid={`tombol-sembunyikan-${testId}`}
            onClick={() => onHide(field)}
            className="kv-btn kv-btn-secondary min-h-11 px-3"
          >
            <EyeOff aria-hidden="true" className="size-4" />
            {t.common.hide}
          </button>
        ) : (
          <button
            type="button"
            data-testid={`tombol-tampilkan-${testId}`}
            onClick={() => onReveal(field)}
            className="kv-btn kv-btn-secondary min-h-11 px-3"
          >
            <Eye aria-hidden="true" className="size-4" />
            {t.common.show}
          </button>
        )}
        <button
          type="button"
          data-testid={`tombol-salin-${testId}`}
          data-copied={copiedField ? "true" : "false"}
          aria-label={copyAria}
          onClick={() => onCopy(field)}
          className="kv-btn kv-btn-quiet min-h-11 px-3"
        >
          {copiedField ? (
            <Check
              key="check"
              aria-hidden="true"
              className="kv-pop size-4 text-kv-amber"
            />
          ) : (
            <Copy key="copy" aria-hidden="true" className="size-4" />
          )}
          {t.common.copy}
        </button>
      </div>
    </section>
  );
}
