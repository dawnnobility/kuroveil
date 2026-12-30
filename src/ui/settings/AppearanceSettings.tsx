import { CloudFog, Droplet, Languages, Moon, Sun } from "lucide-react";
import { LANGUAGES } from "../../lib/i18n";
import { useI18n } from "../../lib/useI18n";
import {
  usePrefs,
  type AccentPref,
  type MotionPref,
  type ThemePref,
} from "../../store/usePrefs";

const THEME_OPTIONS: Array<{
  id: ThemePref;
  preview: string;
  icon: typeof Moon;
}> = [
  { id: "malam", preview: "kv-preview-malam", icon: Moon },
  { id: "tinta", preview: "kv-preview-tinta", icon: Droplet },
  { id: "fajar", preview: "kv-preview-fajar", icon: Sun },
  { id: "kabut", preview: "kv-preview-kabut", icon: CloudFog },
];

const ACCENT_OPTIONS: Array<{
  id: AccentPref;
  swatch: string;
}> = [
  { id: "emas", swatch: "bg-kv-swatch-emas" },
  { id: "zamrud", swatch: "bg-kv-swatch-zamrud" },
  { id: "nilam", swatch: "bg-kv-swatch-nilam" },
  { id: "delima", swatch: "bg-kv-swatch-delima" },
  { id: "kecubung", swatch: "bg-kv-swatch-kecubung" },
  { id: "pirus", swatch: "bg-kv-swatch-pirus" },
  { id: "koral", swatch: "bg-kv-swatch-koral" },
  { id: "perak", swatch: "bg-kv-swatch-perak" },
];

const MOTION_IDS: MotionPref[] = ["system", "full", "reduced"];

const optionClass = "kv-option flex-col items-stretch gap-2 p-2.5";

export function AppearanceSettings() {
  const { t } = useI18n();
  const theme = usePrefs((state) => state.theme);
  const accent = usePrefs((state) => state.accent);
  const motionPref = usePrefs((state) => state.motion);
  const language = usePrefs((state) => state.language);
  const setTheme = usePrefs((state) => state.setTheme);
  const setAccent = usePrefs((state) => state.setAccent);
  const setMotion = usePrefs((state) => state.setMotion);
  const setLanguage = usePrefs((state) => state.setLanguage);

  return (
    <>
      <fieldset className="min-w-0 border-t border-kv-line pt-3">
        <legend className="kv-label px-1.5">{t.settings.themeLegend}</legend>
        <div className="mt-1 grid grid-cols-2 gap-2.5">
          {THEME_OPTIONS.map(({ id, preview, icon: Icon }) => {
            const selected = theme === id;
            const { label, hint } = t.settings.themes[id];
            return (
              <label
                key={id}
                data-selected={selected}
                className={optionClass}
              >
                <input
                  type="radio"
                  name="tema"
                  value={id}
                  checked={selected}
                  onChange={() => setTheme(id)}
                  data-testid={`pilih-tema-${id}`}
                  className="sr-only"
                />
                <span
                  aria-hidden="true"
                  className={`${preview} block h-12 w-full rounded-[3px] border border-kv-line`}
                />
                <span className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5 text-sm font-semibold text-kv-aluminium">
                    <Icon
                      aria-hidden="true"
                      strokeWidth={1.75}
                      className="size-3.5 shrink-0 text-kv-amber"
                    />
                    {label}
                  </span>
                  <span className="kv-radio-dot" aria-hidden="true" />
                </span>
                <span className="text-xs font-normal text-kv-fog">
                  {hint}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <fieldset className="min-w-0 border-t border-kv-line pt-3">
        <legend className="kv-label px-1.5">{t.settings.accentLegend}</legend>
        <div className="mt-1 grid grid-cols-2 gap-2">
          {ACCENT_OPTIONS.map(({ id, swatch }) => {
            const selected = accent === id;
            const label = t.settings.accents[id];
            return (
              <label
                key={id}
                data-selected={selected}
                className="kv-option min-w-0 gap-2 px-2.5 py-2"
              >
                <input
                  type="radio"
                  name="aksen"
                  value={id}
                  checked={selected}
                  onChange={() => setAccent(id)}
                  data-testid={`pilih-aksen-${id}`}
                  className="sr-only"
                />
                <span
                  aria-hidden="true"
                  className={`size-4 shrink-0 rounded-full border border-kv-edge ${swatch}`}
                />
                <span className="min-w-0 flex-1 text-sm font-medium">
                  {label}
                </span>
                <span className="kv-radio-dot" aria-hidden="true" />
              </label>
            );
          })}
        </div>
      </fieldset>

      <fieldset className="min-w-0 border-t border-kv-line pt-3">
        <legend className="kv-label px-1.5">{t.settings.motionLegend}</legend>
        <div className="mt-1 grid gap-2 sm:grid-cols-3">
          {MOTION_IDS.map((id) => {
            const selected = motionPref === id;
            const { label, hint } = t.settings.motions[id];
            return (
              <label
                key={id}
                data-selected={selected}
                className={optionClass}
              >
                <input
                  type="radio"
                  name="gerakan"
                  value={id}
                  checked={selected}
                  onChange={() => setMotion(id)}
                  data-testid={`pilih-gerakan-${id}`}
                  className="sr-only"
                />
                <span className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-kv-aluminium">
                    {label}
                  </span>
                  <span className="kv-radio-dot" aria-hidden="true" />
                </span>
                <span className="text-xs font-normal text-kv-fog">
                  {hint}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <fieldset className="min-w-0 border-t border-kv-line pt-3">
        <legend className="kv-label px-1.5">{t.settings.languageLegend}</legend>
        <div className="mt-1 grid grid-cols-2 gap-2">
          {LANGUAGES.map((id) => {
            const selected = language === id;
            return (
              <label
                key={id}
                data-selected={selected}
                className="kv-option min-w-0 gap-2 px-2.5 py-2"
              >
                <input
                  type="radio"
                  name="bahasa"
                  value={id}
                  checked={selected}
                  onChange={() => setLanguage(id)}
                  data-testid={`pilih-bahasa-${id}`}
                  className="sr-only"
                />
                <Languages
                  aria-hidden="true"
                  strokeWidth={1.75}
                  className="size-4 shrink-0 text-kv-amber"
                />
                <span className="min-w-0 flex-1 text-sm font-medium">
                  {t.settings.languages[id]}
                </span>
                <span className="kv-radio-dot" aria-hidden="true" />
              </label>
            );
          })}
        </div>
      </fieldset>
    </>
  );
}
