import { useEffect, useId, useRef, useState } from "react";
import { SEARCH_DEBOUNCE_MS } from "../lib/constants";
import { useVault } from "../store/useVault";
import { EntryCard } from "./EntryCard";
import { EntryDetail } from "./EntryDetail";

export function VaultScreen() {
  const entries = useVault((state) => state.entries);
  const entriesLoading = useVault((state) => state.entriesLoading);
  const query = useVault((state) => state.query);
  const setQuery = useVault((state) => state.setQuery);
  const reloadEntries = useVault((state) => state.reloadEntries);
  const biometricUnlock = useVault((state) => state.biometricUnlock);
  const setBiometricUnlock = useVault((state) => state.setBiometricUnlock);
  const lock = useVault((state) => state.lock);

  const [inputValue, setInputValue] = useState(query);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected =
    selectedId === null
      ? null
      : entries.find((entry) => entry.id === selectedId) ?? null;
  const debounceTimer = useRef<number | null>(null);
  const searchId = useId();

  useEffect(() => {
    void reloadEntries();
  }, [reloadEntries]);

  useEffect(() => {
    if (selectedId !== null && selected === null) {
      setSelectedId(null);
    }
  }, [selectedId, selected]);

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

  const kosong = !entriesLoading && entries.length === 0;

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
        <button
          type="button"
          data-testid="tombol-kunci"
          onClick={() => void lock()}
          className="inline-flex min-h-11 items-center justify-center rounded-[2px] border border-kv-steel bg-kv-graphite px-4 py-2 text-sm font-medium text-kv-amber transition-colors hover:border-kv-fog"
        >
          Kunci
        </button>
      </header>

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
        data-testid="sakelar-sidik-jari"
        onClick={() => void setBiometricUnlock(!biometricUnlock)}
        className={`inline-flex min-h-11 items-center justify-between rounded-[2px] border bg-kv-graphite px-3 py-2 text-sm transition-colors ${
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
            onOpen={setSelectedId}
          />
        ))}
      </ul>

      {kosong && (
        <p data-testid="daftar-kosong" className="text-sm text-kv-fog">
          {query.trim() === ""
            ? "Belum ada entri. Tambahkan akun pertama."
            : "Tidak ada entri yang cocok."}
        </p>
      )}

      {selected && (
        <div className="fixed inset-0 z-40 flex items-end justify-center overflow-y-auto bg-kv-obsidian/[0.72] px-5 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
          <EntryDetail
            entry={selected}
            onClose={() => setSelectedId(null)}
          />
        </div>
      )}
    </section>
  );
}
