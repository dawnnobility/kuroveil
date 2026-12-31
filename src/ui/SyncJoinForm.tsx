import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { CircleAlert, Link2, LoaderCircle } from "lucide-react";
import { useI18n } from "../lib/useI18n";

export interface SyncJoinFormProps {
  busy: boolean;
  error?: string | null;
  onJoin(code: string): void;
  onCancel(): void;
}

export function SyncJoinForm({
  busy,
  error = null,
  onJoin,
  onCancel,
}: SyncJoinFormProps) {
  const { t } = useI18n();
  const inputId = useId();
  const hintId = useId();
  const errorId = useId();

  const [code, setCode] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  function resolveError(raw: string): string {
    const table = t.errors as unknown as Record<string, unknown>;
    const value = table[raw];
    return typeof value === "string" ? value : raw;
  }

  const shownError = localError ?? (error ? resolveError(error) : null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const cleaned = code.replace(/\s+/g, "");
    if (cleaned === "") {
      setLocalError(t.sync.join.codeRequired);
      return;
    }
    setLocalError(null);
    setCode("");
    onJoin(cleaned);
  }

  return (
    <form
      data-testid="form-kode-penghubung"
      onSubmit={handleSubmit}
      className="flex flex-col gap-3.5"
      noValidate
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={inputId} className="kv-label">
          {t.sync.join.codeLabel}
        </label>
        <input
          ref={inputRef}
          id={inputId}
          data-testid="input-kode-penghubung"
          type="text"
          value={code}
          onChange={(event) => {
            setCode(event.target.value);
            if (localError) setLocalError(null);
          }}
          disabled={busy}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder={t.sync.join.codePlaceholder}
          aria-describedby={shownError ? `${hintId} ${errorId}` : hintId}
          aria-invalid={shownError ? true : undefined}
          className="kv-input font-mono"
        />
        <p id={hintId} className="text-xs leading-relaxed text-kv-fog">
          {t.sync.join.hint}
        </p>
      </div>

      {shownError && (
        <p
          id={errorId}
          role="alert"
          data-testid="galat-kode-penghubung"
          className="flex items-start gap-2 rounded-[4px] border border-kv-alert/50 bg-kv-obsidian px-3 py-2 text-sm text-kv-alert"
        >
          <CircleAlert
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0"
          />
          <span>{shownError}</span>
        </p>
      )}

      <div className="flex flex-col gap-2 border-t border-kv-line pt-4">
        <button
          type="submit"
          data-testid="tombol-gabung-kode"
          disabled={busy}
          className="kv-btn kv-btn-primary w-full px-4"
        >
          {busy ? (
            <LoaderCircle aria-hidden="true" className="kv-spin size-4" />
          ) : (
            <Link2 aria-hidden="true" className="size-4" />
          )}
          {t.sync.join.submit}
        </button>
        <button
          type="button"
          data-testid="tombol-batal-kode"
          onClick={() => {
            if (!busy) onCancel();
          }}
          disabled={busy}
          className="kv-btn kv-btn-secondary w-full px-4"
        >
          {t.common.cancel}
        </button>
      </div>
    </form>
  );
}
