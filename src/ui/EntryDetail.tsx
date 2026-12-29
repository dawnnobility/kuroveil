import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, Copy } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { api, normalizeError, type ApiError } from "../lib/api";
import { REVEAL_VISIBLE_MS } from "../lib/constants";
import { attemptSecretAction } from "../lib/secretAction";
import type { EntryMeta, SecretField } from "../lib/types";
import { useVault } from "../store/useVault";
import { VerifySheet } from "./VerifySheet";

const COPY_FEEDBACK_MS = 1500;
const PASSWORD_MASK = "••••••••••••";
const SHEET_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

interface RevealedSecret {
  entryId: string;
  value: string;
}

export interface EntryDetailProps {
  entry: EntryMeta;
  onClose: () => void;
  onEdit?: (entry: EntryMeta) => void;
  onDelete?: (entry: EntryMeta) => void;
}

export function EntryDetail({
  entry,
  onClose,
  onEdit,
  onDelete,
}: EntryDetailProps) {
  const reducedMotion = useReducedMotion();
  const showToast = useVault((state) => state.showToast);
  const handleLocked = useVault((state) => state.handleLocked);

  const [passwordReveal, setPasswordReveal] = useState<RevealedSecret | null>(
    null,
  );
  const [notesReveal, setNotesReveal] = useState<RevealedSecret | null>(null);
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [passwordCopied, setPasswordCopied] = useState(false);

  const backRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const pendingActionRef = useRef<(() => Promise<void>) | null>(null);
  const passwordTimerRef = useRef<number | null>(null);
  const notesTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const copyPasswordTimerRef = useRef<number | null>(null);
  const busyActionsRef = useRef(0);
  const currentEntryIdRef = useRef(entry.id);
  const mountedRef = useRef(true);
  const generationRef = useRef(0);
  currentEntryIdRef.current = entry.id;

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
    setVerifyOpen(false);
    setCopied(false);
    setPasswordCopied(false);
    pendingActionRef.current = null;
    clearTimer(passwordTimerRef);
    clearTimer(notesTimerRef);
    clearTimer(copyTimerRef);
    clearTimer(copyPasswordTimerRef);
    return () => {
      generationRef.current += 1;
      pendingActionRef.current = null;
      clearTimer(passwordTimerRef);
      clearTimer(notesTimerRef);
      clearTimer(copyTimerRef);
      clearTimer(copyPasswordTimerRef);
    };
  }, [entry.id]);

  useEffect(() => {
    function handleVisibilityChange() {
      if (document.visibilityState === "hidden") {
        generationRef.current += 1;
        hideField("password");
        hideField("notes");
        pendingActionRef.current = null;
        setVerifyOpen(false);
        clearTimer(copyPasswordTimerRef);
        setPasswordCopied(false);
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

  function requestVerification(action: () => Promise<void>) {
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
        showToast(
          "Kata sandi disalin. Papan klip dikosongkan dalam 20 detik.",
        );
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
      showToast("Nama pengguna disalin");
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

  const passwordValue =
    passwordReveal && passwordReveal.entryId === entry.id
      ? passwordReveal.value
      : null;
  const notesValue =
    notesReveal && notesReveal.entryId === entry.id ? notesReveal.value : null;
  const showPassword = !verifyOpen && passwordValue !== null;
  const showNotes = !verifyOpen && notesValue !== null;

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
        className="w-full max-w-[440px]"
      >
        <section
          data-testid="detail-entri"
          className="flex max-h-[calc(100dvh-2rem)] flex-col gap-4 overflow-y-auto rounded-[2px] border border-kv-steel bg-kv-graphite p-4"
        >
          <div className="flex items-center">
            <button
              ref={backRef}
              type="button"
              data-testid="tombol-kembali"
              aria-label="Kembali"
              onClick={onClose}
              className="inline-flex min-h-11 items-center gap-2 rounded-[2px] border border-kv-steel bg-kv-obsidian px-3 py-2 text-sm font-medium text-kv-amber transition-colors hover:border-kv-fog"
            >
              <ArrowLeft aria-hidden="true" className="size-4" />
              Kembali
            </button>
          </div>

          <h2 className="font-display text-2xl leading-tight text-kv-aluminium">
            {entry.title}
          </h2>

          <div className="flex flex-col gap-1.5">
            <p className="text-xs uppercase tracking-[0.2em] text-kv-fog">
              Nama pengguna
            </p>
            <div className="flex items-center justify-between gap-3">
              <p className="min-w-0 break-all font-mono text-sm text-kv-aluminium">
                {entry.username}
              </p>
              <button
                type="button"
                data-testid="tombol-salin-username-detail"
                data-copied={copied ? "true" : "false"}
                aria-label="Salin nama pengguna"
                onClick={() => void handleCopyUsername()}
                className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-[2px] border border-kv-steel bg-kv-obsidian px-3 py-2 text-sm font-medium text-kv-fog transition-colors hover:text-kv-amber"
              >
                {copied ? (
                  <Check aria-hidden="true" className="size-4 text-kv-amber" />
                ) : (
                  <Copy aria-hidden="true" className="size-4" />
                )}
                Salin
              </button>
            </div>
          </div>

          <section
            aria-label="Kata sandi"
            className="flex flex-col gap-2 rounded-[2px] border border-kv-steel bg-kv-obsidian/60 p-3"
          >
            <h3 className="text-sm font-medium text-kv-aluminium">Kata sandi</h3>
            {showPassword ? (
              <output
                data-testid="nilai-password"
                className="block break-all rounded-[2px] bg-kv-obsidian px-3 py-2 font-mono text-sm text-kv-aluminium"
              >
                {passwordValue}
              </output>
            ) : (
              <p className="rounded-[2px] bg-kv-obsidian px-3 py-2 font-mono text-sm text-kv-fog">
                {PASSWORD_MASK}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {showPassword ? (
                <button
                  type="button"
                  data-testid="tombol-sembunyikan-password"
                  onClick={() => hideField("password")}
                  className="inline-flex min-h-11 items-center justify-center rounded-[2px] border border-kv-steel bg-kv-graphite px-3 py-2 text-sm font-medium text-kv-amber transition-colors hover:border-kv-fog"
                >
                  Sembunyikan
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="tombol-tampilkan-password"
                  onClick={() => void runReveal("password")}
                  className="inline-flex min-h-11 items-center justify-center rounded-[2px] border border-kv-steel bg-kv-graphite px-3 py-2 text-sm font-medium text-kv-amber transition-colors hover:border-kv-fog"
                >
                  Tampilkan
                </button>
              )}
              <button
                type="button"
                data-testid="tombol-salin-password"
                data-copied={passwordCopied ? "true" : "false"}
                aria-label="Salin kata sandi"
                onClick={() => void runCopyPassword()}
                className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-[2px] border border-kv-steel bg-kv-graphite px-3 py-2 text-sm font-medium text-kv-fog transition-colors hover:text-kv-amber"
              >
                {passwordCopied ? (
                  <Check aria-hidden="true" className="size-4 text-kv-amber" />
                ) : (
                  <Copy aria-hidden="true" className="size-4" />
                )}
                Salin
              </button>
            </div>
          </section>

          {entry.hasNotes && (
            <section
              aria-label="Catatan"
              className="flex flex-col gap-2 rounded-[2px] border border-kv-steel bg-kv-obsidian/60 p-3"
            >
              <h3 className="text-sm font-medium text-kv-aluminium">Catatan</h3>
              {showNotes ? (
                <output
                  data-testid="nilai-catatan"
                  className="block whitespace-pre-wrap break-all rounded-[2px] bg-kv-obsidian px-3 py-2 font-mono text-sm text-kv-aluminium"
                >
                  {notesValue}
                </output>
              ) : (
                <p className="rounded-[2px] bg-kv-obsidian px-3 py-2 font-mono text-sm text-kv-fog">
                  {PASSWORD_MASK}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {showNotes ? (
                  <button
                    type="button"
                    data-testid="tombol-sembunyikan-catatan"
                    onClick={() => hideField("notes")}
                    className="inline-flex min-h-11 items-center justify-center rounded-[2px] border border-kv-steel bg-kv-graphite px-3 py-2 text-sm font-medium text-kv-amber transition-colors hover:border-kv-fog"
                  >
                    Sembunyikan
                  </button>
                ) : (
                  <button
                    type="button"
                    data-testid="tombol-tampilkan-catatan"
                    onClick={() => void runReveal("notes")}
                    className="inline-flex min-h-11 items-center justify-center rounded-[2px] border border-kv-steel bg-kv-graphite px-3 py-2 text-sm font-medium text-kv-amber transition-colors hover:border-kv-fog"
                  >
                    Tampilkan
                  </button>
                )}
              </div>
            </section>
          )}

          {(onEdit || onDelete) && (
            <div className="flex flex-wrap items-center gap-2">
              {onEdit && (
                <button
                  type="button"
                  data-testid="tombol-ubah"
                  onClick={() => onEdit?.(entry)}
                  className="inline-flex min-h-11 items-center justify-center rounded-[2px] border border-kv-steel bg-kv-obsidian px-4 py-2 text-sm font-medium text-kv-amber transition-colors hover:border-kv-fog"
                >
                  Ubah
                </button>
              )}
              {onDelete && (
                <button
                  type="button"
                  data-testid="tombol-hapus"
                  onClick={() => onDelete?.(entry)}
                  className="inline-flex min-h-11 items-center justify-center rounded-[2px] border border-kv-alert bg-kv-obsidian px-4 py-2 text-sm font-medium text-kv-alert transition-colors hover:bg-kv-graphite"
                >
                  Hapus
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
