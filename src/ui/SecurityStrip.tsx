import { HardDrive, KeyRound, ShieldCheck, type LucideIcon } from "lucide-react";

const FACTS: Array<{ icon: LucideIcon; label: string; value: string }> = [
  { icon: ShieldCheck, label: "Kunci", value: "Argon2id" },
  { icon: KeyRound, label: "Enkripsi", value: "AES-256-GCM" },
  { icon: HardDrive, label: "Data", value: "Lokal di perangkat" },
];

export function SecurityStrip({ className = "" }: { className?: string }) {
  return (
    <dl className={`kv-inset overflow-hidden rounded-[4px] ${className}`}>
      {FACTS.map(({ icon: Icon, label, value }, index) => (
        <div
          key={label}
          className={`flex items-center gap-3 px-3.5 py-2.5 ${
            index > 0 ? "border-t border-kv-line" : ""
          }`}
        >
          <Icon
            aria-hidden="true"
            strokeWidth={1.75}
            className="size-4 shrink-0 text-kv-amber"
          />
          <dt className="font-mono text-xs uppercase tracking-[0.16em] text-kv-fog">
            {label}
          </dt>
          <dd className="ml-auto font-mono text-xs text-kv-aluminium">
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
