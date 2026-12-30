import { useEffect, useRef, useState } from "react";
import { CircleAlert, LoaderCircle, RotateCcw } from "lucide-react";
import { api, normalizeError } from "../../lib/api";
import {
  BACKGROUND_GRACE_CHOICES_MS,
  IDLE_LOCK_CHOICES_MS,
} from "../../lib/constants";
import { translate } from "../../lib/i18n";
import type { VaultSettings } from "../../lib/types";
import { useI18n } from "../../lib/useI18n";
import { useVault } from "../../store/useVault";

export interface AutoLockSectionProps {
  onSessionLocked(): void;
}

export function AutoLockSection({ onSessionLocked }: AutoLockSectionProps) {
  const { language, t } = useI18n();
  const showToast = useVault((state) => state.showToast);

  const [lockSettings, setLockSettings] = useState<VaultSettings | null>(null);
  const [lockLoading, setLockLoading] = useState(false);
  const [lockSaving, setLockSaving] = useState(false);
  const [lockError, setLockError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  async function loadLockSettings() {
    setLockLoading(true);
    setLockError(null);
    try {
      const result = await api.lockSettings();
      if (!mountedRef.current) return;
      setLockSettings(result);
      setLockLoading(false);
    } catch (err) {
      if (!mountedRef.current) return;
      setLockLoading(false);
      const normalized = normalizeError(err);
      if (normalized.code === "LOCKED") {
        onSessionLocked();
        return;
      }
      setLockError(normalized.message);
    }
  }

  useEffect(() => {
    void loadLockSettings();
  }, []);

  async function saveLockSettings(next: VaultSettings) {
    if (lockSaving) return;
    setLockSaving(true);
    setLockError(null);
    try {
      const saved = await useVault.getState().saveSettings(next);
      if (!mountedRef.current) return;
      setLockSettings(saved);
      useVault.getState().setIdleLockMs(saved.idleLockMs);
      setLockSaving(false);
      showToast(t.toasts.autoLockSaved);
    } catch (err) {
      if (!mountedRef.current) return;
      setLockSaving(false);
      const normalized = normalizeError(err);
      if (normalized.code === "LOCKED") {
        onSessionLocked();
        return;
      }
      setLockError(normalized.message);
    }
  }

  function lockLabel(ms: number) {
    return ms >= 60_000 && ms % 60_000 === 0
      ? t.settings.minutes(ms / 60_000)
      : t.settings.seconds(ms / 1000);
  }

  return (
    <fieldset
      data-testid="bagian-kunci-otomatis"
      className="min-w-0 border-t border-kv-line pt-3"
    >
      <legend className="kv-label px-1.5">
        {t.settings.autoLockLegend}
      </legend>
      <div className="mt-1 flex flex-col gap-3">
        <p className="text-sm leading-relaxed text-kv-fog">
          {t.settings.autoLockIntro}
        </p>
        {lockLoading && (
          <p
            role="status"
            className="flex items-center gap-2.5 rounded-[4px] border border-kv-line bg-kv-graphite/60 px-3 py-2.5 text-sm text-kv-fog"
          >
            <LoaderCircle
              aria-hidden="true"
              className="kv-spin size-4 shrink-0 text-kv-amber"
            />
            {t.settings.autoLockLoading}
          </p>
        )}
        {lockError !== null && (
          <div className="flex flex-col items-start gap-2.5 rounded-[4px] border border-kv-alert/50 bg-kv-obsidian px-3 py-2.5">
            <p
              role="alert"
              className="flex items-start gap-2 text-sm text-kv-alert"
            >
              <CircleAlert
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0"
              />
              <span>{translate(lockError, language)}</span>
            </p>
            <button
              type="button"
              onClick={() => void loadLockSettings()}
              className="kv-btn kv-btn-secondary min-h-11 px-3"
            >
              <RotateCcw aria-hidden="true" className="size-4" />
              {t.common.retry}
            </button>
          </div>
        )}
        {lockSettings !== null && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <span id="label-kunci-diam" className="kv-label">
                {t.settings.idleLabel}
              </span>
              <div
                role="radiogroup"
                aria-labelledby="label-kunci-diam"
                className="grid grid-cols-2 gap-2"
              >
                {IDLE_LOCK_CHOICES_MS.map((ms) => {
                  const selected = lockSettings.idleLockMs === ms;
                  return (
                    <label
                      key={ms}
                      data-selected={selected}
                      className="kv-option min-w-0 px-2.5 py-2 text-sm"
                    >
                      <input
                        type="radio"
                        name="kunci-diam"
                        value={ms}
                        checked={selected}
                        disabled={lockSaving}
                        onChange={() =>
                          void saveLockSettings({
                            ...lockSettings,
                            idleLockMs: ms,
                          })
                        }
                        data-testid={`pilih-kunci-diam-${ms}`}
                        className="sr-only"
                      />
                      <span className="min-w-0 flex-1 font-medium">
                        {lockLabel(ms)}
                      </span>
                      <span className="kv-radio-dot" aria-hidden="true" />
                    </label>
                  );
                })}
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <span id="label-kunci-latar" className="kv-label">
                {t.settings.graceLabel}
              </span>
              <div
                role="radiogroup"
                aria-labelledby="label-kunci-latar"
                className="grid grid-cols-2 gap-2"
              >
                {BACKGROUND_GRACE_CHOICES_MS.map((ms) => {
                  const selected = lockSettings.backgroundGraceMs === ms;
                  return (
                    <label
                      key={ms}
                      data-selected={selected}
                      className="kv-option min-w-0 px-2.5 py-2 text-sm"
                    >
                      <input
                        type="radio"
                        name="kunci-latar"
                        value={ms}
                        checked={selected}
                        disabled={lockSaving}
                        onChange={() =>
                          void saveLockSettings({
                            ...lockSettings,
                            backgroundGraceMs: ms,
                          })
                        }
                        data-testid={`pilih-kunci-latar-${ms}`}
                        className="sr-only"
                      />
                      <span className="min-w-0 flex-1 font-medium">
                        {lockLabel(ms)}
                      </span>
                      <span className="kv-radio-dot" aria-hidden="true" />
                    </label>
                  );
                })}
              </div>
            </div>
          </div>
        )}
        {lockSaving && (
          <p role="status" className="text-xs font-mono text-kv-fog">
            {t.settings.autoLockSaving}
          </p>
        )}
      </div>
    </fieldset>
  );
}
