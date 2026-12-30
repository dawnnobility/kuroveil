import { Check, Copy, Eye, EyeOff, ShieldCheck } from "lucide-react";
import { useI18n } from "../../lib/useI18n";

export interface TotpBlockProps {
  totpValue: string | null;
  totpSeconds: number;
  totpCopied: boolean;
  onHide(): void;
  onReveal(): void;
  onCopy(): void;
}

export function TotpBlock({
  totpValue,
  totpSeconds,
  totpCopied,
  onHide,
  onReveal,
  onCopy,
}: TotpBlockProps) {
  const { t } = useI18n();
  const showTotp = totpValue !== null;

  return (
    <section
      aria-label={t.entryDetail.totp}
      className="kv-inset flex flex-col gap-2.5 rounded-[4px] p-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-medium text-kv-aluminium">
          <ShieldCheck
            aria-hidden="true"
            strokeWidth={1.75}
            className="size-4 text-kv-amber"
          />
          {t.entryDetail.totp}
        </h3>
        {showTotp && (
          <span
            data-testid="sisa-totp"
            className="font-mono text-xs uppercase tracking-[0.14em] text-kv-amber"
          >
            {t.entryDetail.totpSeconds(totpSeconds)}
          </span>
        )}
      </div>
      {showTotp ? (
        <output
          data-testid="nilai-totp"
          className="kv-fade block rounded-[4px] border border-kv-steel bg-kv-obsidian px-3 py-2.5 text-center font-mono text-xl tracking-[0.28em] text-kv-amber"
        >
          {totpValue}
        </output>
      ) : (
        <p className="rounded-[4px] border border-kv-line bg-kv-obsidian px-3 py-2.5 text-center font-mono text-sm tracking-[0.28em] text-kv-fog">
          {"•".repeat(6)}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {showTotp ? (
          <>
            <button
              type="button"
              data-testid="tombol-sembunyikan-totp"
              onClick={onHide}
              className="kv-btn kv-btn-secondary min-h-11 px-3"
            >
              <EyeOff aria-hidden="true" className="size-4" />
              {t.common.hide}
            </button>
            <button
              type="button"
              data-testid="tombol-salin-totp"
              data-copied={totpCopied ? "true" : "false"}
              aria-label={t.entryDetail.totpCopyAria}
              onClick={onCopy}
              className="kv-btn kv-btn-quiet min-h-11 px-3"
            >
              {totpCopied ? (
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
          </>
        ) : (
          <button
            type="button"
            data-testid="tombol-tampilkan-totp"
            onClick={onReveal}
            className="kv-btn kv-btn-secondary min-h-11 px-3"
          >
            <Eye aria-hidden="true" className="size-4" />
            {t.entryDetail.totpShow}
          </button>
        )}
      </div>
    </section>
  );
}
