import { EyeOff, History } from "lucide-react";
import type { Language } from "../../lib/i18n";
import type { PasswordHistoryItem } from "../../lib/types";
import { useI18n } from "../../lib/useI18n";

export interface PasswordHistoryProps {
  history: PasswordHistoryItem[] | null;
  historyLoading: boolean;
  onLoad(): void;
  onHide(): void;
}

export function formatHistoryDate(ms: number, language: Language): string {
  const locale = language === "en" ? "en-US" : "id-ID";
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(ms));
}

export function PasswordHistory({
  history,
  historyLoading,
  onLoad,
  onHide,
}: PasswordHistoryProps) {
  const { language, t } = useI18n();

  return (
    <section
      aria-label={t.entry.passwordHistory}
      data-testid="bagian-riwayat"
      className="kv-inset flex flex-col gap-2.5 rounded-[4px] p-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-medium text-kv-aluminium">
          <History
            aria-hidden="true"
            strokeWidth={1.75}
            className="size-4 text-kv-amber"
          />
          {t.entry.passwordHistory}
        </h3>
      </div>
      {history === null ? (
        <button
          type="button"
          data-testid="tombol-tampilkan-riwayat"
          disabled={historyLoading}
          onClick={onLoad}
          className="kv-btn kv-btn-secondary min-h-11 self-start px-3"
        >
          <History aria-hidden="true" className="size-4" />
          {historyLoading ? t.entry.historyLoading : t.entry.showHistory}
        </button>
      ) : (
        <>
          {history.length === 0 ? (
            <p className="rounded-[4px] border border-kv-line bg-kv-obsidian px-3 py-2.5 text-sm text-kv-fog">
              {t.entry.historyEmpty}
            </p>
          ) : (
            <ol
              data-testid="daftar-riwayat"
              className="flex flex-col gap-2"
            >
              {history.map((item, index) => (
                <li
                  key={`${item.replacedAt}-${index}`}
                  data-testid="item-riwayat"
                  className="flex flex-col gap-1 rounded-[4px] border border-kv-line bg-kv-obsidian px-3 py-2"
                >
                  <span className="break-all font-mono text-sm text-kv-aluminium">
                    {item.password}
                  </span>
                  <time
                    dateTime={new Date(item.replacedAt).toISOString()}
                    className="font-mono text-xs text-kv-fog"
                  >
                    {formatHistoryDate(item.replacedAt, language)}
                  </time>
                </li>
              ))}
            </ol>
          )}
          <button
            type="button"
            data-testid="tombol-sembunyikan-riwayat"
            onClick={onHide}
            className="kv-btn kv-btn-quiet min-h-11 self-start px-3"
          >
            <EyeOff aria-hidden="true" className="size-4" />
            {t.entry.hideHistory}
          </button>
        </>
      )}
    </section>
  );
}
