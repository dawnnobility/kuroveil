import { useEffect, useRef, useState } from "react";
import { Check, Copy, Link2, ShieldCheck, Star, StickyNote } from "lucide-react";
import { api, normalizeError } from "../lib/api";
import { normalizeTag, tagKey } from "../lib/tags";
import type { EntryMeta } from "../lib/types";
import { useI18n } from "../lib/useI18n";
import { useVault } from "../store/useVault";

const COPY_FEEDBACK_MS = 1500;

type CopyKind = "username" | "url";

export interface EntryCardProps {
  entry: EntryMeta;
  index: number;
  onOpen: (id: string) => void;
}

function urlLabel(url: string): string {
  try {
    const host = new URL(url).hostname.replace(/^www\./i, "");
    return host === "" ? url : host;
  } catch {
    return url;
  }
}

export function EntryCard({ entry, index, onOpen }: EntryCardProps) {
  const { t } = useI18n();
  const showToast = useVault((state) => state.showToast);
  const handleLocked = useVault((state) => state.handleLocked);
  const [copied, setCopied] = useState<CopyKind | null>(null);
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

  async function handleCopy(kind: CopyKind) {
    try {
      if (kind === "username") {
        await api.copyUsername(entry.id);
      } else {
        await api.copyUrl(entry.id);
      }
      if (!mountedRef.current || useVault.getState().phase !== "unlocked") {
        return;
      }
      showToast(
        kind === "username"
          ? t.entryCard.usernameCopied
          : t.entryCard.urlCopied,
      );
      setCopied(kind);
      if (copyTimer.current !== null) {
        window.clearTimeout(copyTimer.current);
      }
      copyTimer.current = window.setTimeout(() => {
        setCopied(null);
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

  const isLogin = entry.kind === "login";
  const showUsername = isLogin && entry.username !== "";
  const hasUrl = isLogin && entry.url !== "";
  const tags = entry.tags
    .map((tag) => normalizeTag(tag))
    .filter((tag) => tag !== "");

  return (
    <li data-testid="kartu-entri" className="kv-entry">
      <span aria-hidden="true" className="kv-index hidden min-[380px]:flex">
        {String(index + 1).padStart(2, "0")}
      </span>
      <button
        type="button"
        onClick={() => onOpen(entry.id)}
        className="flex min-h-16 min-w-0 flex-1 flex-col justify-center gap-1 px-3.5 py-3 text-left transition-colors hover:bg-kv-obsidian/50"
      >
        <span className="flex w-full items-center gap-1.5">
          {entry.favorite && (
            <Star
              role="img"
              aria-label={t.entryCard.favorite}
              strokeWidth={1.75}
              className="size-3.5 shrink-0 fill-current text-kv-amber"
            />
          )}
          <span className="truncate text-base font-semibold leading-5 text-kv-aluminium">
            {entry.title}
          </span>
          <span
            data-testid="lencana-jenis"
            className="shrink-0 rounded-[2px] border border-kv-line px-1.5 py-0.5 font-mono text-xs uppercase leading-none tracking-[0.1em] text-kv-fog"
          >
            {t.kinds[entry.kind]}
          </span>
        </span>
        {(showUsername || hasUrl) && (
          <span className="flex w-full min-w-0 flex-col gap-0.5">
            {showUsername && (
              <span className="truncate font-mono text-xs leading-4 text-kv-fog">
                {entry.username}
              </span>
            )}
            {hasUrl && (
              <span className="flex min-w-0 items-center gap-1 font-mono text-xs leading-4 text-kv-fog">
                <Link2
                  aria-hidden="true"
                  strokeWidth={1.75}
                  className="size-3 shrink-0"
                />
                <span className="truncate">{urlLabel(entry.url)}</span>
              </span>
            )}
          </span>
        )}
        {(tags.length > 0 || entry.hasNotes || entry.hasTotp) && (
          <span className="flex w-full flex-wrap items-center gap-1">
            {tags.map((tag, tagIndex) => (
              <span
                key={`${tagKey(tag)}-${tagIndex}`}
                className="rounded-[2px] border border-kv-line bg-kv-obsidian px-1.5 py-0.5 font-mono text-xs leading-4 text-kv-fog"
              >
                {tag}
              </span>
            ))}
            {entry.hasNotes && (
              <StickyNote
                role="img"
                aria-label={t.entryCard.hasNotes}
                strokeWidth={1.75}
                className="size-4 shrink-0 text-kv-amber"
              />
            )}
            {entry.hasTotp && (
              <ShieldCheck
                role="img"
                aria-label={t.entryCard.hasTotp}
                strokeWidth={1.75}
                className="size-4 shrink-0 text-kv-amber"
              />
            )}
          </span>
        )}
      </button>
      {hasUrl && (
        <button
          type="button"
          data-testid="tombol-salin-url"
          data-copied={copied === "url" ? "true" : "false"}
          aria-label={t.entryCard.copyUrlAria(entry.title)}
          onClick={() => void handleCopy("url")}
          className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center border-l border-kv-line px-3 text-kv-fog transition-colors hover:bg-kv-obsidian hover:text-kv-amber"
        >
          {copied === "url" ? (
            <Check
              key="check"
              aria-hidden="true"
              className="kv-pop size-4 text-kv-amber"
            />
          ) : (
            <Link2 key="link" aria-hidden="true" className="size-4" />
          )}
        </button>
      )}
      {isLogin && (
        <button
          type="button"
          data-testid="tombol-salin-username"
          data-copied={copied === "username" ? "true" : "false"}
          aria-label={t.entryCard.copyUsernameAria(entry.title)}
          onClick={() => void handleCopy("username")}
          className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center border-l border-kv-line px-3 text-kv-fog transition-colors hover:bg-kv-obsidian hover:text-kv-amber"
        >
          {copied === "username" ? (
            <Check
              key="check"
              aria-hidden="true"
              className="kv-pop size-4 text-kv-amber"
            />
          ) : (
            <Copy key="copy" aria-hidden="true" className="size-4" />
          )}
        </button>
      )}
    </li>
  );
}
