import { Download, FileText, KeyRound, ShieldCheck, Upload } from "lucide-react";
import { useI18n } from "../../lib/useI18n";

export interface VaultActionsSettingsProps {
  onOpenChangePassword(): void;
  onOpenExport(): void;
  onOpenRestore(): void;
  onVerifyBackup(): void;
  onImport(): void;
}

export function VaultActionsSettings({
  onOpenChangePassword,
  onOpenExport,
  onOpenRestore,
  onVerifyBackup,
  onImport,
}: VaultActionsSettingsProps) {
  const { t } = useI18n();

  return (
    <>
      <fieldset className="min-w-0 border-t border-kv-line pt-3">
        <legend className="kv-label px-1.5">
          {t.settings.passwordLegend}
        </legend>
        <div className="mt-1">
          <button
            type="button"
            data-testid="tombol-ganti-sandi-induk"
            onClick={onOpenChangePassword}
            className="kv-btn kv-btn-secondary min-h-11 w-full px-4 sm:w-auto"
          >
            <KeyRound aria-hidden="true" className="size-4" />
            {t.settings.changePassword}
          </button>
        </div>
      </fieldset>

      <fieldset className="min-w-0 border-t border-kv-line pt-3">
        <legend className="kv-label px-1.5">
          {t.settings.backupLegend}
        </legend>
        <div className="mt-1 flex flex-col gap-3">
          <p className="text-sm leading-relaxed text-kv-fog">
            {t.settings.backupIntro}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="tombol-ekspor-cadangan-pengaturan"
              onClick={onOpenExport}
              className="kv-btn kv-btn-secondary min-h-11 px-4"
            >
              <Download aria-hidden="true" className="size-4" />
              {t.backup.exportButton}
            </button>
            <button
              type="button"
              data-testid="tombol-uji-cadangan"
              onClick={onVerifyBackup}
              className="kv-btn kv-btn-quiet min-h-11 px-4"
            >
              <ShieldCheck aria-hidden="true" className="size-4" />
              {t.settings.verifyBackup}
            </button>
            <button
              type="button"
              data-testid="tombol-pulihkan-cadangan-pengaturan"
              onClick={onOpenRestore}
              className="kv-btn kv-btn-quiet min-h-11 px-4"
            >
              <Upload aria-hidden="true" className="size-4" />
              {t.backup.restoreButton}
            </button>
          </div>
        </div>
      </fieldset>

      <fieldset
        data-testid="bagian-impor"
        className="min-w-0 border-t border-kv-line pt-3"
      >
        <legend className="kv-label px-1.5">
          {t.settings.importLegend}
        </legend>
        <div className="mt-1 flex flex-col gap-3">
          <p className="text-sm leading-relaxed text-kv-fog">
            {t.settings.importIntro}
          </p>
          <div>
            <button
              type="button"
              data-testid="tombol-impor"
              onClick={onImport}
              className="kv-btn kv-btn-secondary min-h-11 px-4"
            >
              <FileText aria-hidden="true" className="size-4" />
              {t.settings.importButton}
            </button>
          </div>
        </div>
      </fieldset>
    </>
  );
}
