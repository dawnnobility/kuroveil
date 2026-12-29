import { useId, useState, type FormEvent } from "react";
import { MASTER_PASSWORD_MAX_LEN, MASTER_PASSWORD_MIN_LEN } from "../lib/constants";
import { useVault } from "../store/useVault";

export function FirstRunScreen() {
  const createVault = useVault((state) => state.createVault);
  const error = useVault((state) => state.error);
  const clearError = useVault((state) => state.clearError);

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [understood, setUnderstood] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const passwordId = useId();
  const confirmId = useId();
  const understandId = useId();
  const hintId = useId();
  const errorId = useId();

  const length = [...password].length;
  const canSubmit =
    length >= MASTER_PASSWORD_MIN_LEN &&
    length <= MASTER_PASSWORD_MAX_LEN &&
    /\S/.test(password) &&
    password === confirm &&
    understood;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || submitting) return;
    clearError();
    setSubmitting(true);
    await createVault(password);
    setSubmitting(false);
  }

  return (
    <section data-testid="layar-buat" className="flex w-full flex-col gap-6 py-10">
      <header className="flex flex-col gap-3">
        <p className="font-mono text-xs uppercase tracking-[0.2em] text-kv-amber">
          Kuroveil
        </p>
        <h1 className="font-display text-3xl leading-tight text-kv-aluminium">
          Buat kata sandi induk
        </h1>
        <p id={hintId} className="text-sm leading-relaxed text-kv-fog">
          Minimal 12 karakter. Kuroveil tidak bisa memulihkan kata sandi induk yang
          lupa.
        </p>
      </header>

      <form onSubmit={(event) => void handleSubmit(event)} className="flex flex-col gap-4" noValidate>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={passwordId} className="text-sm font-medium text-kv-aluminium">
            Kata sandi induk
          </label>
          <input
            id={passwordId}
            data-testid="input-kata-sandi-induk"
            type="password"
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
              if (error) clearError();
            }}
            autoComplete="new-password"
            aria-describedby={error ? `${hintId} ${errorId}` : hintId}
            aria-invalid={error ? true : undefined}
            className="min-h-11 w-full rounded-[2px] border border-kv-steel bg-kv-obsidian px-3 py-2 text-base text-kv-aluminium"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor={confirmId} className="text-sm font-medium text-kv-aluminium">
            Ulangi kata sandi induk
          </label>
          <input
            id={confirmId}
            data-testid="input-ulangi"
            type="password"
            value={confirm}
            onChange={(event) => {
              setConfirm(event.target.value);
              if (error) clearError();
            }}
            autoComplete="new-password"
            aria-describedby={error ? errorId : undefined}
            aria-invalid={error ? true : undefined}
            className="min-h-11 w-full rounded-[2px] border border-kv-steel bg-kv-obsidian px-3 py-2 text-base text-kv-aluminium"
          />
        </div>

        <div className="flex items-start gap-3">
          <input
            id={understandId}
            data-testid="cek-paham"
            type="checkbox"
            checked={understood}
            onChange={(event) => {
              setUnderstood(event.target.checked);
              if (error) clearError();
            }}
            className="mt-1 size-4 accent-kv-amber"
          />
          <label htmlFor={understandId} className="text-sm leading-relaxed text-kv-fog">
            Saya mengerti kata sandi induk tidak bisa dipulihkan.
          </label>
        </div>

        {error && (
          <p id={errorId} role="alert" data-testid="galat" className="text-sm text-kv-alert">
            {error}
          </p>
        )}

        {submitting && (
          <p role="status" className="text-sm text-kv-fog">
            Membuat brankas…
          </p>
        )}

        <button
          type="submit"
          data-testid="tombol-buat"
          disabled={!canSubmit || submitting}
          className="inline-flex min-h-11 items-center justify-center rounded-[2px] bg-kv-amber px-4 py-2 text-sm font-semibold text-kv-obsidian transition-colors hover:bg-kv-ember disabled:cursor-not-allowed disabled:opacity-40"
        >
          Buat brankas
        </button>
      </form>
    </section>
  );
}
