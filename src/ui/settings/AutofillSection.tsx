import { useEffect, useRef, useState } from "react";
import { LoaderCircle, ShieldCheck } from "lucide-react";
import { api, normalizeError } from "../../lib/api";
import type { AutofillStatus } from "../../lib/types";
import { useI18n } from "../../lib/useI18n";
import { useVault } from "../../store/useVault";

export interface AutofillSectionProps {
  onSessionLocked(): void;
}

export function AutofillSection({ onSessionLocked }: AutofillSectionProps) {
  const { t } = useI18n();
  const showToast = useVault((state) => state.showToast);

  const [autofillStatus, setAutofillStatus] = useState<AutofillStatus | null>(
    null,
  );
  const [autofillLoading, setAutofillLoading] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  async function loadAutofillStatus() {
    setAutofillLoading(true);
    try {
      const status = await api.autofillStatus();
      if (!mountedRef.current) return;
      setAutofillStatus(status);
    } catch (err) {
      if (!mountedRef.current) return;
      const normalized = normalizeError(err);
      if (normalized.code === "LOCKED") {
        onSessionLocked();
        return;
      }
      setAutofillStatus({ available: false, enabled: false });
    } finally {
      if (mountedRef.current) setAutofillLoading(false);
    }
  }

  useEffect(() => {
    void loadAutofillStatus();
    function handleVisibility() {
      if (document.visibilityState === "visible") {
        void loadAutofillStatus();
      }
    }
    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
  }, []);

  async function handleOpenAutofillSettings() {
    try {
      await api.openAutofillSettings();
    } catch (err) {
      if (!mountedRef.current) return;
      const normalized = normalizeError(err);
      if (normalized.code === "LOCKED") {
        onSessionLocked();
        return;
      }
      showToast(
        normalized.code === "AUTOFILL_SETTINGS_FAILED"
          ? t.errors.AUTOFILL_SETTINGS_FAILED
          : normalized.message,
      );
    }
  }

  const autofillText =
    autofillStatus === null
      ? null
      : !autofillStatus.available
        ? t.settings.autofillUnavailable
        : autofillStatus.enabled
          ? t.settings.autofillActive
          : t.settings.autofillInactive;

  return (
    <fieldset
      data-testid="bagian-autofill"
      className="min-w-0 border-t border-kv-line pt-3"
    >
      <legend className="kv-label px-1.5">
        {t.settings.autofillLegend}
      </legend>
      <div className="mt-1 flex flex-col gap-3">
        <p className="text-sm leading-relaxed text-kv-fog">
          {t.settings.autofillIntro}
        </p>
        {autofillLoading && autofillStatus === null ? (
          <p
            role="status"
            className="flex items-center gap-2 text-sm text-kv-fog"
          >
            <LoaderCircle aria-hidden="true" className="kv-spin size-4" />
            {t.settings.autofillLoading}
          </p>
        ) : autofillText !== null ? (
          <p
            data-testid="status-autofill"
            className="flex items-center gap-2.5 rounded-[4px] border border-kv-line bg-kv-obsidian/60 px-3 py-2.5 text-sm text-kv-aluminium"
          >
            <ShieldCheck
              aria-hidden="true"
              className="size-4 shrink-0 text-kv-amber"
            />
            {autofillText}
          </p>
        ) : null}
        {autofillStatus?.available && (
          <div>
            <button
              type="button"
              data-testid="tombol-pengaturan-autofill"
              onClick={() => void handleOpenAutofillSettings()}
              className="kv-btn kv-btn-secondary min-h-11 px-4"
            >
              <ShieldCheck aria-hidden="true" className="size-4" />
              {t.settings.autofillOpenSettings}
            </button>
          </div>
        )}
      </div>
    </fieldset>
  );
}
