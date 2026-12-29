import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Pencil,
  ShieldCheck,
  Star,
  StickyNote,
  Trash2,
} from "lucide-react";
import { motion } from "motion/react";
import { api, normalizeError, type ApiError } from "../lib/api";
import { useBackButton } from "../lib/backButton";
import { REVEAL_VISIBLE_MS } from "../lib/constants";
import { attemptSecretAction } from "../lib/secretAction";
import type { EntryMeta, SecretField } from "../lib/types";
import { useCountdown } from "../lib/useCountdown";
import { useI18n } from "../lib/useI18n";
import { useMotionReduced } from "../store/usePrefs";
import { useVault } from "../store/useVault";
import { VerifySheet } from "./VerifySheet";

const COPY_FEEDBACK_MS = 1500;
const PASSWORD_MASK = "••••••••••••";
const SHEET_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

interface RevealedSecret {
  entryId: string;
  value: string;
}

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

export function EntryDetail({
  entry,
  onClose,
  onEdit,
  onDelete,
  onFavoriteChange,
}: EntryDetailProps) {
  const { t } = useI18n();
  const reducedMotion = useMotionReduced();
  const showToast = useVault((state) => state.showToast);
  const handleLocked = useVault((state) => state.handleLocked);

  const [passwordReveal, setPasswordReveal] = useState<RevealedSecret | null>(
    null,
  );
  const [notesReveal, setNotesReveal] = useState<RevealedSecret | null>(null);
  const [totpReveal, setTotpReveal] = useState<RevealedTotp | null>(null);
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [urlCopied, setUrlCopied] = useState(false);
  const [passwordCopied, setPasswordCopied] = useState(false);
  const [totpCopied, setTotpCopied] = useState(false);
  const [favoriteSaving, setFavoriteSaving] = useState(false);

  const backRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const pendingActionRef = useRef<(() => Promise<void>) | null>(null);
  const passwordTimerRef = useRef<number | null>(null);
  const notesTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const copyUrlTimerRef = useRef<number | null>(null);
  const copyPasswordTimerRef = useRef<number | null>(null);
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

  function hideField(field: SecretField) {
    if (field === "password") {
      clearTimer(passwordTimerRef);
      setPasswordReveal(null);
    } else {
      clearTimer(notesTimerRef);
      setNotesReveal(null);
    }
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
    setPasswordReveal(null);
    setNotesReveal(null);
    setTotpReveal(null);
    setVerifyOpen(false);
    setCopied(false);
    setUrlCopied(false);
    setPasswordCopied(false);
    setTotpCopied(false);
    favoriteSavingRef.current = false;
    setFavoriteSaving(false);
    pendingActionRef.current = null;
    clearTimer(passwordTimerRef);
    clearTimer(notesTimerRef);
    clearTimer(copyTimerRef);
    clearTimer(copyUrlTimerRef);
    clearTimer(copyPasswordTimerRef);
    clearTimer(copyTotpTimerRef);
    return () => {
      generationRef.current += 1;
      pendingActionRef.current = null;
      clearTimer(passwordTimerRef);
      clearTimer(notesTimerRef);
      clearTimer(copyTimerRef);
      clearTimer(copyUrlTimerRef);
      clearTimer(copyPasswordTimerRef);
      clearTimer(copyTotpTimerRef);
    };
  }, [entry.id]);

  useEffect(() => {
    function handleVisibilityChange() {
      if (document.visibilityState === "hidden") {
        generationRef.current += 1;
        hideField("password");
        hideField("notes");
        setTotpReveal(null);
        pendingActionRef.current = null;
        setVerifyOpen(false);
        clearTimer(copyPasswordTimerRef);
        setPasswordCopied(false);
        clearTimer(copyTotpTimerRef);
        setTotpCopied(false);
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
    const timerRef = field === "password" ? passwordTimerRef : notesTimerRef;
    clearTimer(timerRef);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      if (field === "password") {
        setPasswordReveal(null);
      } else {
        setNotesReveal(null);
      }
    }, REVEAL_VISIBLE_MS);
  }

  function handleSecretError(error: ApiError) {
    if (error.code === "LOCKED") {
      handleLocked();
      return;
    }
    showToast(error.message);
  }

  function hideTotp() {
    totpRequestRef.current += 1;
    setTotpReveal(null);
  }

  function requestVerification(action: () => Promise<void>) {
    hideTotp();
    hideField("password");
    hideField("notes");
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
        const revealed = { entryId, value: result.value };
        if (field === "password") {
          setPasswordReveal(revealed);
        } else {
          setNotesReveal(revealed);
        }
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

  async function runCopyPassword() {
    busyActionsRef.current += 1;
    try {
      const entryId = entry.id;
      const generation = generationRef.current;
      const result = await attemptSecretAction(() => api.copyPassword(entryId));
      if (!isActionCurrent(entryId, generation)) {
        return;
      }
      if (result.ok) {
        showToast(t.entryDetail.passwordCopied);
        setPasswordCopied(true);
        clearTimer(copyPasswordTimerRef);
        copyPasswordTimerRef.current = window.setTimeout(() => {
          copyPasswordTimerRef.current = null;
          setPasswordCopied(false);
        }, COPY_FEEDBACK_MS);
        return;
      }
      if (result.verificationRequired) {
        requestVerification(() => runCopyPassword());
        return;
      }
      handleSecretError(result.error);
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
    const revealed =
      source ??
      (totpReveal !== null && totpReveal.entryId === entry.id
        ? totpReveal
        : null);
    if (revealed === null) return;
    if (revealed.expiresAt <= Date.now()) {
      if (source !== undefined) void runRevealTotp();
      return;
    }
    busyActionsRef.current += 1;
    try {
      const entryId = entry.id;
      const generation = generationRef.current;
      const result = await attemptSecretAction(() =>
        api.copyGenerated(revealed.code),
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
        requestVerification(() => runCopyTotp(revealed));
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

  const passwordValue =
    passwordReveal && passwordReveal.entryId === entry.id
      ? passwordReveal.value
      : null;
  const notesValue =
    notesReveal && notesReveal.entryId === entry.id ? notesReveal.value : null;
  const totpForEntry =
    totpReveal !== null && totpReveal.entryId === entry.id
      ? totpReveal
      : null;
  const showPassword = !verifyOpen && passwordValue !== null;
  const showNotes = !verifyOpen && notesValue !== null;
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
          className="kv-panel kv-brackets kv-drawer-shadow relative flex max-h-[calc(100dvh-2rem)] flex-col gap-5 overflow-y-auto p-5 sm:p-6 lg:h-full lg:max-h-none lg:rounded-none lg:border-y-0 lg:border-r-0 lg:border-l lg:p-7"
        >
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
            <span className="font-mono text-xs uppercase tracking-[0.18em] text-kv-fog">
              {t.entryDetail.heading}
            </span>
          </div>

          <div className="flex items-start gap-3">
            <span className="kv-icon-badge mt-0.5" aria-hidden="true">
              <KeyRound className="size-5" strokeWidth={1.75} />
            </span>
            <div className="flex min-w-0 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <p className="kv-eyebrow">{t.entryDetail.eyebrow}</p>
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
            </div>
          </div>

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
            </div>
          )}

          <section
            aria-label={t.entryDetail.password}
            className="kv-inset flex flex-col gap-2.5 rounded-[4px] p-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-sm font-medium text-kv-aluminium">
                <KeyRound
                  aria-hidden="true"
                  strokeWidth={1.75}
                  className="size-4 text-kv-amber"
                />
                {t.entryDetail.password}
              </h3>
              <span className="font-mono text-xs uppercase tracking-[0.14em] text-kv-fog">
                {showPassword
                  ? t.entryDetail.visible
                  : t.entryDetail.hidden}
              </span>
            </div>
            {showPassword ? (
              <output
                data-testid="nilai-password"
                className="kv-fade block break-all rounded-[4px] border border-kv-steel bg-kv-obsidian px-3 py-2.5 font-mono text-sm leading-relaxed text-kv-amber"
              >
                {passwordValue}
              </output>
            ) : (
              <p className="rounded-[4px] border border-kv-line bg-kv-obsidian px-3 py-2.5 font-mono text-sm tracking-[0.18em] text-kv-fog">
                {PASSWORD_MASK}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {showPassword ? (
                <button
                  type="button"
                  data-testid="tombol-sembunyikan-password"
                  onClick={() => hideField("password")}
                  className="kv-btn kv-btn-secondary min-h-11 px-3"
                >
                  <EyeOff aria-hidden="true" className="size-4" />
                  {t.common.hide}
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="tombol-tampilkan-password"
                  onClick={() => void runReveal("password")}
                  className="kv-btn kv-btn-secondary min-h-11 px-3"
                >
                  <Eye aria-hidden="true" className="size-4" />
                  {t.common.show}
                </button>
              )}
              <button
                type="button"
                data-testid="tombol-salin-password"
                data-copied={passwordCopied ? "true" : "false"}
                aria-label={t.entryDetail.copyPasswordAria}
                onClick={() => void runCopyPassword()}
                className="kv-btn kv-btn-quiet min-h-11 px-3"
              >
                {passwordCopied ? (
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

          {entry.hasNotes && (
            <section
              aria-label={t.entryDetail.notes}
              className="kv-inset flex flex-col gap-2.5 rounded-[4px] p-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-medium text-kv-aluminium">
                  <StickyNote
                    aria-hidden="true"
                    strokeWidth={1.75}
                    className="size-4 text-kv-amber"
                  />
                  {t.entryDetail.notes}
                </h3>
                <span className="font-mono text-xs uppercase tracking-[0.14em] text-kv-fog">
                  {showNotes ? t.entryDetail.visible : t.entryDetail.hidden}
                </span>
              </div>
              {showNotes ? (
                <output
                  data-testid="nilai-catatan"
                  className="kv-fade block whitespace-pre-wrap break-all rounded-[4px] border border-kv-steel bg-kv-obsidian px-3 py-2.5 font-mono text-sm leading-relaxed text-kv-aluminium"
                >
                  {notesValue}
                </output>
              ) : (
                <p className="rounded-[4px] border border-kv-line bg-kv-obsidian px-3 py-2.5 font-mono text-sm tracking-[0.18em] text-kv-fog">
                  {PASSWORD_MASK}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {showNotes ? (
                  <button
                    type="button"
                    data-testid="tombol-sembunyikan-catatan"
                    onClick={() => hideField("notes")}
                    className="kv-btn kv-btn-secondary min-h-11 px-3"
                  >
                    <EyeOff aria-hidden="true" className="size-4" />
                    {t.common.hide}
                  </button>
                ) : (
                  <button
                    type="button"
                    data-testid="tombol-tampilkan-catatan"
                    onClick={() => void runReveal("notes")}
                    className="kv-btn kv-btn-secondary min-h-11 px-3"
                  >
                    <Eye aria-hidden="true" className="size-4" />
                    {t.common.show}
                  </button>
                )}
              </div>
            </section>
          )}

          {entry.hasTotp && (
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
