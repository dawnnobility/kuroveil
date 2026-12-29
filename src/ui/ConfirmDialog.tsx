import { useEffect, useId, useRef } from "react";
import { LoaderCircle, TriangleAlert } from "lucide-react";
import { motion } from "motion/react";
import { useBackButton } from "../lib/backButton";
import { useI18n } from "../lib/useI18n";
import { useMotionReduced } from "../store/usePrefs";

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
  const { t } = useI18n();
  const reducedMotion = useMotionReduced();
  const titleId = useId();
  const messageId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useBackButton(() => {
    if (!busy) onCancel();
  });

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
    <div className="kv-scrim fixed inset-0 z-40 flex items-end justify-center px-4 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:items-center sm:p-6">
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
          className="kv-panel kv-brackets relative flex flex-col gap-4 p-5 sm:p-6"
        >
          <span className="kv-keyline" />
          <div className="flex items-start gap-3">
            <span className="kv-icon-badge text-kv-alert" aria-hidden="true">
              <TriangleAlert className="size-5" strokeWidth={1.75} />
            </span>
            <div className="flex min-w-0 flex-col gap-1.5">
              <p className="kv-eyebrow text-kv-alert">{t.confirm.eyebrow}</p>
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
          </div>

          <div className="flex flex-col gap-2 border-t border-kv-line pt-4">
            <button
              type="button"
              onClick={() => {
                if (!busy) onConfirm();
              }}
              disabled={busy}
              data-testid="tombol-konfirmasi"
              className="kv-btn kv-btn-solid-danger w-full px-4"
            >
              {busy && (
                <LoaderCircle aria-hidden="true" className="kv-spin size-4" />
              )}
              {confirmLabel}
            </button>
            <button
              ref={cancelRef}
              type="button"
              data-testid="tombol-batal-konfirmasi"
              disabled={busy}
              onClick={() => {
                if (!busy) onCancel();
              }}
              className="kv-btn kv-btn-secondary w-full px-4"
            >
              {t.common.cancel}
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
