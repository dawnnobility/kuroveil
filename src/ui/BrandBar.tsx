import { useState } from "react";
import { ClipboardCheck, Settings } from "lucide-react";
import { useI18n } from "../lib/useI18n";
import { BrandMark } from "./BrandMark";
import { HealthCheckDialog } from "./HealthCheckDialog";
import { SettingsPanel } from "./SettingsPanel";

export type BrandTone = "open" | "locked" | "starting";

export interface BrandBarProps {
  status: string;
  tone: BrandTone;
  className?: string;
  onOpenEntry?: (id: string) => void;
}

const DOT: Record<BrandTone, string> = {
  open: "bg-kv-amber ring-2 ring-kv-amber/30",
  locked: "bg-kv-fog",
  starting: "bg-kv-amber/60",
};

export function BrandBar({
  status,
  tone,
  className = "",
  onOpenEntry,
}: BrandBarProps) {
  const { t } = useI18n();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [healthOpen, setHealthOpen] = useState(false);

  return (
    <>
      <header
        className={`flex items-center justify-between gap-3 border-b border-kv-line pb-3.5 ${className}`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <BrandMark className="size-8 shrink-0" />
          <span className="flex min-w-0 flex-col">
            <span className="font-display text-xl font-semibold leading-none tracking-[-0.01em] text-kv-aluminium">
              Kuroveil
            </span>
            <span className="mt-1 hidden font-mono text-[0.625rem] uppercase tracking-[0.22em] text-kv-fog sm:block">
              {t.common.tagline}
            </span>
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-kv-steel bg-kv-graphite/80 px-2 py-1 font-mono text-[0.6875rem] uppercase tracking-[0.12em] text-kv-fog sm:gap-2 sm:px-2.5 sm:text-xs">
            <span
              aria-hidden="true"
              className={`size-1.5 rounded-full ${DOT[tone]}`}
            />
            {status}
          </span>
          {tone === "open" && (
            <button
              type="button"
              data-testid="tombol-buku-periksa"
              aria-label={t.health.buttonAria}
              aria-haspopup="dialog"
              aria-expanded={healthOpen}
              onClick={() => setHealthOpen(true)}
              className="kv-icon-btn"
            >
              <ClipboardCheck aria-hidden="true" className="size-[18px]" />
            </button>
          )}
          <button
            type="button"
            data-testid="tombol-pengaturan"
            aria-label={t.settings.title}
            aria-haspopup="dialog"
            aria-expanded={settingsOpen}
            onClick={() => setSettingsOpen(true)}
            className="kv-icon-btn"
          >
            <Settings aria-hidden="true" className="size-[18px]" />
          </button>
        </div>
      </header>
      {settingsOpen && (
        <SettingsPanel onClose={() => setSettingsOpen(false)} />
      )}
      {healthOpen && (
        <HealthCheckDialog
          onClose={() => setHealthOpen(false)}
          onOpenEntry={
            onOpenEntry
              ? (id) => {
                  setHealthOpen(false);
                  onOpenEntry(id);
                }
              : undefined
          }
        />
      )}
    </>
  );
}
