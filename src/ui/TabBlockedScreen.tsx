import { CircleAlert, LoaderCircle, LockKeyhole, RefreshCw } from "lucide-react";
import { useI18n } from "../lib/useI18n";
import { BrandHeader } from "./BrandHeader";
import { SecurityStrip } from "./SecurityStrip";
import { DossierStamp, Fleuron } from "./ornaments";

export interface TabBlockedScreenProps {
  state: "blocked" | "unsupported" | "superseded";
  busy: boolean;
  error: string | null;
  onTakeover(): void;
  onReload?: () => void;
}

export function TabBlockedScreen({
  state,
  busy,
  error,
  onTakeover,
  onReload,
}: TabBlockedScreenProps) {
  const { t } = useI18n();
  const blocked = state === "blocked";
  const superseded = state === "superseded";
  const sealed = state !== "unsupported";
  const title = blocked
    ? t.tabBlocked.title
    : superseded
      ? t.tabBlocked.supersededTitle
      : t.tabBlocked.unsupported;
  const body = blocked
    ? t.tabBlocked.body
    : superseded
      ? t.tabBlocked.supersededBody
      : t.tabBlocked.unsupportedBody;

  return (
    <section
      data-testid="layar-tab-terblokir"
      data-state={state}
      className="flex w-full flex-1 flex-col gap-6 py-4 lg:gap-8 lg:py-6"
    >
      <BrandHeader status={t.common.status.locked} tone="locked" />

      <div className="flex flex-1 flex-col justify-center gap-8 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,460px)] lg:items-center lg:gap-16 xl:gap-24">
        <div className="flex flex-col gap-5">
          <p className="kv-eyebrow">{t.common.tagline}</p>
          <h1 className="max-w-[16ch] font-display text-[clamp(2.1rem,4.8vw,3.4rem)] leading-[1.06] text-kv-aluminium">
            {title}
          </h1>
          <div
            data-testid="segel-tab"
            className="flex items-center gap-3 lg:hidden"
          >
            <LockKeyhole
              aria-hidden="true"
              strokeWidth={1.75}
              className="size-8 shrink-0 text-kv-amber"
            />
            <p className="font-mono text-xs font-medium uppercase tracking-[0.16em] text-kv-amber">
              {sealed ? t.ornaments.sealed : t.ornaments.localKey}
            </p>
          </div>
          <SecurityStrip className="hidden lg:grid lg:max-w-md" />
        </div>

        <div className="kv-panel kv-brackets relative flex w-full flex-col gap-4 p-5 sm:p-6 lg:p-7">
          <div className="flex items-center justify-between gap-3">
            <Fleuron className="h-3 w-11 shrink-0 text-kv-amber" />
            <DossierStamp testId="cap-tab">
              {sealed ? t.ornaments.sealed : t.ornaments.localKey}
            </DossierStamp>
          </div>

          <div className="flex items-start gap-3">
            {sealed ? (
              <LockKeyhole
                aria-hidden="true"
                strokeWidth={1.75}
                className="mt-0.5 size-5 shrink-0 text-kv-amber"
              />
            ) : (
              <CircleAlert
                aria-hidden="true"
                strokeWidth={1.75}
                className="mt-0.5 size-5 shrink-0 text-kv-amber"
              />
            )}
            <p className="text-sm leading-relaxed text-kv-fog">{body}</p>
          </div>

          {!superseded && error && (
            <p
              role="alert"
              data-testid="galat-ambil-alih"
              className="flex items-start gap-2 rounded-[4px] border border-kv-alert/50 bg-kv-obsidian px-3 py-2 text-sm text-kv-alert"
            >
              <CircleAlert
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0"
              />
              <span>{error}</span>
            </p>
          )}

          {blocked && (
            <button
              type="button"
              data-testid="tombol-ambil-alih"
              onClick={onTakeover}
              disabled={busy}
              aria-busy={busy}
              className="kv-btn kv-btn-primary w-full px-4"
            >
              {busy ? (
                <LoaderCircle
                  aria-hidden="true"
                  className="kv-spin size-4"
                />
              ) : (
                <RefreshCw aria-hidden="true" className="size-4" />
              )}
              {t.tabBlocked.takeover}
            </button>
          )}

          {superseded && (
            <button
              type="button"
              data-testid="tombol-muat-ulang"
              onClick={onReload}
              className="kv-btn kv-btn-primary w-full px-4"
            >
              <RefreshCw aria-hidden="true" className="size-4" />
              {t.tabBlocked.reload}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
