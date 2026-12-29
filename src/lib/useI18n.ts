import { getMessages, type Language, type Messages } from "./i18n";
import { usePrefs } from "../store/usePrefs";

export function useI18n(): { language: Language; t: Messages } {
  const language = usePrefs((state) => state.language);
  return { language, t: getMessages(language) };
}
