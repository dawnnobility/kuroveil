import { useEffect, useRef, useState } from "react";
import { Check, Copy, StickyNote } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { api, normalizeError } from "../lib/api";
import type { EntryMeta } from "../lib/types";
import { useVault } from "../store/useVault";

const COPY_FEEDBACK_MS = 1500;

export interface EntryCardProps {
  entry: EntryMeta;
  index: number;
  onOpen: (id: string) => void;
}

export function EntryCard({ entry, index, onOpen }: EntryCardProps) {
  const reducedMotion = useReducedMotion();
  const showToast = useVault((state) => state.showToast);
  const handleLocked = useVault((state) => state.handleLocked);
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimer.current !== null) {
        window.clearTimeout(copyTimer.current);
      }
    };
  }, []);

  async function handleCopy() {
    try {
      await api.copyUsername(entry.id);
      if (!mountedRef.current || useVault.getState().phase !== "unlocked") {
        return;
      }
      showToast("Nama pengguna disalin");
      setCopied(true);
      if (copyTimer.current !== null) {
        window.clearTimeout(copyTimer.current);
      }
      copyTimer.current = window.setTimeout(() => {
        setCopied(false);
        copyTimer.current = null;
      }, COPY_FEEDBACK_MS);
    } catch (err) {
      if (!mountedRef.current) {
        return;
      }
      const normalized = normalizeError(err);
      if (normalized.code === "LOCKED") {
        handleLocked();
        return;
      }
      if (useVault.getState().phase !== "unlocked") {
        return;
      }
      showToast(normalized.message);
    }
  }

  const initial = reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8 };
  const animate = reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 };
  const transition = reducedMotion
    ? { duration: 0.24, delay: 0 }
    : { duration: 0.24, delay: Math.min(index, 8) * 0.024 };

  return (
    <motion.li
      data-testid="kartu-entri"
      initial={initial}
      animate={animate}
      transition={transition}
      className="flex items-stretch overflow-hidden rounded-[2px] border border-kv-steel bg-kv-graphite"
    >
      <button
        type="button"
        onClick={() => onOpen(entry.id)}
        className="flex min-h-11 min-w-0 flex-1 flex-col items-start gap-0.5 px-3 py-2 text-left transition-colors hover:bg-kv-obsidian"
      >
        <span className="flex w-full items-center gap-2">
          <span className="truncate text-sm font-medium text-kv-aluminium">
            {entry.title}
          </span>
          {entry.hasNotes && (
            <StickyNote
              role="img"
              aria-label="Ada catatan"
              className="size-4 shrink-0 text-kv-fog"
            />
          )}
        </span>
        <span className="w-full truncate font-mono text-xs text-kv-fog">
          {entry.username}
        </span>
      </button>
      <button
        type="button"
        data-testid="tombol-salin-username"
        data-copied={copied ? "true" : "false"}
        aria-label={`Salin nama pengguna ${entry.title}`}
        onClick={() => void handleCopy()}
        className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center border-l border-kv-steel px-3 text-kv-fog transition-colors hover:text-kv-amber"
      >
        {copied ? (
          <Check aria-hidden="true" className="size-4 text-kv-amber" />
        ) : (
          <Copy aria-hidden="true" className="size-4" />
        )}
      </button>
    </motion.li>
  );
}
