import { useEffect, useId, useRef } from "react";
import { motion, useReducedMotion } from "motion/react";

const SHEET_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export interface ConfirmDialogProps {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm(): void;
  onCancel(): void;
  busy?: boolean;
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  onConfirm,
  onCancel,
  busy = false,
}: ConfirmDialogProps) {
  const reducedMotion = useReducedMotion();
  const titleId = useId();
  const messageId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) {
      previousFocusRef.current = active;
    }
    cancelRef.current?.focus();
    return () => {
      const previous = previousFocusRef.current;
      if (previous && previous.isConnected) {
        previous.focus();
      }
    };
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) {
        onCancel();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [busy, onCancel]);

  const initial = reducedMotion ? { opacity: 0 } : { opacity: 0, y: 24 };
  const animate = reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 };
  const transition = reducedMotion
    ? { duration: 0.26 }
    : { duration: 0.26, ease: SHEET_EASE };

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-kv-obsidian/[0.72] px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <motion.div
        initial={initial}
        animate={animate}
        transition={transition}
        className="w-full max-w-[440px]"
      >
        <div
          ref={dialogRef}
          role="alertdialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={messageId}
          data-testid="dialog-konfirmasi"
          className="flex flex-col gap-4 rounded-[2px] border border-kv-steel bg-kv-graphite p-5"
        >
          <div className="flex flex-col gap-1.5">
            <h2
              id={titleId}
              className="font-display text-xl leading-tight text-kv-aluminium"
            >
              {title}
            </h2>
            <p id={messageId} className="text-sm leading-relaxed text-kv-fog">
              {message}
            </p>
          </div>

          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => {
                if (!busy) onConfirm();
              }}
              disabled={busy}
              data-testid="tombol-konfirmasi"
              className="inline-flex min-h-11 items-center justify-center rounded-[2px] bg-kv-alert px-4 py-2 text-sm font-semibold text-kv-obsidian transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {confirmLabel}
            </button>
            <button
              ref={cancelRef}
              type="button"
              data-testid="tombol-batal-konfirmasi"
              onClick={() => {
                if (!busy) onCancel();
              }}
              className="inline-flex min-h-11 items-center justify-center rounded-[2px] border border-kv-steel bg-kv-graphite px-4 py-2 text-sm font-medium text-kv-fog transition-colors hover:border-kv-fog hover:text-kv-aluminium"
            >
              Batal
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
