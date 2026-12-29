import { CircleAlert } from "lucide-react";
import { translate } from "../lib/i18n";
import { useCountdown } from "../lib/useCountdown";
import { useI18n } from "../lib/useI18n";

export interface AttemptErrorProps {
  error: string | null;
  retryUntil?: number | null;
  id?: string;
  testId?: string;
  className?: string;
}

// Menampilkan galat atau hitung mundur jeda percobaan.
export function AttemptError({
  error,
  retryUntil = null,
  id,
  testId,
  className = "flex items-start gap-2 rounded-[4px] border border-kv-alert/50 bg-kv-obsidian px-3 py-2 text-sm text-kv-alert",
}: AttemptErrorProps) {
  const { language, t } = useI18n();
  const seconds = useCountdown(retryUntil);
  const text =
    seconds > 0
      ? t.errors.tooManyAttempts(seconds)
      : error
        ? translate(error, language)
        : null;

  if (text === null) return null;

  return (
    <p id={id} role="alert" data-testid={testId} className={className}>
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span>{text}</span>
    </p>
  );
}
