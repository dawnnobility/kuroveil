import { describe, expect, it } from "vitest";
import constantsRs from "../../crates/vault-core/src/constants.rs?raw";
import errorRs from "../../crates/vault-core/src/error.rs?raw";
import commandErrorRs from "../../crates/vault-engine/src/error.rs?raw";
import * as constants from "./constants";
import { TRANSLATIONS_EN } from "./i18n/errors";

const MIRRORED_CONSTANTS: Record<string, string> = {
  MASTER_PASSWORD_MIN_LEN: "MASTER_PASSWORD_MIN_CHARS",
  MASTER_PASSWORD_MAX_LEN: "MASTER_PASSWORD_MAX_CHARS",
  PASSWORD_LEN_MIN: "PASSWORD_LEN_MIN",
  PASSWORD_LEN_MAX: "PASSWORD_LEN_MAX",
  PASSPHRASE_WORDS_MIN: "PASSPHRASE_WORDS_MIN",
  PASSPHRASE_WORDS_MAX: "PASSPHRASE_WORDS_MAX",
  TITLE_MAX_LEN: "TITLE_MAX_CHARS",
  USERNAME_MAX_LEN: "USERNAME_MAX_CHARS",
  PASSWORD_MAX_LEN: "PASSWORD_MAX_CHARS",
  NOTES_MAX_LEN: "NOTES_MAX_CHARS",
  URL_MAX_LEN: "URL_MAX_CHARS",
  TAG_MAX_COUNT: "TAG_MAX_COUNT",
  TAG_MAX_CHARS: "TAG_MAX_CHARS",
  CARD_HOLDER_MAX_LEN: "CARD_HOLDER_MAX_CHARS",
  CARD_NUMBER_MIN_DIGITS: "CARD_NUMBER_MIN_DIGITS",
  CARD_NUMBER_MAX_DIGITS: "CARD_NUMBER_MAX_DIGITS",
  CARD_SECURITY_CODE_MIN_DIGITS: "CARD_SECURITY_CODE_MIN_DIGITS",
  CARD_SECURITY_CODE_MAX_DIGITS: "CARD_SECURITY_CODE_MAX_DIGITS",
  PASSWORD_HISTORY_MAX_ITEMS: "PASSWORD_HISTORY_MAX_ITEMS",
  IDLE_LOCK_CHOICES_MS: "IDLE_LOCK_CHOICES_MS",
  BACKGROUND_GRACE_CHOICES_MS: "BACKGROUND_GRACE_CHOICES_MS",
  DEFAULT_IDLE_LOCK_MS: "IDLE_LOCK_MS",
  DEFAULT_BACKGROUND_GRACE_MS: "BACKGROUND_GRACE_MS",
  TOTP_ALGORITHMS: "TOTP_ALGORITHMS",
  TOTP_DIGITS: "TOTP_DIGITS",
  TOTP_PERIOD_SECONDS: "TOTP_PERIOD_SECONDS",
  TOTP_SECRET_MIN_BYTES: "TOTP_SECRET_MIN_BYTES",
  TOTP_SECRET_MAX_BYTES: "TOTP_SECRET_MAX_BYTES",
};

function parseRustConstants(source: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const line of source.split(/\r?\n/)) {
    const match = /^pub const ([A-Z0-9_]+): [^=]+ = (.+);$/.exec(line.trim());
    if (match) result.set(match[1], match[2]);
  }
  return result;
}

function parseRustValue(expr: string): unknown {
  const value = expr.trim();
  if (value.startsWith("[") && value.endsWith("]")) {
    const inner = value.slice(1, -1).trim();
    if (inner === "") return [];
    return inner.split(",").map((part) => parseRustValue(part));
  }
  if (value.startsWith('"') && value.endsWith('"')) {
    return value.slice(1, -1);
  }
  return Number(value.replaceAll("_", ""));
}

function staticErrorMessages(source: string): string[] {
  return [...source.matchAll(/#\[error\("([^"]+)"\)\]/g)]
    .map((match) => match[1])
    .filter((message) => !message.includes("{"));
}

function fixedCommandErrorMessages(source: string): string[] {
  return [...source.matchAll(/Self::fixed\(\s*"[^"]+",\s*"([^"]+)"/g)].map(
    (match) => match[1],
  );
}

describe("kontrak Rust dan TypeScript", () => {
  it("batas di constants.ts sama dengan constants.rs", () => {
    const rust = parseRustConstants(constantsRs);
    const ts = constants as unknown as Record<string, unknown>;
    const mismatches: string[] = [];

    for (const [tsName, rustName] of Object.entries(MIRRORED_CONSTANTS)) {
      const rustExpr = rust.get(rustName);
      if (rustExpr === undefined) {
        mismatches.push(`${rustName} tidak ditemukan di constants.rs`);
        continue;
      }
      const tsValue = ts[tsName];
      const rustValue = parseRustValue(rustExpr);
      if (JSON.stringify(tsValue) !== JSON.stringify(rustValue)) {
        mismatches.push(
          `${tsName}=${JSON.stringify(tsValue)} vs ${rustName}=${JSON.stringify(rustValue)}`,
        );
      }
    }

    expect(mismatches).toEqual([]);
  });

  it("setiap pesan galat baku Rust punya padanan bahasa Inggris", () => {
    const vaultCoreMessages = staticErrorMessages(errorRs);
    const hostMessages = fixedCommandErrorMessages(commandErrorRs);
    expect(vaultCoreMessages.length).toBeGreaterThan(0);
    expect(hostMessages.length).toBeGreaterThan(0);
    const missing = [...vaultCoreMessages, ...hostMessages].filter(
      (message) => !(message in TRANSLATIONS_EN),
    );
    expect(missing).toEqual([]);
  });
});
