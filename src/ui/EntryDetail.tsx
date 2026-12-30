import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  Calendar,
  Check,
  Copy,
  CreditCard,
  ExternalLink,
  Eye,
  EyeOff,
  History,
  KeyRound,
  Lock,
  Pencil,
  ShieldCheck,
  Star,
  StickyNote,
  Trash2,
  User,
} from "lucide-react";
import { motion } from "motion/react";
import { api, normalizeError, type ApiError } from "../lib/api";
import { useBackButton } from "../lib/backButton";
import { groupCardNumber } from "../lib/card";
import { REVEAL_VISIBLE_MS } from "../lib/constants";
import type { Language } from "../lib/i18n";
import { attemptSecretAction } from "../lib/secretAction";
import { normalizeTag, tagKey } from "../lib/tags";
import type {
  EntryMeta,
  PasswordHistoryItem,
  SecretField,
} from "../lib/types";
import { useCountdown } from "../lib/useCountdown";
import { useI18n } from "../lib/useI18n";
import { useMotionReduced } from "../store/usePrefs";
import { useVault } from "../store/useVault";
import { VerifySheet } from "./VerifySheet";
import { DossierStamp, Fleuron } from "./ornaments";

const COPY_FEEDBACK_MS = 1500;
const PASSWORD_MASK = "••••••••••••";
const SHEET_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

const ALL_SECRET_FIELDS: readonly SecretField[] = [
  "password",
  "notes",
  "cardHolder",
  "cardNumber",
  "cardExpiry",
  "cardSecurityCode",
];

const SECRET_TEST_IDS: Record<SecretField, string> = {
  password: "password",
  notes: "catatan",
  cardHolder: "card-holder",
  cardNumber: "card-number",
  cardExpiry: "card-expiry",
  cardSecurityCode: "card-security-code",
};

type RevealedSecrets = Partial<Record<SecretField, string>>;

interface RevealedTotp {
  entryId: string;
  code: string;
  expiresAt: number;
}

export interface EntryDetailProps {
  entry: EntryMeta;
  onClose: () => void;
  onEdit?: (entry: EntryMeta) => void;
  onDelete?: (entry: EntryMeta) => void;
  onFavoriteChange?: (meta: EntryMeta) => void;
}

function formatHistoryDate(ms: number, language: Language): string {
  const locale = language === "en" ? "en-US" : "id-ID";
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(ms));
}

