import { useEffect, useId, useRef, useState } from "react";
import {
  ChevronRight,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  TriangleAlert,
  X,
} from "lucide-react";
import { motion } from "motion/react";
import { api, normalizeError } from "../lib/api";
import { useBackButton } from "../lib/backButton";
import { translate } from "../lib/i18n";
import type { HealthIssue, HealthReport } from "../lib/types";
import { useI18n } from "../lib/useI18n";
import { useMotionReduced } from "../store/usePrefs";
import { useVault } from "../store/useVault";
import { DossierStamp } from "./ornaments";

const SHEET_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export interface HealthCheckDialogProps {
  onClose(): void;
  onOpenEntry?: (id: string) => void;
}

export function HealthCheckDialog({
  onClose,
  onOpenEntry,
}: HealthCheckDialogProps) {
  const { language, t } = useI18n();
  const reducedMotion = useMotionReduced();
  const handleLocked = useVault((state) => state.handleLocked);

  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const mountedRef = useRef(true);

  const [report, setReport] = useState<HealthReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useBackButton(onClose);

  useEffect(() => {
    mountedRef.current = true;
    const active = document.activeElement;
    if (active instanceof HTMLElement) {
      previousFocusRef.current = active;
    }
    closeRef.current?.focus();
    void load();
    return () => {
      mountedRef.current = false;
      const previous = previousFocusRef.current;
      if (previous && previous.isConnected) {
        previous.focus();
      }
    };
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const result = await api.healthReport();
      if (!mountedRef.current) return;
      setReport(result);
      setLoading(false);
    } catch (err) {
      if (!mountedRef.current) return;
      setLoading(false);
      const normalized = normalizeError(err);
      if (normalized.code === "LOCKED") {
        handleLocked();
        onClose();
        return;
      }
      setError(normalized.message);
    }
  }

  const allSections: Array<{
    key: "weak" | "reused" | "stale" | "no2fa";
    title: string;
    hint: string;
    issues: HealthIssue[];
  }> = report
    ? [
        {
          key: "weak",
          title: t.health.weakTitle,
          hint: t.health.weakHint,
          issues: report.weak,
        },
        {
          key: "reused",
          title: t.health.reusedTitle,
          hint: t.health.reusedHint,
          issues: report.reused,
        },
        {
          key: "stale",
          title: t.health.staleTitle,
          hint: t.health.staleHint,
          issues: report.stale,
        },
        {
          key: "no2fa",
          title: t.health.no2faTitle,
          hint: t.health.no2faHint,
          issues: report.no2fa,
        },
      ]
    : [];
  const sections = allSections.filter(
    (section) => section.issues.length > 0,
  );

  const initial = reducedMotion ? { opacity: 0 } : { opacity: 0, y: 24 };
  const animate = reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 };
  const transition = reducedMotion
    ? { duration: 0.24 }
    : { duration: 0.24, ease: SHEET_EASE };

  return (
    <div className="kv-scrim fixed inset-0 z-[60] flex items-end justify-center overflow-y-auto px-4 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:items-center sm:p-6">
      <motion.div
        initial={initial}
        animate={animate}
        transition={transition}
        className="w-full max-w-[480px]"
      >
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          data-testid="dialog-buku-periksa"
          className="kv-panel kv-brackets relative flex max-h-[calc(100dvh-2rem)] flex-col"
        >
          <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <span className="kv-icon-badge" aria-hidden="true">
                <ShieldCheck className="size-5" strokeWidth={1.75} />
              </span>
              <div className="flex min-w-0 flex-col gap-1">
                <p className="kv-eyebrow">{t.health.eyebrow}</p>
                <h2
                  id={titleId}
                  className="font-display text-2xl leading-tight text-kv-aluminium"
                >
                  {t.health.title}
                </h2>
                <p className="text-sm leading-relaxed text-kv-fog">
                  {t.health.description}
                </p>
              </div>
            </div>
            <button
              ref={closeRef}
              type="button"
              aria-label={t.health.close}
              data-testid="tombol-tutup-buku-periksa"
              onClick={onClose}
              className="kv-icon-btn"
            >
              <X aria-hidden="true" className="size-4" />
            </button>
          </div>

          {loading && (
            <p
              role="status"
              className="flex items-center gap-2.5 rounded-[4px] border border-kv-line bg-kv-graphite/60 px-4 py-3 text-sm text-kv-fog"
            >
              <LoaderCircle
                aria-hidden="true"
                className="kv-spin size-4 shrink-0 text-kv-amber"
              />
              {t.health.loading}
            </p>
          )}

          {error !== null && (
            <div className="flex flex-col items-start gap-2.5 rounded-[4px] border border-kv-alert/50 bg-kv-obsidian px-3 py-2.5">
              <p
                role="alert"
                className="flex items-start gap-2 text-sm text-kv-alert"
              >
                <TriangleAlert
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0"
                />
                <span>{translate(error, language)}</span>
              </p>
              <button
                type="button"
                onClick={() => void load()}
                className="kv-btn kv-btn-secondary min-h-11 px-3"
              >
                <RefreshCw aria-hidden="true" className="size-4" />
                {t.common.retry}
              </button>
            </div>
          )}

          {report !== null && !loading && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p
                  data-testid="ringkasan-periksa"
                  className="font-mono text-xs uppercase tracking-[0.14em] text-kv-fog"
                >
                  {t.health.total(report.total)}
                </p>
                <DossierStamp testId="cap-periksa">
                  {t.ornaments.localAudit}
                </DossierStamp>
              </div>
              <p
                data-testid="catatan-periksa"
                className="text-xs leading-relaxed text-kv-fog"
              >
                {t.health.loginOnlyNote}
              </p>

              {report.total === 0 ? (
                <p
                  data-testid="periksa-kosong"
                  className="rounded-[4px] border border-kv-line bg-kv-obsidian px-3 py-3 text-sm text-kv-fog"
                >
                  {t.health.empty}
                </p>
              ) : sections.length === 0 ? (
                <p
                  data-testid="periksa-aman"
                  className="flex items-center gap-2.5 rounded-[4px] border border-kv-amber/40 bg-kv-amber/10 px-3 py-3 text-sm text-kv-aluminium"
                >
                  <ShieldCheck
                    aria-hidden="true"
                    strokeWidth={1.75}
                    className="size-4 shrink-0 text-kv-amber"
                  />
                  {t.health.allGood}
                </p>
              ) : (
                sections.map((section) => (
                  <section
                    key={section.key}
                    data-testid={`temuan-${section.key}`}
                    className="kv-inset flex flex-col gap-2 rounded-[4px] p-3"
                  >
                    <div className="flex flex-col gap-0.5">
                      <h3 className="text-sm font-medium text-kv-aluminium">
                        {section.title}
                      </h3>
                      <p className="text-xs text-kv-fog">{section.hint}</p>
                    </div>
                    <ul className="flex flex-col gap-1.5">
                      {section.issues.map((issue) => (
                        <li key={issue.id}>
                          {onOpenEntry ? (
                            <button
                              type="button"
                              data-testid={`buka-entri-${issue.id}`}
                              aria-label={t.health.openEntry(issue.title)}
                              onClick={() => onOpenEntry(issue.id)}
                              className="flex min-h-11 w-full items-center justify-between gap-2 rounded-[3px] border border-kv-edge bg-kv-obsidian px-3 py-2 text-left text-sm text-kv-aluminium transition-colors hover:border-kv-fog hover:text-kv-amber"
                            >
                              <span className="min-w-0 break-words">
                                {issue.title}
                              </span>
                              <ChevronRight
                                aria-hidden="true"
                                className="size-4 shrink-0 text-kv-fog"
                              />
                            </button>
                          ) : (
                            <p className="rounded-[3px] border border-kv-edge bg-kv-obsidian px-3 py-2 text-sm text-kv-aluminium">
                              {issue.title}
                            </p>
                          )}
                        </li>
                      ))}
                    </ul>
                  </section>
                ))
              )}
            </>
          )}
          </div>
        </section>
      </motion.div>
    </div>
  );
}
