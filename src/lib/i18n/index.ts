import { en } from "./en";
import { TRANSLATIONS_EN } from "./errors";
import { id, type Messages } from "./id";

export type { Messages } from "./id";

export const LANGUAGES = ["id", "en"] as const;
export type Language = (typeof LANGUAGES)[number];

export function getMessages(language: Language): Messages {
  return language === "en" ? en : id;
}

export function translate(message: string, language: Language): string {
  if (language !== "en") return message;
  return TRANSLATIONS_EN[message] ?? message;
}
