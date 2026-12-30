import { useState } from "react";
import { BrandBar, type BrandTone } from "./BrandBar";
import { HealthCheckDialog } from "./HealthCheckDialog";
import { SettingsPanel } from "./SettingsPanel";

export interface BrandHeaderProps {
  status: string;
  tone: BrandTone;
  className?: string;
  onOpenEntry?: (id: string) => void;
}

export function BrandHeader({
  status,
  tone,
  className,
  onOpenEntry,
}: BrandHeaderProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [healthOpen, setHealthOpen] = useState(false);

  return (
    <>
      <BrandBar
        status={status}
        tone={tone}
        className={className}
        settingsOpen={settingsOpen}
        healthOpen={healthOpen}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenHealth={() => setHealthOpen(true)}
      />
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
