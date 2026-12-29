import { useId, useRef, useState, type FormEvent } from "react";
import { useVault } from "../store/useVault";

export function LockScreen() {
  const unlock = useVault((state) => state.unlock);
  const unlockBiometric = useVault((state) => state.unlockBiometric);
  const biometricUnlock = useVault((state) => state.biometricUnlock);
  const error = useVault((state) => state.error);
  const clearError = useVault((state) => state.clearError);

  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const errorId = useId();

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    clearError();
    setSubmitting(true);
    const ok = await unlock(password);
    setSubmitting(false);
    if (!ok) {
      inputRef.current?.focus();
    }
  }

  async function handleBiometric() {
    if (submitting) return;
    clearError();
    setSubmitting(true);
    await unlockBiometric();
    setSubmitting(false);
  }

  return (
    <section data-testid="layar-kunci" className="flex w-full flex-col gap-6 py-10">
      <header className="flex flex-col gap-3">
        <p className="font-mono text-xs uppercase tracking-[0.2em] text-kv-amber">
          Kuroveil
        </p>
        <h1 className="font-display text-3xl leading-tight text-kv-aluminium">
          Buka brankas
        </h1>
      </header>

      {biometricUnlock && (
        <button
          type="button"
          data-testid="tombol-buka-sidik-jari"
          onClick={() => void handleBiometric()}
          disabled={submitting}
          className="inline-flex min-h-11 items-center justify-center rounded-[2px] border border-kv-steel bg-kv-graphite px-4 py-2 text-sm font-medium text-kv-amber transition-colors hover:border-kv-fog disabled:cursor-not-allowed disabled:opacity-40"
        >
          Buka dengan sidik jari
        </button>
      )}

      <form onSubmit={(event) => void handleSubmit(event)} className="flex flex-col gap-4" noValidate>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={inputId} className="text-sm font-medium text-kv-aluminium">
            Kata sandi induk
          </label>
          <input
            ref={inputRef}
            id={inputId}
            data-testid="input-buka"
            type="password"
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
              if (error) clearError();
            }}
            autoComplete="current-password"
            aria-describedby={error ? errorId : undefined}
            aria-invalid={error ? true : undefined}
            className="min-h-11 w-full rounded-[2px] border border-kv-steel bg-kv-obsidian px-3 py-2 text-base text-kv-aluminium"
          />
        </div>

        {error && (
          <p id={errorId} role="alert" data-testid="galat" className="text-sm text-kv-alert">
            {error}
          </p>
        )}

        <button
          type="submit"
          data-testid="tombol-buka"
          disabled={submitting}
          className="inline-flex min-h-11 items-center justify-center rounded-[2px] bg-kv-amber px-4 py-2 text-sm font-semibold text-kv-obsidian transition-colors hover:bg-kv-ember disabled:cursor-not-allowed disabled:opacity-40"
        >
          Buka brankas
        </button>
      </form>
    </section>
  );
}
