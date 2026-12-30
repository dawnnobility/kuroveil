import { useState } from "react";
import { ClipboardCheck, Settings } from "lucide-react";
import { useI18n } from "../lib/useI18n";
import { useVault } from "../store/useVault";
import { AutoLockRing } from "./AutoLockRing";
import { BrandMark } from "./BrandMark";
import { HealthCheckDialog } from "./HealthCheckDialog";
import { SettingsPanel } from "./SettingsPanel";
import { StatusSeal, type BrandTone } from "./StatusSeal";

export type { BrandTone } from "./StatusSeal";

export interface BrandBarProps {
  status: string;
  tone: BrandTone;
  className?: string;
  onOpenEntry?: (id: string) => void;
}

export function BrandBar({
  status,
  tone,
  className = "",
  onOpenEntry,
}: BrandBarProps) {
  const { t } = useI18n();
  const idleLockMs = useVault((state) => state.idleLockMs);
  const lastActivityAt = useVault((state) => state.lastActivityAt);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [healthOpen, setHealthOpen] = useState(false);

  return (
    <>
      <header
        className={`flex items-center justify-between gap-2 border-b border-kv-line pb-3.5 sm:gap-3 ${className}`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            data-kv-mark-wrap=""
            className="relative inline-flex shrink-0 items-center justify-center"
          >
            <BrandMark anchor sheen className="size-8 shrink-0" />
            {tone === "open" && idleLockMs !== null && (
              <AutoLockRing
                idleLockMs={idleLockMs}
                lastActivityAt={lastActivityAt}
              />
            )}
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="truncate font-display text-xl font-semibold leading-none tracking-[-0.01em] text-kv-aluminium">
              Kuroveil
            </span>
            <span className="mt-1 hidden font-mono text-xs uppercase tracking-[0.18em] text-kv-fog sm:block">
              {t.common.tagline}
            </span>
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <StatusSeal
            status={status}
            tone={tone}
            className="max-[379px]:w-[1.875rem] max-[379px]:justify-center max-[379px]:px-0"
          />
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
