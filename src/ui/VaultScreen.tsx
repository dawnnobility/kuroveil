import { useEffect, useId, useRef, useState } from "react";
import {
  CircleAlert,
  Fingerprint,
  KeyRound,
  Layers,
  LoaderCircle,
  Lock,
  Plus,
  ScanSearch,
  Search,
  Star,
} from "lucide-react";
import { api } from "../lib/api";
import {
  oldestEntryTimestamp,
  shouldShowBackupReminder,
} from "../lib/backupReminder";
import { SEARCH_DEBOUNCE_MS } from "../lib/constants";
import { translate } from "../lib/i18n";
import { attemptSecretAction } from "../lib/secretAction";
import { tagKey, tagMatches, uniqueTags } from "../lib/tags";
import type { EntryFilter, EntryMeta, EntrySort } from "../lib/types";
import { useI18n } from "../lib/useI18n";
import { trimWhitespace } from "../lib/validation";
import { ENTRY_SORTS, usePrefs } from "../store/usePrefs";
import { useVault } from "../store/useVault";
import { BrandHeader } from "./BrandHeader";
import { VaultDial } from "./VaultDial";
import { ConfirmDialog } from "./ConfirmDialog";
import { EntryCard } from "./EntryCard";
import { EntryDetail } from "./EntryDetail";
import { EntryForm } from "./EntryForm";
import { ExportBackupDialog } from "./ExportBackupDialog";
import { SecurityStrip } from "./SecurityStrip";
import { VerifySheet } from "./VerifySheet";
import { Fleuron } from "./ornaments";

type FormState =
  | { mode: "create" }
  | { mode: "edit"; entry: EntryMeta }
  | null;

