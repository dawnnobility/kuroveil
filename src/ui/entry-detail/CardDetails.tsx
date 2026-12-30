import type { ReactNode } from "react";
import { Calendar, CreditCard, Lock, User } from "lucide-react";
import { groupCardNumber } from "../../lib/card";
import { useI18n } from "../../lib/useI18n";
import type { SecretSectionOptions } from "./SecretSection";

export interface CardDetailsProps {
  renderSecret(options: SecretSectionOptions): ReactNode;
}

export function CardDetails({ renderSecret }: CardDetailsProps) {
  const { t } = useI18n();

  return (
    <>
      {renderSecret({
        field: "cardHolder",
        label: t.entry.cardHolder,
        icon: (
          <User
            aria-hidden="true"
            strokeWidth={1.75}
            className="size-4 text-kv-amber"
          />
        ),
      })}
      {renderSecret({
        field: "cardNumber",
        label: t.entry.cardNumber,
        icon: (
          <CreditCard
            aria-hidden="true"
            strokeWidth={1.75}
            className="size-4 text-kv-amber"
          />
        ),
        format: groupCardNumber,
      })}
      {renderSecret({
        field: "cardExpiry",
        label: t.entry.cardExpiry,
        icon: (
          <Calendar
            aria-hidden="true"
            strokeWidth={1.75}
            className="size-4 text-kv-amber"
          />
        ),
      })}
      {renderSecret({
        field: "cardSecurityCode",
        label: t.entry.cardSecurityCode,
        icon: (
          <Lock
            aria-hidden="true"
            strokeWidth={1.75}
            className="size-4 text-kv-amber"
          />
        ),
      })}
    </>
  );
}
