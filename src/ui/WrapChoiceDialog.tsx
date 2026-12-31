import { useEffect, useId, useRef } from "react";
import { KeyRound, LoaderCircle, LockKeyhole } from "lucide-react";
import { motion } from "motion/react";
import { useBackButton } from "../lib/backButton";
import { useI18n } from "../lib/useI18n";
import { useMotionReduced } from "../store/usePrefs";

const SHEET_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export interface WrapChoiceDialogProps {
  localWrapHash?: string;
  cloudWrapHash?: string;
  busy: boolean;
  onChoose(choice: "local" | "cloud"): void;
  onCancel(): void;
}

function shortHash(hash: string): string {
  return hash.length > 12 ? `${hash.slice(0, 12)}…` : hash;
}

export function WrapChoiceDialog({
  localWrapHash,
  cloudWrapHash,
  busy,
  onChoose,
  onCancel,
}: WrapChoiceDialogProps) {
  const { t } = useI18n();
  const reducedMotion = useMotionReduced();
  const titleId = useId();
  const descriptionId = useId();
  const localRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useBackButton(() => {
    if (!busy) onCancel();
  });

  useEffect(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) {
      previousFocusRef.current = active;
    }
    localRef.current?.focus();
    return () => {
      const previous = previousFocusRef.current;
      if (previous && previous.isConnected) {
        previous.focus();
      }
    };
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      if (!busy) onCancel();
    }
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [busy, onCancel]);

  const initial = reducedMotion ? { opacity: 0 } : { opacity: 0, y: 24 };
  const animate = reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 };
  const transition = reducedMotion
    ? { duration: 0.24 }
    : { duration: 0.24, ease: SHEET_EASE };

  return (
    <div className="kv-scrim fixed inset-0 z-[80] flex items-end justify-center overflow-y-auto px-4 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:items-center sm:p-6">
      <motion.div
        initial={initial}
        animate={animate}
        transition={transition}
        className="w-full max-w-[440px]"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={descriptionId}
          aria-busy={busy ? true : undefined}
          data-testid="dialog-pilihan-pembungkus"
          className="kv-panel kv-brackets relative flex max-h-[calc(100dvh-2rem)] flex-col"
        >
          <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-5 sm:p-6">
            <div className="flex items-start gap-3">
              <span className="kv-icon-badge" aria-hidden="true">
                <KeyRound className="size-5" strokeWidth={1.75} />
              </span>
              <div className="flex min-w-0 flex-col gap-1">
                <p className="kv-eyebrow">{t.sync.wrapChoice.eyebrow}</p>
                <h2
                  id={titleId}
                  className="font-display text-xl leading-tight text-kv-aluminium"
                >
                  {t.sync.wrapChoice.title}
                </h2>
                <p
                  id={descriptionId}
                  className="text-sm leading-relaxed text-kv-fog"
                >
                  {t.sync.wrapChoice.description}
                </p>
              </div>
            </div>

            <div className="flex flex-col gap-3 border-t border-kv-line pt-4">
              <div className="flex flex-col gap-1.5">
                <button
                  ref={localRef}
                  type="button"
                  data-testid="tombol-pilih-lokal"
                  onClick={() => {
                    if (!busy) onChoose("local");
                  }}
                  disabled={busy}
                  className="kv-btn kv-btn-primary w-full px-4"
                >
                  {busy ? (
                    <LoaderCircle
                      aria-hidden="true"
                      className="kv-spin size-4"
                    />
                  ) : (
                    <LockKeyhole aria-hidden="true" className="size-4" />
                  )}
                  {t.sync.wrapChoice.local}
                </button>
                {localWrapHash && (
                  <p className="font-mono text-xs leading-relaxed text-kv-fog">
                    {t.sync.wrapChoice.localHash}: {shortHash(localWrapHash)}
                  </p>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <button
                  type="button"
                  data-testid="tombol-pilih-cloud"
                  onClick={() => {
                    if (!busy) onChoose("cloud");
                  }}
                  disabled={busy}
                  className="kv-btn kv-btn-secondary w-full px-4"
                >
                  {t.sync.wrapChoice.cloud}
                </button>
                {cloudWrapHash && (
                  <p className="font-mono text-xs leading-relaxed text-kv-fog">
                    {t.sync.wrapChoice.cloudHash}: {shortHash(cloudWrapHash)}
                  </p>
                )}
              </div>

              <button
                type="button"
                data-testid="tombol-batal-pembungkus"
                onClick={() => {
                  if (!busy) onCancel();
                }}
                disabled={busy}
                className="kv-btn kv-btn-quiet w-full px-4"
              >
                {t.common.cancel}
              </button>
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
