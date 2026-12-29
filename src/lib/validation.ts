import {
  NOTES_MAX_LEN,
  PASSWORD_MAX_LEN,
  TITLE_MAX_LEN,
  URL_MAX_LEN,
  USERNAME_MAX_LEN,
} from "./constants";
import { getMessages, type Language } from "./i18n";
import type { EntryInput } from "./types";

export type EntryFieldErrors = {
  title?: string;
  username?: string;
  password?: string;
  notes?: string;
  url?: string;
};

// Cermin validasi UI untuk galat instan per field. Validasi Rust di
// crates/vault-core tetap penentu akhir; pesan dan aturan di sini mengikuti
// model.rs.

// Sama dengan char::is_control di Rust (kategori Unicode Cc).
const CONTROL_CHAR = /[\u0000-\u001F\u007F-\u009F]/;

function codePointLength(value: string): number {
  return [...value].length;
}

// Cocok dengan str::trim Rust yang memangkas properti Unicode White_Space
// (termasuk U+0085, tanpa U+FEFF).
export function trimWhitespace(value: string): string {
  return value.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "");
}

export function validateEntryInput(
  input: Pick<EntryInput, "title" | "username" | "password" | "notes" | "url">,
  language: Language = "id",
): EntryFieldErrors {
  const errors: EntryFieldErrors = {};
  const messages = getMessages(language).errors;

  const title = trimWhitespace(input.title);
  const titleLength = codePointLength(title);
  if (
    titleLength < 1 ||
    titleLength > TITLE_MAX_LEN ||
    CONTROL_CHAR.test(title)
  ) {
    errors.title = messages.title;
  }

  const username = trimWhitespace(input.username);
  const usernameLength = codePointLength(username);
  if (usernameLength > USERNAME_MAX_LEN || CONTROL_CHAR.test(username)) {
    errors.username = messages.username;
  }

  const passwordLength = codePointLength(input.password);
  if (
    passwordLength < 1 ||
    passwordLength > PASSWORD_MAX_LEN ||
    CONTROL_CHAR.test(input.password)
  ) {
    errors.password = messages.password;
  }

  const notesLength = codePointLength(input.notes);
  if (notesLength > NOTES_MAX_LEN) {
    errors.notes = messages.notes;
  } else {
    for (const char of input.notes) {
      if (
        CONTROL_CHAR.test(char) &&
        char !== "\n" &&
        char !== "\t"
      ) {
        errors.notes = messages.notes;
        break;
      }
    }
  }

  const url = trimWhitespace(input.url);
  const urlLength = codePointLength(url);
  if (urlLength > URL_MAX_LEN || CONTROL_CHAR.test(url)) {
    errors.url = messages.url;
  }

  return errors;
}