export function VaultScreen() {
  const { language, t } = useI18n();
  const entries = useVault((state) => state.entries);
  const allEntries = useVault((state) => state.allEntries);
  const entriesLoading = useVault((state) => state.entriesLoading);
  const query = useVault((state) => state.query);
  const setQuery = useVault((state) => state.setQuery);
  const reloadEntries = useVault((state) => state.reloadEntries);
  const capabilities = useVault((state) => state.capabilities);
  const biometricUnlock = useVault((state) => state.biometricUnlock);
  const biometricAvailable = useVault((state) => state.biometricAvailable);
  const setBiometricUnlock = useVault((state) => state.setBiometricUnlock);
  const lock = useVault((state) => state.lock);
  const showToast = useVault((state) => state.showToast);
  const handleLocked = useVault((state) => state.handleLocked);
  const error = useVault((state) => state.error);
  const entryFilter = usePrefs((state) => state.entryFilter);
  const entrySort = usePrefs((state) => state.entrySort);
  const lastBackupAt = usePrefs((state) => state.lastBackupAt);
  const backupSnoozeUntil = usePrefs((state) => state.backupSnoozeUntil);
  const setEntryFilter = usePrefs((state) => state.setEntryFilter);
  const setEntrySort = usePrefs((state) => state.setEntrySort);
  const snoozeBackupReminder = usePrefs(
    (state) => state.snoozeBackupReminder,
  );

  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [inputValue, setInputValue] = useState(query);
  const [biometricSaving, setBiometricSaving] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedFallback, setSelectedFallback] = useState<EntryMeta | null>(
    null,
  );
  const [form, setForm] = useState<FormState>(null);
  const [deleteTarget, setDeleteTarget] = useState<EntryMeta | null>(null);
  const [verifyEdit, setVerifyEdit] = useState<EntryMeta | null>(null);
  const [verifyDelete, setVerifyDelete] = useState<EntryMeta | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [pendingOpenId, setPendingOpenId] = useState<string | null>(null);

  const debounceTimer = useRef<number | null>(null);
  const deletingRef = useRef(false);
  const biometricSavingRef = useRef(false);
  const mountedRef = useRef(true);
  const searchId = useId();
  const sortId = useId();
  const biometricInfoId = useId();

  const selectedFromEntries =
    selectedId === null
      ? null
      : entries.find((entry) => entry.id === selectedId) ?? null;
  const selected =
    selectedFallback !== null && selectedFallback.id === selectedId
      ? selectedFallback
      : selectedFromEntries;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    void reloadEntries();
  }, [reloadEntries]);

  useEffect(() => {
    if (selectedId !== null && selected === null) {
      setSelectedId(null);
    }
  }, [selectedId, selected]);

  useEffect(() => {
    if (pendingOpenId === null) return;
    const match = entries.find((entry) => entry.id === pendingOpenId);
    if (match) {
      setPendingOpenId(null);
      handleOpenEntry(match.id);
      return;
    }
    if (!entriesLoading && query === "") {
      setPendingOpenId(null);
    }
  }, [entries, entriesLoading, pendingOpenId, query]);

  useEffect(() => {
    if (selectedFallback === null) return;
    const match = entries.find((entry) => entry.id === selectedFallback.id);
    if (
      match &&
      match.title === selectedFallback.title &&
      match.username === selectedFallback.username &&
      match.url === selectedFallback.url &&
      match.favorite === selectedFallback.favorite &&
      match.hasNotes === selectedFallback.hasNotes
    ) {
      setSelectedFallback(null);
    }
  }, [entries, selectedFallback]);

  useEffect(() => {
    if (debounceTimer.current === null) {
      setInputValue(query);
    }
  }, [query]);

  useEffect(() => {
    return () => {
      if (debounceTimer.current !== null) {
        window.clearTimeout(debounceTimer.current);
      }
    };
  }, []);

  async function handleBiometricToggle() {
    if (biometricSavingRef.current) return;
    if (!biometricAvailable && !biometricUnlock) return;
    biometricSavingRef.current = true;
    setBiometricSaving(true);
    try {
      await setBiometricUnlock(!biometricUnlock);
    } finally {
      biometricSavingRef.current = false;
      if (mountedRef.current) {
        setBiometricSaving(false);
      }
    }
  }

  function handleSearchChange(value: string) {
    setInputValue(value);
    if (debounceTimer.current !== null) {
      window.clearTimeout(debounceTimer.current);
    }
    debounceTimer.current = window.setTimeout(() => {
      debounceTimer.current = null;
      void setQuery(value);
    }, SEARCH_DEBOUNCE_MS);
  }

  function handleOpenEntry(id: string) {
    setSelectedFallback(null);
    setSelectedId(id);
  }

  function handleCloseDetail() {
    setSelectedFallback(null);
    setSelectedId(null);
  }

  function handleFilterChange(filter: EntryFilter) {
    setEntryFilter(filter);
    void reloadEntries({ silent: true });
  }

  function handleSortChange(sort: EntrySort) {
    setEntrySort(sort);
    void reloadEntries({ silent: true });
  }

  function handleOpenFromHealth(id: string) {
    setPendingOpenId(id);
    setInputValue("");
    if (usePrefs.getState().entryFilter !== "all") {
      usePrefs.getState().setEntryFilter("all");
    }
    void setQuery("");
  }

  function handleEditVerified() {
    const entry = verifyEdit;
    setVerifyEdit(null);
    if (entry) {
      setForm({ mode: "edit", entry });
    }
  }

  function handleSaved(meta: EntryMeta) {
    const wasEdit = form?.mode === "edit";
    setForm(null);
    setSelectedFallback(meta);
    setSelectedId(meta.id);
    showToast(wasEdit ? t.vault.toastUpdated : t.vault.toastSaved);
    void reloadEntries({ silent: true });
  }

  function handleFavoriteChange(meta: EntryMeta) {
    setSelectedFallback(meta);
    void reloadEntries({ silent: true });
  }

  async function executeDelete(entry: EntryMeta) {
    if (deletingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    const result = await attemptSecretAction(() => api.deleteEntry(entry.id));
    deletingRef.current = false;
    if (!mountedRef.current) return;
    setDeleting(false);
    if (result.ok) {
      showToast(t.vault.toastDeleted);
      setSelectedFallback(null);
      setSelectedId(null);
      setDeleteTarget(null);
      setVerifyDelete(null);
      void reloadEntries({ silent: true });
      return;
    }
    if (result.verificationRequired) {
      setVerifyDelete(entry);
      return;
    }
    if (result.error.code === "LOCKED") {
      handleLocked();
      return;
    }
    showToast(result.error.message);
  }

  function handleDeleteVerified() {
    const entry = verifyDelete;
    setVerifyDelete(null);
    if (entry) {
      void executeDelete(entry);
    }
  }

  function handleDeleteCancel() {
    if (deleting) return;
    setDeleteTarget(null);
    setVerifyDelete(null);
  }

  const kosong = !entriesLoading && entries.length === 0;
  const hasQuery = trimWhitespace(query) !== "";
  const allTags = uniqueTags(allEntries);
  const showBackupBanner = shouldShowBackupReminder({
    entryCount: allEntries.length,
    oldestEntryAt: oldestEntryTimestamp(allEntries),
    lastBackupAt,
    backupSnoozeUntil,
    now: Date.now(),
  });
  const emptyTagActive =
    typeof entryFilter === "object" && allEntries.length > 0;
  const countLabel = hasQuery
    ? t.vault.resultCount(entries.length)
    : t.vault.entryCount(entries.length);
  const detailVisible =
    selected !== null && form === null && deleteTarget === null && verifyEdit === null;

  return (
    <section
      data-testid="layar-brankas"
      className="flex w-full flex-1 flex-col gap-5 py-4 lg:gap-6 lg:py-6"
    >
      <BrandHeader
        status={t.common.status.open}
        tone="open"
        onOpenEntry={handleOpenFromHealth}
      />

      <div className="grid gap-7 lg:flex-1 lg:grid-cols-[minmax(0,330px)_minmax(0,1fr)] lg:gap-10 xl:grid-cols-[minmax(0,360px)_minmax(0,1fr)] xl:gap-14">
        <div className="flex flex-col gap-5 lg:sticky lg:top-6 lg:self-start">
          <div className="flex flex-col gap-2.5">
            <p className="kv-eyebrow relative z-10">{t.vault.eyebrow}</p>
            <div className="relative isolate w-fit">
              <VaultDial className="absolute left-1/2 top-[calc(50%_+_0.6875rem)] -z-10 size-[9.375rem] -translate-x-1/2 -translate-y-1/2 text-kv-amber opacity-25 lg:top-[calc(50%_+_0.75rem)] lg:size-[10.5rem]" />
              <h1 className="relative font-display text-[clamp(2.25rem,4.2vw,3rem)] leading-[1.04] text-kv-aluminium">
                {t.vault.title}
              </h1>
            </div>
            <p className="relative z-10 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-kv-fog">
              {!entriesLoading && (
                <span className="inline-flex items-center gap-1.5 font-mono text-xs uppercase tracking-[0.12em] text-kv-fog">
                  <Layers
                    aria-hidden="true"
                    strokeWidth={1.75}
                    className="size-3.5 text-kv-amber"
                  />
                  {countLabel}
                </span>
              )}
              <span className="hidden sm:inline">
                {t.vault.passwordHint}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="tombol-tambah"
              onClick={() => setForm({ mode: "create" })}
              className="kv-btn kv-btn-primary min-w-0 flex-1 px-4 sm:flex-none"
            >
              <Plus aria-hidden="true" className="size-4" />
              {t.vault.addEntry}
            </button>
            <button
              type="button"
              data-testid="tombol-kunci"
              onClick={() => void lock()}
              className="kv-btn kv-btn-secondary px-4"
            >
              <Lock aria-hidden="true" className="size-4" />
              {t.vault.lock}
            </button>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={searchId} className="kv-label">
              {t.vault.searchLabel}
            </label>
            <div className="relative">
              <Search
                aria-hidden="true"
                strokeWidth={1.75}
                className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-kv-fog"
              />
              <input
                id={searchId}
                data-testid="input-cari"
                type="search"
                value={inputValue}
                onChange={(event) => handleSearchChange(event.target.value)}
                className="kv-input kv-input-icon"
              />
            </div>
          </div>

          {capabilities.biometric && (
            <>
              <button
                type="button"
                role="switch"
                aria-checked={biometricUnlock}
                aria-busy={biometricSaving ? true : undefined}
                aria-describedby={
                  !biometricAvailable ? biometricInfoId : undefined
                }
                data-testid="sakelar-sidik-jari"
                onClick={() => void handleBiometricToggle()}
                disabled={
                  biometricSaving || (!biometricAvailable && !biometricUnlock)
                }
                className={`inline-flex min-h-11 w-full items-center gap-3 rounded-[4px] border bg-kv-graphite px-3 py-2.5 text-left text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                  biometricUnlock
                    ? "border-kv-amber/70 text-kv-aluminium"
                    : "border-kv-edge text-kv-fog hover:border-kv-fog hover:text-kv-aluminium"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`grid size-8 shrink-0 place-items-center rounded-[3px] border ${
                    biometricUnlock
                      ? "border-kv-amber/40 bg-kv-amber/10 text-kv-amber"
                      : "border-kv-line bg-kv-obsidian text-kv-fog"
                  }`}
                >
                  <Fingerprint className="size-4" strokeWidth={1.75} />
                </span>
                <span className="min-w-0 flex-1">{t.vault.biometricToggle}</span>
                <span
                  aria-hidden="true"
                  className={`flex h-6 w-11 shrink-0 items-center rounded-full border p-0.5 transition-colors duration-150 ${
                    biometricUnlock
                      ? "border-kv-amber bg-kv-amber/25"
                      : "border-kv-edge bg-kv-obsidian"
                  }`}
                >
                  <span
                    className={`block size-[18px] rounded-full transition-transform duration-150 ${
                      biometricUnlock
                        ? "translate-x-[20px] bg-kv-amber"
                        : "translate-x-0 bg-kv-fog"
                    }`}
                  />
                </span>
              </button>

              {!biometricAvailable && (
                <p
                  id={biometricInfoId}
                  data-testid="info-sidik-jari"
                  className="text-xs leading-relaxed text-kv-fog"
                >
                  {t.vault.biometricUnavailable}
                </p>
              )}
            </>
          )}

          <SecurityStrip className="hidden lg:grid" />
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          {error !== null && (
            <p
              role="alert"
              data-testid="galat-sesi"
              className="flex items-start gap-2.5 rounded-[4px] border border-kv-alert/50 bg-kv-obsidian px-3.5 py-2.5 text-sm text-kv-alert"
            >
              <CircleAlert
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0"
              />
              <span>{translate(error, language)}</span>
            </p>
          )}

          {showBackupBanner && (
            <div
              data-testid="banner-cadangan"
              className="flex flex-wrap items-center justify-between gap-3 rounded-[4px] border border-kv-amber/50 bg-kv-graphite/70 px-4 py-3"
            >
              <p className="text-sm leading-relaxed text-kv-aluminium">
                {t.vault.backupReminder}
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  data-testid="tombol-banner-ekspor"
                  onClick={() => setExportDialogOpen(true)}
                  className="kv-btn kv-btn-primary min-h-11 px-3.5"
                >
                  {t.vault.backupNow}
                </button>
                <button
                  type="button"
                  data-testid="tombol-banner-nanti"
                  onClick={() => snoozeBackupReminder(Date.now())}
                  className="kv-btn kv-btn-secondary min-h-11 px-3.5"
                >
                  {t.vault.backupLater}
                </button>
              </div>
            </div>
          )}

          <div
            role="group"
            aria-label={t.vault.tagFilterLabel}
            className="flex gap-2 overflow-x-auto pb-1"
          >
            <button
              type="button"
              data-testid="chip-semua"
              aria-pressed={entryFilter === "all"}
              onClick={() => handleFilterChange("all")}
              className={`inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-[3px] border px-3.5 py-2 text-sm font-medium transition-colors duration-150 ${
                entryFilter === "all"
                  ? "border-kv-amber bg-kv-obsidian text-kv-amber"
                  : "border-kv-edge text-kv-fog hover:bg-kv-graphite hover:text-kv-aluminium"
              }`}
            >
              {t.vault.filterAll}
            </button>
            <button
              type="button"
              data-testid="chip-favorit"
              aria-pressed={entryFilter === "favorite"}
              onClick={() => handleFilterChange("favorite")}
              className={`inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-[3px] border px-3.5 py-2 text-sm font-medium transition-colors duration-150 ${
                entryFilter === "favorite"
                  ? "border-kv-amber bg-kv-obsidian text-kv-amber"
                  : "border-kv-edge text-kv-fog hover:bg-kv-graphite hover:text-kv-aluminium"
              }`}
            >
              <Star
                aria-hidden="true"
                strokeWidth={1.75}
                className={`size-3.5 ${entryFilter === "favorite" ? "fill-current" : ""}`}
              />
              {t.vault.filterFavorite}
            </button>
            {allTags.map((tag) => {
              const active =
                typeof entryFilter === "object" &&
                tagMatches(tag, entryFilter.tag);
              return (
                <button
                  key={tagKey(tag)}
                  type="button"
                  data-testid={`chip-tag-${tagKey(tag)}`}
                  aria-pressed={active}
                  onClick={() => handleFilterChange({ tag })}
                  className={`inline-flex min-h-11 shrink-0 items-center justify-center rounded-[3px] border px-3.5 py-2 text-sm font-medium transition-colors duration-150 ${
                    active
                      ? "border-kv-amber bg-kv-obsidian text-kv-amber"
                      : "border-kv-edge text-kv-fog hover:bg-kv-graphite hover:text-kv-aluminium"
                  }`}
                >
                  #{tag}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <div className="flex min-w-0 flex-1 flex-col gap-1.5 sm:flex-none">
              <label htmlFor={sortId} className="kv-label">
                {t.vault.sortLabel}
              </label>
              <select
                id={sortId}
                data-testid="pilih-urutan"
                value={entrySort}
                onChange={(event) =>
                  handleSortChange(event.target.value as EntrySort)
                }
                className="kv-input min-h-11 font-mono text-sm"
              >
                {ENTRY_SORTS.map((sort) => (
                  <option key={sort} value={sort}>
                    {sort === "titleAsc"
                      ? t.vault.sortTitleAsc
                      : sort === "titleDesc"
                        ? t.vault.sortTitleDesc
                        : t.vault.sortUpdatedDesc}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 border-b border-kv-line pb-2.5">
            <h2 className="font-mono text-xs font-medium uppercase tracking-[0.2em] text-kv-fog">
              {t.vault.listHeading}
            </h2>
            {!entriesLoading && (
              <span className="font-mono text-xs tabular-nums text-kv-fog">
                {String(entries.length).padStart(2, "0")}
              </span>
            )}
          </div>

          {entriesLoading && (
            <p
              role="status"
              className="flex items-center gap-2.5 rounded-[4px] border border-kv-line bg-kv-graphite/60 px-4 py-3 text-sm text-kv-fog"
            >
              <LoaderCircle
                aria-hidden="true"
                className="kv-spin size-4 text-kv-amber"
              />
              {t.common.loading}
            </p>
          )}

          <ul
            data-testid="daftar-entri"
            className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(min(100%,280px),1fr))]"
          >
            {entries.map((entry, index) => (
              <EntryCard
                key={entry.id}
                entry={entry}
                index={index}
                onOpen={handleOpenEntry}
              />
            ))}
          </ul>

          {kosong && (
            <div className="kv-panel kv-brackets relative flex flex-col items-center gap-3.5 border-dashed px-6 py-10 text-center">
              <span className="kv-icon-badge">
                {hasQuery ? (
                  <ScanSearch
                    aria-hidden="true"
                    className="size-5"
                    strokeWidth={1.75}
                  />
                ) : entryFilter === "favorite" ? (
                  <Star
                    aria-hidden="true"
                    className="size-5"
                    strokeWidth={1.75}
                  />
                ) : (
                  <KeyRound
                    aria-hidden="true"
                    className="size-5"
                    strokeWidth={1.75}
                  />
                )}
              </span>
              <p
                data-testid="daftar-kosong"
                className="max-w-xs text-sm leading-relaxed text-kv-fog"
              >
                {hasQuery
                  ? t.vault.emptySearch
                  : emptyTagActive
                    ? t.vault.emptyTag
                    : entryFilter === "favorite"
                      ? t.vault.emptyFavorite
                      : t.vault.emptyVault}
              </p>
              <Fleuron className="h-3 w-12 text-kv-amber" />
            </div>
          )}
        </div>
      </div>

      {detailVisible && selected && (
        <div className="kv-scrim fixed inset-0 z-40 flex items-end justify-center overflow-y-auto px-4 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:items-center sm:p-6 lg:items-stretch lg:justify-end lg:p-0">
          <EntryDetail
            entry={selected}
            onClose={handleCloseDetail}
            onEdit={(entry) => setVerifyEdit(entry)}
            onDelete={(entry) => setDeleteTarget(entry)}
            onFavoriteChange={handleFavoriteChange}
          />
        </div>
      )}

      {form && (
        <EntryForm
          key={form.mode === "edit" ? form.entry.id : "create"}
          entry={form.mode === "edit" ? form.entry : null}
          onClose={() => setForm(null)}
          onSaved={handleSaved}
        />
      )}

      {deleteTarget && verifyDelete === null && (
        <ConfirmDialog
          title={t.vault.deleteTitle}
          message={t.vault.deleteMessage(deleteTarget.title)}
          confirmLabel={t.vault.deleteConfirm}
          busy={deleting}
          onCancel={handleDeleteCancel}
          onConfirm={() => void executeDelete(deleteTarget)}
        />
      )}

      {verifyEdit && (
        <VerifySheet
          entryId={verifyEdit.id}
          onClose={() => setVerifyEdit(null)}
          onVerified={handleEditVerified}
        />
      )}

      {verifyDelete && (
        <VerifySheet
          entryId={verifyDelete.id}
          onClose={() => setVerifyDelete(null)}
          onVerified={handleDeleteVerified}
        />
      )}

      {exportDialogOpen && (
        <ExportBackupDialog onClose={() => setExportDialogOpen(false)} />
      )}
    </section>
  );
}
