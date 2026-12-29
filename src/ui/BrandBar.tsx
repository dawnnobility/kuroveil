import { Vault } from "lucide-react";

export type BrandTone = "open" | "locked" | "starting";

export interface BrandBarProps {
  status: string;
  tone: BrandTone;
  className?: string;
}

const DOT: Record<BrandTone, string> = {
  open: "bg-kv-amber shadow-[0_0_10px_rgb(242_163_58/0.75)]",
  locked: "bg-kv-fog",
  starting: "bg-kv-amber/60",
};

export function BrandBar({ status, tone, className = "" }: BrandBarProps) {
  return (
    <header
      className={`flex items-center justify-between gap-3 border-b border-kv-line pb-3.5 ${className}`}
    >
      <div className="flex items-center gap-2.5">
        <span
          aria-hidden="true"
          className="relative grid size-8 shrink-0 place-items-center rounded-[4px] border border-kv-edge/70 bg-kv-obsidian text-kv-amber"
        >
          <span className="absolute left-1 top-1 size-1.5 border-l border-t border-kv-amber" />
          <Vault className="size-[18px]" strokeWidth={1.75} />
        </span>
        <span className="font-mono text-xs font-semibold uppercase tracking-[0.26em] text-kv-aluminium">
          Kuroveil
        </span>
      </div>
      <span className="inline-flex items-center gap-2 rounded-full border border-kv-steel bg-kv-graphite/80 px-2.5 py-1 font-mono text-xs uppercase tracking-[0.14em] text-kv-fog">
        <span
          aria-hidden="true"
          className={`size-1.5 rounded-full ${DOT[tone]}`}
        />
        {status}
      </span>
    </header>
  );
}
