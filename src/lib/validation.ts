import {
  CARD_HOLDER_MAX_LEN,
  CARD_NUMBER_MAX_DIGITS,
  CARD_NUMBER_MIN_DIGITS,
  CARD_SECURITY_CODE_MAX_DIGITS,
  CARD_SECURITY_CODE_MIN_DIGITS,
  NOTES_MAX_LEN,
  PASSWORD_MAX_LEN,
  TAG_MAX_CHARS,
  TAG_MAX_COUNT,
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
  tags?: string;
  cardHolder?: string;
  cardNumber?: string;
  cardExpiry?: string;
  cardSecurityCode?: string;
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

export function digitsOnly(input: string): string {
  return input.replace(/[ -]/g, "");
}

export function cleanTags(raw: readonly string[]): string[] {
  const tags: string[] = [];
  for (const item of raw) {
    const trimmed = trimWhitespace(item);
    if (trimmed === "") continue;
    const key = trimmed.toLowerCase();
    if (!tags.some((existing) => existing.toLowerCase() === key)) {
      tags.push(trimmed);
    }
  }
  return tags;
}

export function validateEntryInput(
  input: Pick<
    EntryInput,
    | "kind"
    | "title"
    | "username"
    | "password"
    | "notes"
    | "url"
    | "tags"
    | "card"
  >,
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

  const seenTags = new Set<string>();
  let tagsValid = true;
  for (const raw of input.tags) {
    const tag = trimWhitespace(raw);
    const tagLength = codePointLength(tag);
    if (
      tagLength < 1 ||
      tagLength > TAG_MAX_CHARS ||
      CONTROL_CHAR.test(tag)
    ) {
      tagsValid = false;
      break;
    }
    seenTags.add(tag.toLowerCase());
  }
  if (!tagsValid || seenTags.size > TAG_MAX_COUNT) {
    errors.tags = messages.tag;
  }

  function validateNotes(required: boolean) {
    const notesLength = codePointLength(input.notes);
    if (notesLength > NOTES_MAX_LEN) {
      errors.notes = messages.notes;
      return;
    }
    for (const char of input.notes) {
      if (CONTROL_CHAR.test(char) && char !== "\n" && char !== "\t") {
        errors.notes = messages.notes;
        return;
      }
    }
    if (required && trimWhitespace(input.notes) === "") {
      errors.notes = messages.noteRequired;
    }
  }

  if (input.kind === "login") {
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

    validateNotes(false);

    const url = trimWhitespace(input.url);
    const urlLength = codePointLength(url);
    if (urlLength > URL_MAX_LEN || CONTROL_CHAR.test(url)) {
      errors.url = messages.url;
    }
  } else if (input.kind === "card") {
    validateNotes(false);

    const card = input.card;
    if (card === null) {
      errors.cardHolder = messages.cardHolder;
      return errors;
    }

    const holder = trimWhitespace(card.holder);
    const holderLength = codePointLength(holder);
    if (
      holderLength < 1 ||
      holderLength > CARD_HOLDER_MAX_LEN ||
      CONTROL_CHAR.test(holder)
    ) {
      errors.cardHolder = messages.cardHolder;
    }

    const number = digitsOnly(card.number);
    if (
      number.length < CARD_NUMBER_MIN_DIGITS ||
      number.length > CARD_NUMBER_MAX_DIGITS ||
      !/^[0-9]+$/.test(number)
    ) {
      errors.cardNumber = messages.cardNumber;
    }

    const expiry = trimWhitespace(card.expiry);
    if (!/^(0[1-9]|1[0-2])\/[0-9]{2}$/.test(expiry)) {
      errors.cardExpiry = messages.cardExpiry;
    }

    const securityCode = trimWhitespace(card.securityCode);
    if (
      securityCode.length < CARD_SECURITY_CODE_MIN_DIGITS ||
      securityCode.length > CARD_SECURITY_CODE_MAX_DIGITS ||
      !/^[0-9]+$/.test(securityCode)
    ) {
      errors.cardSecurityCode = messages.cardSecurityCode;
    }
  } else {
    validateNotes(true);
  }

  return errors;
}