export function EntryDetail({
  entry,
  onClose,
  onEdit,
  onDelete,
  onFavoriteChange,
}: EntryDetailProps) {
  const { language, t } = useI18n();
  const reducedMotion = useMotionReduced();
  const showToast = useVault((state) => state.showToast);
  const handleLocked = useVault((state) => state.handleLocked);

  const [revealed, setRevealed] = useState<RevealedSecrets>({});
  const [totpReveal, setTotpReveal] = useState<RevealedTotp | null>(null);
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [urlCopied, setUrlCopied] = useState(false);
  const [copiedSecretField, setCopiedSecretField] =
    useState<SecretField | null>(null);
  const [totpCopied, setTotpCopied] = useState(false);
  const [favoriteSaving, setFavoriteSaving] = useState(false);
  const [history, setHistory] = useState<PasswordHistoryItem[] | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);

  const backRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const pendingActionRef = useRef<(() => Promise<void>) | null>(null);
  const revealTimersRef = useRef<Partial<Record<SecretField, number>>>({});
  const copyTimerRef = useRef<number | null>(null);
  const copyUrlTimerRef = useRef<number | null>(null);
  const copySecretTimerRef = useRef<number | null>(null);
  const copyTotpTimerRef = useRef<number | null>(null);
  const busyActionsRef = useRef(0);
  const favoriteSavingRef = useRef(false);
  const currentEntryIdRef = useRef(entry.id);
  const mountedRef = useRef(true);
  const generationRef = useRef(0);
  const totpRequestRef = useRef(0);
  currentEntryIdRef.current = entry.id;

  useBackButton(() => {
    if (verifyOpen || busyActionsRef.current > 0) return;
    onClose();
  });

  function clearTimer(ref: { current: number | null }) {
    if (ref.current !== null) {
      window.clearTimeout(ref.current);
      ref.current = null;
    }
  }

  function clearRevealTimer(field: SecretField) {
    const timer = revealTimersRef.current[field];
    if (timer !== undefined) {
      window.clearTimeout(timer);
      delete revealTimersRef.current[field];
    }
  }

  function clearAllRevealTimers() {
    for (const field of ALL_SECRET_FIELDS) {
      const timer = revealTimersRef.current[field];
      if (timer !== undefined) {
        window.clearTimeout(timer);
      }
    }
    revealTimersRef.current = {};
  }

  function hideField(field: SecretField) {
    clearRevealTimer(field);
    setRevealed((current) => {
      if (!(field in current)) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  function hideTotp() {
    totpRequestRef.current += 1;
    setTotpReveal(null);
  }

  function hideHistory() {
    setHistory(null);
    setHistoryLoading(false);
  }

  function clearCopyFeedback() {
    clearTimer(copyTimerRef);
    setCopied(false);
    clearTimer(copyUrlTimerRef);
    setUrlCopied(false);
    clearTimer(copySecretTimerRef);
    setCopiedSecretField(null);
    clearTimer(copyTotpTimerRef);
    setTotpCopied(false);
  }

  function hideAllSecrets() {
    clearAllRevealTimers();
    setRevealed({});
    hideTotp();
    hideHistory();
    clearCopyFeedback();
  }

  useEffect(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) {
      previousFocusRef.current = active;
    }
    backRef.current?.focus();
    return () => {
      const previous = previousFocusRef.current;
      if (previous && previous.isConnected) {
        previous.focus();
      }
    };
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      pendingActionRef.current = null;
    };
  }, []);

  useEffect(() => {
    clearAllRevealTimers();
    setRevealed({});
    setTotpReveal(null);
    hideHistory();
    setVerifyOpen(false);
    clearCopyFeedback();
    favoriteSavingRef.current = false;
    setFavoriteSaving(false);
    pendingActionRef.current = null;
    return () => {
      generationRef.current += 1;
      pendingActionRef.current = null;
      clearAllRevealTimers();
      clearTimer(copyTimerRef);
      clearTimer(copyUrlTimerRef);
      clearTimer(copySecretTimerRef);
      clearTimer(copyTotpTimerRef);
    };
  }, [entry.id]);

  useEffect(() => {
    function handleVisibilityChange() {
      if (document.visibilityState === "hidden") {
        generationRef.current += 1;
        pendingActionRef.current = null;
        setVerifyOpen(false);
        hideAllSecrets();
      }
    }
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (verifyOpen || busyActionsRef.current > 0) return;
      onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [verifyOpen, onClose]);

  function armRevealTimer(field: SecretField) {
    clearRevealTimer(field);
    revealTimersRef.current[field] = window.setTimeout(() => {
      delete revealTimersRef.current[field];
      setRevealed((current) => {
        if (!(field in current)) return current;
        const next = { ...current };
        delete next[field];
        return next;
      });
    }, REVEAL_VISIBLE_MS);
  }

  function handleSecretError(error: ApiError) {
    if (error.code === "LOCKED") {
      handleLocked();
      return;
    }
    showToast(error.message);
  }

  function requestVerification(action: () => Promise<void>) {
    clearAllRevealTimers();
    setRevealed({});
    hideTotp();
    hideHistory();
    clearTimer(copySecretTimerRef);
    setCopiedSecretField(null);
    clearTimer(copyTotpTimerRef);
    setTotpCopied(false);
    pendingActionRef.current = action;
    setVerifyOpen(true);
  }

  function handleVerifyClose() {
    pendingActionRef.current = null;
    setVerifyOpen(false);
  }

  function isActionCurrent(entryId: string, generation: number) {
    return (
      mountedRef.current &&
      generationRef.current === generation &&
      currentEntryIdRef.current === entryId
    );
  }

  function handleVerified() {
    if (!mountedRef.current) {
      return;
    }
    const action = pendingActionRef.current;
    pendingActionRef.current = null;
    setVerifyOpen(false);
    if (action) {
      void action();
    }
  }

  async function runReveal(field: SecretField) {
    busyActionsRef.current += 1;
    try {
      const entryId = entry.id;
      const generation = generationRef.current;
      const result = await attemptSecretAction(() =>
        api.reveal(entryId, field),
      );
      if (!isActionCurrent(entryId, generation)) {
        return;
      }
      if (result.ok) {
        setRevealed((current) => ({ ...current, [field]: result.value }));
        armRevealTimer(field);
        return;
      }
      if (result.verificationRequired) {
        requestVerification(() => runReveal(field));
        return;
      }
      handleSecretError(result.error);
    } finally {
      busyActionsRef.current -= 1;
    }
  }

  async function runCopySecret(field: SecretField) {
    busyActionsRef.current += 1;
    try {
      const entryId = entry.id;
      const generation = generationRef.current;
      const result = await attemptSecretAction(() =>
        api.copySecret(entryId, field),
      );
      if (!isActionCurrent(entryId, generation)) {
        return;
      }
      if (result.ok) {
        showToast(
          field === "password"
            ? t.entryDetail.passwordCopied
            : t.entry.copiedSecret,
        );
        setCopiedSecretField(field);
        clearTimer(copySecretTimerRef);
        copySecretTimerRef.current = window.setTimeout(() => {
          copySecretTimerRef.current = null;
          setCopiedSecretField(null);
        }, COPY_FEEDBACK_MS);
        return;
      }
      if (result.verificationRequired) {
        requestVerification(() => runCopySecret(field));
        return;
      }
      handleSecretError(result.error);
    } finally {
      busyActionsRef.current -= 1;
    }
  }

  async function runLoadHistory() {
    const entryId = entry.id;
    const generation = generationRef.current;
    busyActionsRef.current += 1;
    setHistoryLoading(true);
    try {
      const result = await attemptSecretAction(() =>
        api.entryHistory(entryId),
      );
      if (!isActionCurrent(entryId, generation)) {
        return;
      }
      if (result.ok) {
        setHistory(
          [...result.value].sort((a, b) => b.replacedAt - a.replacedAt),
        );
        return;
      }
      if (result.verificationRequired) {
        requestVerification(() => runLoadHistory());
        return;
      }
      setHistory(null);
      handleSecretError(result.error);
    } finally {
      if (isActionCurrent(entryId, generation)) {
        setHistoryLoading(false);
      }
      busyActionsRef.current -= 1;
    }
  }

  async function handleOpenSite() {
    busyActionsRef.current += 1;
    const entryId = entry.id;
    const generation = generationRef.current;
    try {
      await api.openSite(entryId);
    } catch (err) {
      if (!isActionCurrent(entryId, generation)) {
        return;
      }
      const normalized = normalizeError(err);
      if (normalized.code === "LOCKED") {
        handleLocked();
        return;
      }
      if (normalized.code === "SITE_OPEN_FAILED") {
        showToast(t.errors.SITE_OPEN_FAILED);
        return;
      }
      showToast(normalized.message);
    } finally {
      busyActionsRef.current -= 1;
    }
  }

  async function handleCopyUsername() {
    busyActionsRef.current += 1;
    const entryId = entry.id;
    const generation = generationRef.current;
    try {
      await api.copyUsername(entryId);
      if (!isActionCurrent(entryId, generation)) {
        return;
      }
      showToast(t.entryDetail.usernameCopied);
      setCopied(true);
      clearTimer(copyTimerRef);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopied(false);
      }, COPY_FEEDBACK_MS);
    } catch (err) {
      if (!isActionCurrent(entryId, generation)) {
        return;
      }
      const normalized = normalizeError(err);
      if (normalized.code === "LOCKED") {
        handleLocked();
        return;
      }
      showToast(normalized.message);
    } finally {
      busyActionsRef.current -= 1;
    }
  }

  async function handleCopyUrl() {
    busyActionsRef.current += 1;
    const entryId = entry.id;
    const generation = generationRef.current;
    try {
      await api.copyUrl(entryId);
      if (!isActionCurrent(entryId, generation)) {
        return;
      }
      showToast(t.entryDetail.urlCopied);
      setUrlCopied(true);
      clearTimer(copyUrlTimerRef);
      copyUrlTimerRef.current = window.setTimeout(() => {
        copyUrlTimerRef.current = null;
        setUrlCopied(false);
      }, COPY_FEEDBACK_MS);
    } catch (err) {
      if (!isActionCurrent(entryId, generation)) {
        return;
      }
      const normalized = normalizeError(err);
      if (normalized.code === "LOCKED") {
        handleLocked();
        return;
      }
      showToast(normalized.message);
    } finally {
      busyActionsRef.current -= 1;
    }
  }

  async function runRevealTotp() {
    const entryId = entry.id;
    const generation = generationRef.current;
    const requestId = ++totpRequestRef.current;
    busyActionsRef.current += 1;
    try {
      const result = await attemptSecretAction(() => api.entryTotp(entryId));
      if (
        !isActionCurrent(entryId, generation) ||
        totpRequestRef.current !== requestId
      ) {
        return;
      }
      if (result.ok) {
        setTotpReveal({
          entryId,
          code: result.value.code,
          expiresAt:
            Date.now() + Math.max(1, result.value.secondsRemaining) * 1000,
        });
        return;
      }
      if (result.verificationRequired) {
        requestVerification(() => runRevealTotp());
        return;
      }
      setTotpReveal(null);
      handleSecretError(result.error);
    } finally {
      busyActionsRef.current -= 1;
    }
  }

  async function runCopyTotp(source?: RevealedTotp) {
    const revealedTotp =
      source ??
      (totpReveal !== null && totpReveal.entryId === entry.id
        ? totpReveal
        : null);
    if (revealedTotp === null) return;
    if (revealedTotp.expiresAt <= Date.now()) {
      if (source !== undefined) void runRevealTotp();
      return;
    }
    busyActionsRef.current += 1;
    try {
      const entryId = entry.id;
      const generation = generationRef.current;
      const result = await attemptSecretAction(() =>
        api.copyGenerated(revealedTotp.code),
      );
      if (!isActionCurrent(entryId, generation)) {
        return;
      }
      if (result.ok) {
        showToast(t.entryDetail.totpCopied);
        setTotpCopied(true);
        clearTimer(copyTotpTimerRef);
        copyTotpTimerRef.current = window.setTimeout(() => {
          copyTotpTimerRef.current = null;
          setTotpCopied(false);
        }, COPY_FEEDBACK_MS);
        return;
      }
      if (result.verificationRequired) {
        requestVerification(() => runCopyTotp(revealedTotp));
        return;
      }
      handleSecretError(result.error);
    } finally {
      busyActionsRef.current -= 1;
    }
  }

  async function handleToggleFavorite() {
    if (favoriteSavingRef.current) return;
    const entryId = entry.id;
    favoriteSavingRef.current = true;
    setFavoriteSaving(true);
    try {
      const meta = await api.setFavorite(entryId, !entry.favorite);
      if (!mountedRef.current || currentEntryIdRef.current !== entryId) {
        return;
      }
      showToast(
        meta.favorite
          ? t.entryDetail.favoriteAdded
          : t.entryDetail.favoriteRemoved,
      );
      onFavoriteChange?.(meta);
    } catch (err) {
      if (!mountedRef.current || currentEntryIdRef.current !== entryId) {
        return;
      }
      const normalized = normalizeError(err);
      if (normalized.code === "LOCKED") {
        handleLocked();
        return;
      }
      showToast(normalized.message);
    } finally {
      if (currentEntryIdRef.current === entryId) {
        favoriteSavingRef.current = false;
        if (mountedRef.current) {
          setFavoriteSaving(false);
        }
      }
    }
  }

  const isLogin = entry.kind === "login";
  const isCard = entry.kind === "card";
  const isNote = entry.kind === "note";
  const entryTags = entry.tags
    .map(normalizeTag)
    .filter((tag) => tag !== "");

  const totpForEntry =
    totpReveal !== null && totpReveal.entryId === entry.id
      ? totpReveal
      : null;
  const totpActive = !verifyOpen && totpForEntry !== null;
  const totpSeconds = useCountdown(
    !verifyOpen && totpForEntry !== null ? totpForEntry.expiresAt : null,
  );
  const totpValue =
    !verifyOpen && totpForEntry !== null && totpSeconds > 0
      ? totpForEntry.code
      : null;
  const showTotp = totpValue !== null;

  useEffect(() => {
    if (!totpActive || totpSeconds > 0) return;
    void runRevealTotp();
  }, [totpActive, totpSeconds, entry.id]);

  function renderSecretSection(options: {
    field: SecretField;
    label: string;
    icon: ReactNode;
    multiline?: boolean;
    format?: (value: string) => string;
  }) {
    const { field, label, icon, multiline = false, format } = options;
    const testId = SECRET_TEST_IDS[field];
    const value = revealed[field];
    const visible = !verifyOpen && value !== undefined;
    const copiedField = copiedSecretField === field;
    const copyAria =
      field === "password"
        ? t.entryDetail.copyPasswordAria
        : t.entry.copySecretAria(label);
    return (
      <section
        key={field}
        aria-label={label}
        className="kv-inset flex flex-col gap-2.5 rounded-[4px] p-3.5"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-medium text-kv-aluminium">
            {icon}
            {label}
          </h3>
          {visible ? (
            <DossierStamp testId={`cap-terlihat-${testId}`}>
              {t.entryDetail.visible}
            </DossierStamp>
          ) : (
            <span className="font-mono text-xs uppercase tracking-[0.14em] text-kv-fog">
              {t.entryDetail.hidden}
            </span>
          )}
        </div>
        {visible ? (
          <output
            data-testid={`nilai-${testId}`}
            className={`kv-fade block break-all rounded-[4px] border border-kv-steel bg-kv-obsidian px-3 py-2.5 font-mono text-sm leading-relaxed ${
              multiline ? "whitespace-pre-wrap text-kv-aluminium" : "text-kv-amber"
            }`}
          >
            {format ? format(value) : value}
          </output>
        ) : (
          <p className="rounded-[4px] border border-kv-line bg-kv-obsidian px-3 py-2.5 font-mono text-sm tracking-[0.18em] text-kv-fog">
            {PASSWORD_MASK}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {visible ? (
            <button
              type="button"
              data-testid={`tombol-sembunyikan-${testId}`}
              onClick={() => hideField(field)}
              className="kv-btn kv-btn-secondary min-h-11 px-3"
            >
              <EyeOff aria-hidden="true" className="size-4" />
              {t.common.hide}
            </button>
          ) : (
            <button
              type="button"
              data-testid={`tombol-tampilkan-${testId}`}
              onClick={() => void runReveal(field)}
              className="kv-btn kv-btn-secondary min-h-11 px-3"
            >
              <Eye aria-hidden="true" className="size-4" />
              {t.common.show}
            </button>
          )}
          <button
            type="button"
            data-testid={`tombol-salin-${testId}`}
            data-copied={copiedField ? "true" : "false"}
            aria-label={copyAria}
            onClick={() => void runCopySecret(field)}
            className="kv-btn kv-btn-quiet min-h-11 px-3"
          >
            {copiedField ? (
              <Check
                key="check"
                aria-hidden="true"
                className="kv-pop size-4 text-kv-amber"
              />
            ) : (
              <Copy key="copy" aria-hidden="true" className="size-4" />
            )}
            {t.common.copy}
          </button>
        </div>
      </section>
    );
  }

  const initial = reducedMotion ? { opacity: 0 } : { opacity: 0, y: 24 };
  const animate = reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 };
  const transition = reducedMotion
    ? { duration: 0.26 }
    : { duration: 0.26, ease: SHEET_EASE };

  return (
    <>
      <motion.div
        initial={initial}
        animate={animate}
        transition={transition}
        className="w-full max-w-[440px] sm:max-w-[460px] lg:h-full lg:w-[480px] lg:max-w-[480px]"
      >
        <section
          data-testid="detail-entri"
          className="kv-panel kv-brackets kv-drawer-shadow relative flex max-h-[calc(100dvh-2rem)] flex-col lg:h-full lg:max-h-none lg:rounded-none lg:border-y-0 lg:border-r-0 lg:border-l"
        >
          <div className="flex min-h-0 flex-col gap-5 overflow-y-auto p-5 sm:p-6 lg:p-7">
          <div className="flex items-center justify-between gap-3">
            <button
              ref={backRef}
              type="button"
              data-testid="tombol-kembali"
              aria-label={t.common.back}
              onClick={onClose}
              className="inline-flex min-h-11 items-center gap-2 rounded-[4px] border border-kv-edge bg-kv-obsidian px-3 py-2 text-sm font-medium text-kv-aluminium transition-colors hover:border-kv-fog hover:text-kv-amber"
            >
              <ArrowLeft aria-hidden="true" className="size-4" />
              {t.common.back}
            </button>
            <span className="flex items-center gap-2 font-mono text-xs uppercase tracking-[0.18em] text-kv-fog">
              <Fleuron className="hidden h-2.5 w-9 shrink-0 text-kv-amber min-[360px]:block" />
              {t.entryDetail.heading}
            </span>
          </div>

          <div className="flex items-start gap-3">
            <span className="kv-icon-badge mt-0.5" aria-hidden="true">
              {isCard ? (
                <CreditCard className="size-5" strokeWidth={1.75} />
              ) : isNote ? (
                <StickyNote className="size-5" strokeWidth={1.75} />
              ) : (
                <KeyRound className="size-5" strokeWidth={1.75} />
              )}
            </span>
            <div className="flex min-w-0 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <p className="kv-eyebrow">{t.entryDetail.eyebrow}</p>
                <span
                  data-testid="lencana-jenis"
                  className="kv-chip border-kv-edge text-kv-aluminium"
                >
                  {t.kinds[entry.kind]}
                </span>
                {entry.favorite && (
                  <span
                    data-testid="lencana-favorit"
                    className="kv-chip border-kv-amber/60 text-kv-amber"
                  >
                    <Star
                      aria-hidden="true"
                      strokeWidth={1.75}
                      className="size-3 fill-current"
                    />
                    {t.entryDetail.favorite}
                  </span>
                )}
              </div>
              <h2 className="break-words font-display text-2xl leading-tight text-kv-aluminium">
                {entry.title}
              </h2>
              {entryTags.length > 0 && (
                <ul
                  aria-label={t.tags.label}
                  className="flex flex-wrap gap-1.5 pt-0.5"
                >
                  {entryTags.map((tag, index) => (
                    <li
                      key={`${tagKey(tag)}-${index}`}
                      data-testid="chip-tag-detail"
                      className="kv-chip border-kv-line text-kv-aluminium"
                    >
                      {tag}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {isLogin && (
            <>
              <div className="flex flex-col gap-1.5">
                <p className="font-mono text-xs uppercase tracking-[0.18em] text-kv-fog">
                  {t.entryDetail.username}
                </p>
                <div className="kv-inset flex items-center justify-between gap-3 rounded-[4px] py-1 pl-3 pr-1">
                  <p className="min-w-0 break-all font-mono text-sm text-kv-aluminium">
                    {entry.username}
                  </p>
                  <button
                    type="button"
                    data-testid="tombol-salin-username-detail"
                    data-copied={copied ? "true" : "false"}
                    aria-label={t.entryDetail.copyUsernameAria}
                    onClick={() => void handleCopyUsername()}
                    className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-[3px] border border-kv-edge bg-kv-graphite px-3 py-2 text-sm font-medium text-kv-aluminium transition-colors hover:border-kv-fog hover:text-kv-amber"
                  >
                    {copied ? (
                      <Check
                        key="check"
                        aria-hidden="true"
                        className="kv-pop size-4 text-kv-amber"
                      />
                    ) : (
                      <Copy key="copy" aria-hidden="true" className="size-4" />
                    )}
                    {t.common.copy}
                  </button>
                </div>
              </div>

              {entry.url !== "" && (
                <div className="flex flex-col gap-1.5">
                  <p className="font-mono text-xs uppercase tracking-[0.18em] text-kv-fog">
                    URL
                  </p>
                  <div className="kv-inset flex items-center justify-between gap-3 rounded-[4px] py-1 pl-3 pr-1">
                    <p
                      data-testid="nilai-url"
                      className="min-w-0 break-all font-mono text-sm text-kv-aluminium"
                    >
                      {entry.url}
                    </p>
                    <button
                      type="button"
                      data-testid="tombol-salin-url-detail"
                      data-copied={urlCopied ? "true" : "false"}
                      aria-label={t.entryDetail.copyUrlAria}
                      onClick={() => void handleCopyUrl()}
                      className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-[3px] border border-kv-edge bg-kv-graphite px-3 py-2 text-sm font-medium text-kv-aluminium transition-colors hover:border-kv-fog hover:text-kv-amber"
                    >
                      {urlCopied ? (
                        <Check
                          key="check"
                          aria-hidden="true"
                          className="kv-pop size-4 text-kv-amber"
                        />
                      ) : (
                        <Copy key="copy" aria-hidden="true" className="size-4" />
                      )}
                      {t.common.copy}
                    </button>
                  </div>
                  <button
                    type="button"
                    data-testid="tombol-buka-situs"
                    onClick={() => void handleOpenSite()}
                    className="kv-btn kv-btn-secondary min-h-11 self-start px-3"
                  >
                    <ExternalLink aria-hidden="true" className="size-4" />
                    {t.entry.openSite}
                  </button>
                </div>
              )}

              {renderSecretSection({
                field: "password",
                label: t.entryDetail.password,
                icon: (
                  <KeyRound
                    aria-hidden="true"
                    strokeWidth={1.75}
                    className="size-4 text-kv-amber"
                  />
                ),
              })}
            </>
          )}

          {isCard && (
            <>
              {renderSecretSection({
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
              {renderSecretSection({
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
              {renderSecretSection({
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
              {renderSecretSection({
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
          )}

          {entry.hasNotes &&
            renderSecretSection({
              field: "notes",
              label: t.entryDetail.notes,
              multiline: true,
              icon: (
                <StickyNote
                  aria-hidden="true"
                  strokeWidth={1.75}
                  className="size-4 text-kv-amber"
                />
              ),
            })}

          {isLogin && entry.hasTotp && (
            <section
              aria-label={t.entryDetail.totp}
              className="kv-inset flex flex-col gap-2.5 rounded-[4px] p-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-medium text-kv-aluminium">
                  <ShieldCheck
                    aria-hidden="true"
                    strokeWidth={1.75}
                    className="size-4 text-kv-amber"
                  />
                  {t.entryDetail.totp}
                </h3>
                {showTotp && (
                  <span
                    data-testid="sisa-totp"
                    className="font-mono text-xs uppercase tracking-[0.14em] text-kv-amber"
                  >
                    {t.entryDetail.totpSeconds(totpSeconds)}
                  </span>
                )}
              </div>
              {showTotp ? (
                <output
                  data-testid="nilai-totp"
                  className="kv-fade block rounded-[4px] border border-kv-steel bg-kv-obsidian px-3 py-2.5 text-center font-mono text-xl tracking-[0.28em] text-kv-amber"
                >
                  {totpValue}
                </output>
              ) : (
                <p className="rounded-[4px] border border-kv-line bg-kv-obsidian px-3 py-2.5 text-center font-mono text-sm tracking-[0.28em] text-kv-fog">
                  {"•".repeat(6)}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {showTotp ? (
                  <>
                    <button
                      type="button"
                      data-testid="tombol-sembunyikan-totp"
                      onClick={hideTotp}
                      className="kv-btn kv-btn-secondary min-h-11 px-3"
                    >
                      <EyeOff aria-hidden="true" className="size-4" />
                      {t.common.hide}
                    </button>
                    <button
                      type="button"
                      data-testid="tombol-salin-totp"
                      data-copied={totpCopied ? "true" : "false"}
                      aria-label={t.entryDetail.totpCopyAria}
                      onClick={() => void runCopyTotp()}
                      className="kv-btn kv-btn-quiet min-h-11 px-3"
                    >
                      {totpCopied ? (
                        <Check
                          key="check"
                          aria-hidden="true"
                          className="kv-pop size-4 text-kv-amber"
                        />
                      ) : (
                        <Copy key="copy" aria-hidden="true" className="size-4" />
                      )}
                      {t.common.copy}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    data-testid="tombol-tampilkan-totp"
                    onClick={() => void runRevealTotp()}
                    className="kv-btn kv-btn-secondary min-h-11 px-3"
                  >
                    <Eye aria-hidden="true" className="size-4" />
                    {t.entryDetail.totpShow}
                  </button>
                )}
              </div>
            </section>
          )}

          {isLogin && entry.historyCount > 0 && (
            <section
              aria-label={t.entry.passwordHistory}
              data-testid="bagian-riwayat"
              className="kv-inset flex flex-col gap-2.5 rounded-[4px] p-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-medium text-kv-aluminium">
                  <History
                    aria-hidden="true"
                    strokeWidth={1.75}
                    className="size-4 text-kv-amber"
                  />
                  {t.entry.passwordHistory}
                </h3>
              </div>
              {history === null ? (
                <button
                  type="button"
                  data-testid="tombol-tampilkan-riwayat"
                  disabled={historyLoading}
                  onClick={() => void runLoadHistory()}
                  className="kv-btn kv-btn-secondary min-h-11 self-start px-3"
                >
                  <History aria-hidden="true" className="size-4" />
                  {historyLoading
                    ? t.entry.historyLoading
                    : t.entry.showHistory}
                </button>
              ) : (
                <>
                  {history.length === 0 ? (
                    <p className="rounded-[4px] border border-kv-line bg-kv-obsidian px-3 py-2.5 text-sm text-kv-fog">
                      {t.entry.historyEmpty}
                    </p>
                  ) : (
                    <ol
                      data-testid="daftar-riwayat"
                      className="flex flex-col gap-2"
                    >
                      {history.map((item, index) => (
                        <li
                          key={`${item.replacedAt}-${index}`}
                          data-testid="item-riwayat"
                          className="flex flex-col gap-1 rounded-[4px] border border-kv-line bg-kv-obsidian px-3 py-2"
                        >
                          <span className="break-all font-mono text-sm text-kv-aluminium">
                            {item.password}
                          </span>
                          <time
                            dateTime={new Date(item.replacedAt).toISOString()}
                            className="font-mono text-xs text-kv-fog"
                          >
                            {formatHistoryDate(item.replacedAt, language)}
                          </time>
                        </li>
                      ))}
                    </ol>
                  )}
                  <button
                    type="button"
                    data-testid="tombol-sembunyikan-riwayat"
                    onClick={hideHistory}
                    className="kv-btn kv-btn-quiet min-h-11 self-start px-3"
                  >
                    <EyeOff aria-hidden="true" className="size-4" />
                    {t.entry.hideHistory}
                  </button>
                </>
              )}
            </section>
          )}

          {(onEdit || onDelete || onFavoriteChange) && (
            <div className="flex flex-wrap items-center gap-2 border-t border-kv-line pt-4">
              {onFavoriteChange && (
                <button
                  type="button"
                  data-testid="tombol-favorit-detail"
                  aria-pressed={entry.favorite}
                  aria-busy={favoriteSaving ? true : undefined}
                  disabled={favoriteSaving}
                  onClick={() => void handleToggleFavorite()}
                  className={`kv-btn kv-btn-secondary min-h-11 flex-1 px-4 sm:flex-none ${
                    entry.favorite
                      ? "border-kv-amber/60 text-kv-amber hover:border-kv-amber hover:text-kv-amber"
                      : ""
                  }`}
                >
                  <Star
                    aria-hidden="true"
                    strokeWidth={1.75}
                    className={`size-4 ${entry.favorite ? "fill-current" : ""}`}
                  />
                  {entry.favorite
                    ? t.entryDetail.favoriteRemove
                    : t.entryDetail.favoriteAdd}
                </button>
              )}
              {onEdit && (
                <button
                  type="button"
                  data-testid="tombol-ubah"
                  onClick={() => onEdit?.(entry)}
                  className="kv-btn kv-btn-secondary min-h-11 flex-1 px-4 sm:flex-none"
                >
                  <Pencil aria-hidden="true" className="size-4" />
                  {t.common.edit}
                </button>
              )}
              {onDelete && (
                <button
                  type="button"
                  data-testid="tombol-hapus"
                  onClick={() => onDelete?.(entry)}
                  className="kv-btn kv-btn-danger min-h-11 px-4"
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                  {t.common.delete}
                </button>
              )}
            </div>
          )}
          </div>
        </section>
      </motion.div>

      {verifyOpen && (
        <VerifySheet
          entryId={entry.id}
          onClose={handleVerifyClose}
          onVerified={handleVerified}
        />
      )}
    </>
  );
}
