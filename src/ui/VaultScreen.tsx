import { useEffect, useId, useRef, useState } from "react";
import { api } from "../lib/api";
import { SEARCH_DEBOUNCE_MS } from "../lib/constants";
import { attemptSecretAction } from "../lib/secretAction";
import type { EntryMeta } from "../lib/types";
import { trimWhitespace } from "../lib/validation";
import { useVault } from "../store/useVault";
import { ConfirmDialog } from "./ConfirmDialog";
import { EntryCard } from "./EntryCard";
import { EntryDetail } from "./EntryDetail";
import { EntryForm } from "./EntryForm";
import { VerifySheet } from "./VerifySheet";

type FormState =
  | { mode: "create" }
  | { mode: "edit"; entry: EntryMeta }
  | null;

export function VaultScreen() {
  const entries = useVault((state) => state.entries);
  const entriesLoading = useVault((state) => state.entriesLoading);
  const query = useVault((state) => state.query);
  const setQuery = useVault((state) => state.setQuery);
  const reloadEntries = useVault((state) => state.reloadEntries);
  const biometricUnlock = useVault((state) => state.biometricUnlock);
  const setBiometricUnlock = useVault((state) => state.setBiometricUnlock);
  const lock = useVault((state) => state.lock);
  const showToast = useVault((state) => state.showToast);
  const handleLocked = useVault((state) => state.handleLocked);
  const error = useVault((state) => state.error);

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

  const debounceTimer = useRef<number | null>(null);
  const deletingRef = useRef(false);
  const biometricSavingRef = useRef(false);
  const mountedRef = useRef(true);
  const searchId = useId();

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
    if (selectedFallback === null) return;
    const match = entries.find((entry) => entry.id === selectedFallback.id);
    if (
      match &&
      match.title === selectedFallback.title &&
      match.username === selectedFallback.username &&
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
    showToast(wasEdit ? "Entri diperbarui." : "Entri disimpan.");
    void reloadEntries();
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
      showToast("Entri dihapus.");
      setSelectedFallback(null);
      setSelectedId(null);
      setDeleteTarget(null);
      setVerifyDelete(null);
      void reloadEntries();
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
  const detailVisible =
    selected !== null && form === null && deleteTarget === null && verifyEdit === null;

  return (
    <section data-testid="layar-brankas" className="flex w-full flex-col gap-5 py-10">
      <header className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-3">
          <p className="font-mono text-xs uppercase tracking-[0.2em] text-kv-amber">
            Kuroveil
          </p>
          <h1 className="font-display text-3xl leading-tight text-kv-aluminium">
            Brankas
          </h1>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            data-testid="tombol-tambah"
            onClick={() => setForm({ mode: "create" })}
            className="inline-flex min-h-11 items-center justify-center rounded-[2px] bg-kv-amber px-4 py-2 text-sm font-semibold text-kv-obsidian transition-colors hover:bg-kv-ember"
          >
            Tambah entri
          </button>
          <button
            type="button"
            data-testid="tombol-kunci"
            onClick={() => void lock()}
            className="inline-flex min-h-11 items-center justify-center rounded-[2px] border border-kv-steel bg-kv-graphite px-4 py-2 text-sm font-medium text-kv-amber transition-colors hover:border-kv-fog"
          >
            Kunci
          </button>
        </div>
      </header>

      {error !== null && (
        <p
          role="alert"
          data-testid="galat-sesi"
          className="rounded-[2px] border border-kv-alert bg-kv-obsidian px-3 py-2 text-sm text-kv-alert"
        >
          {error}
        </p>
      )}

      <div className="flex flex-col gap-1.5">
        <label htmlFor={searchId} className="text-sm font-medium text-kv-aluminium">
          Cari judul atau nama pengguna
        </label>
        <input
          id={searchId}
          data-testid="input-cari"
          type="search"
          value={inputValue}
          onChange={(event) => handleSearchChange(event.target.value)}
          className="min-h-11 w-full rounded-[2px] border border-kv-steel bg-kv-obsidian px-3 py-2 text-base text-kv-aluminium"
        />
      </div>

      <button
        type="button"
        role="switch"
        aria-checked={biometricUnlock}
        aria-busy={biometricSaving ? true : undefined}
        data-testid="sakelar-sidik-jari"
        onClick={() => void handleBiometricToggle()}
        disabled={biometricSaving}
        className={`inline-flex min-h-11 items-center justify-between rounded-[2px] border bg-kv-graphite px-3 py-2 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
          biometricUnlock
            ? "border-kv-amber text-kv-amber"
            : "border-kv-steel text-kv-fog"
        }`}
      >
        Buka dengan sidik jari
      </button>

      {entriesLoading && (
        <p role="status" className="text-sm text-kv-fog">
          Memuat…
        </p>
      )}

      <ul data-testid="daftar-entri" className="flex flex-col gap-2">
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
        <p data-testid="daftar-kosong" className="text-sm text-kv-fog">
          {trimWhitespace(query) === ""
            ? "Belum ada entri. Tambahkan akun pertama."
            : "Tidak ada entri yang cocok."}
        </p>
      )}

      {detailVisible && selected && (
        <div className="fixed inset-0 z-40 flex items-end justify-center overflow-y-auto bg-kv-obsidian/[0.72] px-5 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
          <EntryDetail
            entry={selected}
            onClose={handleCloseDetail}
            onEdit={(entry) => setVerifyEdit(entry)}
            onDelete={(entry) => setDeleteTarget(entry)}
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
          title="Hapus entri?"
          message={`Entri "${deleteTarget.title}" akan dihapus dari brankas.`}
          confirmLabel="Hapus"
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
    </section>
  );
}
