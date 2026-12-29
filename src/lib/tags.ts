import type { EntryMeta } from "./types";

export function normalizeTag(tag: string): string {
  return tag.trim();
}

export function tagKey(tag: string): string {
  return tag.trim().toLowerCase();
}

export function uniqueTags(
  entries: readonly Pick<EntryMeta, "tags">[],
): string[] {
  const seen = new Map<string, string>();
  for (const entry of entries) {
    for (const raw of entry.tags) {
      const tag = normalizeTag(raw);
      if (tag === "") continue;
      const key = tag.toLowerCase();
      if (!seen.has(key)) {
        seen.set(key, tag);
      }
    }
  }
  return [...seen.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, tag]) => tag);
}

export function tagMatches(entryTag: string, filterTag: string): boolean {
  const key = tagKey(entryTag);
  const filter = tagKey(filterTag);
  return key !== "" && filter !== "" && key === filter;
}
