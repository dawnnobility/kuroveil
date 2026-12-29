import { useEffect, useId, useRef, useState } from "react";
import { api, normalizeError } from "../lib/api";
import {
  PASSPHRASE_WORDS_MAX,
  PASSPHRASE_WORDS_MIN,
  PASSWORD_LEN_MAX,
  PASSWORD_LEN_MIN,
} from "../lib/constants";
import { PASSWORD_DEFAULTS, type PasswordOptions } from "../lib/types";
import { useVault } from "../store/useVault";

export interface GeneratorPanelProps {
  onUse(password: string): void;
}

type GeneratorMode = "password" | "passphrase";
type ToggleKey = "lowercase" | "uppercase" | "digits" | "symbols";

const TOGGLES: Array<{ key: ToggleKey; label: string }> = [
  { key: "lowercase", label: "Huruf kecil" },
  { key: "uppercase", label: "Huruf besar" },
  { key: "digits", label: "Angka" },
  { key: "symbols", label: "Simbol" },
];

export function GeneratorPanel({ onUse }: GeneratorPanelProps) {
  const showToast = useVault((state) => state.showToast);
  const handleLocked = useVault((state) => state.handleLocked);

  const [mode, setMode] = useState<GeneratorMode>("password");
  const [options, setOptions] = useState<PasswordOptions>(PASSWORD_DEFAULTS);
  const [wordsText, setWordsText] = useState(String(6));
  const [result, setResult] = useState("");
  const [error, setError] = useState<string | null>(null);

  const lengthId = useId();
  const wordsId = useId();
  const requestRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestRef.current += 1;
    };
  }, []);

  const parsedWords = Number(wordsText);
  const wordsValid =
    wordsText.trim() !== "" &&
    Number.isInteger(parsedWords) &&
    parsedWords >= PASSPHRASE_WORDS_MIN &&
    parsedWords <= PASSPHRASE_WORDS_MAX;

  async function runGenerate() {
    if (mode === "passphrase" && !wordsValid) {
      requestRef.current += 1;
      setResult("");
      setError(null);
      return;
    }
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    setError(null);
    try {
      const value =
        mode === "password"
          ? await api.generatePassword({
              length: options.length,
              lowercase: options.lowercase,
              uppercase: options.uppercase,
              digits: options.digits,
              symbols: options.symbols,
            })
          : await api.generatePassphrase(parsedWords);
      if (!mountedRef.current || requestRef.current !== requestId) {
        return;
      }
      setResult(value);
    } catch (err) {
      if (!mountedRef.current || requestRef.current !== requestId) {
        return;
      }
      setResult("");
      const normalized = normalizeError(err);
      if (normalized.code === "LOCKED") {
        handleLocked();
        return;
      }
      setError(normalized.message);
    }
  }

  useEffect(() => {
    // Dipanggil ulang setiap opsi berubah, tanpa debounce.
    void runGenerate();
  }, [mode, options, wordsText]);

  function toggleOption(key: ToggleKey) {
    setOptions((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  async function handleCopy() {
    if (result === "") return;
    try {
      await api.copyGenerated(result);
      if (!mountedRef.current) return;
      showToast("Teks disalin. Papan klip dikosongkan dalam 20 detik.");
    } catch (err) {
      if (!mountedRef.current) return;
      const normalized = normalizeError(err);
      if (normalized.code === "LOCKED") {
        handleLocked();
        return;
      }
      showToast(normalized.message);
    }
  }

  return (
    <section
      data-testid="panel-generator"
      className="flex flex-col gap-3 rounded-[2px] border border-kv-steel bg-kv-obsidian/60 p-3"
    >
      <div className="flex gap-2" role="group" aria-label="Jenis generator">
        <button
          type="button"
          aria-pressed={mode === "password"}
          onClick={() => setMode("password")}
          className={`min-h-11 flex-1 rounded-[2px] border px-3 py-2 text-sm font-medium transition-colors ${
            mode === "password"
              ? "border-kv-amber text-kv-amber"
              : "border-kv-steel text-kv-fog hover:border-kv-fog"
          }`}
        >
          Kata sandi
        </button>
        <button
          type="button"
          aria-pressed={mode === "passphrase"}
          onClick={() => setMode("passphrase")}
          className={`min-h-11 flex-1 rounded-[2px] border px-3 py-2 text-sm font-medium transition-colors ${
            mode === "passphrase"
              ? "border-kv-amber text-kv-amber"
              : "border-kv-steel text-kv-fog hover:border-kv-fog"
          }`}
        >
          Frasa sandi
        </button>
      </div>

      {mode === "password" ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor={lengthId}
                className="text-sm font-medium text-kv-aluminium"
              >
                Panjang
              </label>
              <span className="font-mono text-sm text-kv-fog">
                {options.length}
              </span>
            </div>
            <input
              id={lengthId}
              data-testid="slider-panjang"
              type="range"
              min={PASSWORD_LEN_MIN}
              max={PASSWORD_LEN_MAX}
              value={options.length}
              onChange={(event) =>
                setOptions((prev) => ({
                  ...prev,
                  length: Number(event.target.value),
                }))
              }
              className="min-h-11 w-full accent-kv-amber"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            {TOGGLES.map(({ key, label }) => (
              <label
                key={key}
                className="flex min-h-11 items-center gap-2 text-sm text-kv-aluminium"
              >
                <input
                  type="checkbox"
                  checked={options[key]}
                  onChange={() => toggleOption(key)}
                  className="size-4 accent-kv-amber"
                />
                {label}
              </label>
            ))}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor={wordsId}
            className="text-sm font-medium text-kv-aluminium"
          >
            Jumlah kata
          </label>
          <input
            id={wordsId}
            data-testid="input-jumlah-kata"
            type="number"
            min={PASSPHRASE_WORDS_MIN}
            max={PASSPHRASE_WORDS_MAX}
            step={1}
            value={wordsText}
            onChange={(event) => setWordsText(event.target.value)}
            className="min-h-11 w-full rounded-[2px] border border-kv-steel bg-kv-obsidian px-3 py-2 text-base text-kv-aluminium"
          />
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-kv-alert">
          {error}
        </p>
      )}

      <output
        data-testid="hasil-generator"
        className="block break-all rounded-[2px] bg-kv-obsidian px-3 py-2 font-mono text-sm text-kv-aluminium"
      >
        {result}
      </output>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void runGenerate()}
          className="inline-flex min-h-11 items-center justify-center rounded-[2px] border border-kv-steel bg-kv-graphite px-3 py-2 text-sm font-medium text-kv-fog transition-colors hover:text-kv-amber"
        >
          Acak ulang
        </button>
        <button
          type="button"
          onClick={() => void handleCopy()}
          disabled={result === ""}
          className="inline-flex min-h-11 items-center justify-center rounded-[2px] border border-kv-steel bg-kv-graphite px-3 py-2 text-sm font-medium text-kv-fog transition-colors hover:text-kv-amber disabled:cursor-not-allowed disabled:opacity-40"
        >
          Salin
        </button>
        <button
          type="button"
          onClick={() => onUse(result)}
          disabled={result === ""}
          className="inline-flex min-h-11 items-center justify-center rounded-[2px] bg-kv-amber px-4 py-2 text-sm font-semibold text-kv-obsidian transition-colors hover:bg-kv-ember disabled:cursor-not-allowed disabled:opacity-40"
        >
          Pakai
        </button>
      </div>
    </section>
  );
}
