import { CircleAlert } from "lucide-react";
import type { EntryFieldErrors } from "../../lib/validation";

export type FieldName = keyof EntryFieldErrors;

export const ERROR_IDS: Record<FieldName, string> = {
  title: "galat-judul",
  username: "galat-username",
  password: "galat-password",
  url: "galat-url",
  cardHolder: "galat-card-holder",
  cardNumber: "galat-card-number",
  cardExpiry: "galat-card-expiry",
  cardSecurityCode: "galat-card-security",
  notes: "galat-notes",
  tags: "galat-tags",
};

export function invalidAttr(
  field: FieldName,
  errors: EntryFieldErrors,
): "true" | undefined {
  return errors[field] ? "true" : undefined;
}

export function describedBy(
  field: FieldName,
  errors: EntryFieldErrors,
): string | undefined {
  return errors[field] ? ERROR_IDS[field] : undefined;
}

export function FieldError({
  field,
  errors,
}: {
  field: FieldName;
  errors: EntryFieldErrors;
}) {
  const message = errors[field];
  if (!message) return null;
  return (
    <p
      role="alert"
      id={ERROR_IDS[field]}
      className="flex items-start gap-2 text-sm text-kv-alert"
    >
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span>{message}</span>
    </p>
  );
}
