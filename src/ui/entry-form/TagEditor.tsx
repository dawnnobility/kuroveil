import { useId, type RefObject } from "react";
import { CircleAlert, Tag, X } from "lucide-react";
import type { EntryFieldErrors } from "../../lib/validation";
import { useI18n } from "../../lib/useI18n";
import { ERROR_IDS, FieldError } from "./fieldErrors";

export interface TagEditorProps {
  tags: string[];
  tagInput: string;
  tagError: string | null;
  suggestions: string[];
  errors: EntryFieldErrors;
  inputRef: RefObject<HTMLInputElement | null>;
  onInputChange(value: string): void;
  onAdd(raw: string): void;
  onRemove(tag: string): void;
}

export function TagEditor({
  tags,
  tagInput,
  tagError,
  suggestions,
  errors,
  inputRef,
  onInputChange,
  onAdd,
  onRemove,
}: TagEditorProps) {
  const { t } = useI18n();
  const inputId = useId();
  const tagErrorText = errors.tags ?? tagError;
  const tagDescribedBy = tagErrorText ? ERROR_IDS.tags : undefined;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={inputId} className="kv-label">
        {t.tags.label}
      </label>
      <div className="flex items-center gap-2">
        <input
          ref={inputRef}
          id={inputId}
          data-testid="input-tag"
          type="text"
          value={tagInput}
          onChange={(event) => onInputChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              onAdd(tagInput);
            }
          }}
          placeholder={t.tags.placeholder}
          aria-invalid={tagErrorText ? "true" : undefined}
          aria-describedby={tagDescribedBy}
          autoComplete="off"
          className="kv-input min-w-0 flex-1"
        />
        <button
          type="button"
          data-testid="tombol-tambah-tag"
          onClick={() => onAdd(tagInput)}
          className="kv-btn kv-btn-secondary min-h-11 shrink-0 px-3"
        >
          <Tag aria-hidden="true" className="size-4" />
          {t.tags.add}
        </button>
      </div>
      {tags.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label={t.tags.label}>
          {tags.map((tag) => (
            <li
              key={tag}
              data-testid={`chip-tag-${tag}`}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-kv-steel bg-kv-obsidian/70 pr-1 pl-3 text-sm text-kv-aluminium"
            >
              <span>{tag}</span>
              <button
                type="button"
                data-testid={`hapus-tag-${tag}`}
                aria-label={t.tags.removeAria(tag)}
                onClick={() => onRemove(tag)}
                className="inline-flex size-11 items-center justify-center rounded-full text-kv-fog transition-colors hover:text-kv-alert"
              >
                <X aria-hidden="true" className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {suggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-kv-fog">
            {t.tags.suggestions}:
          </span>
          {suggestions.map((tag) => (
            <button
              key={tag}
              type="button"
              data-testid={`saran-tag-${tag}`}
              onClick={() => onAdd(tag)}
              className="inline-flex min-h-11 items-center rounded-full border border-kv-steel px-3 text-sm text-kv-fog transition-colors hover:border-kv-amber/60 hover:text-kv-aluminium"
            >
              + {tag}
            </button>
          ))}
        </div>
      )}
      {errors.tags ? (
        <FieldError field="tags" errors={errors} />
      ) : tagError ? (
        <p
          role="alert"
          id={ERROR_IDS.tags}
          className="flex items-start gap-2 text-sm text-kv-alert"
        >
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>{tagError}</span>
        </p>
      ) : null}
    </div>
  );
}
