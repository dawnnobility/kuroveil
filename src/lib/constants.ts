// Konstanta tampilan dan cermin batas untuk kontrol UI.
// Nilai akhir tetap ditentukan di Rust (crates/vault-core/src/constants.rs).

export const APP_VERSION = "0.1.0";
export const REVEAL_VISIBLE_MS = 30_000;
// Cermin vault_core::constants::CLIPBOARD_CLEAR_MS.
export const CLIPBOARD_TTL_MS = 20_000;
export const SESSION_POLL_MS = 2_000;
export const TOUCH_THROTTLE_MS = 5_000;
export const TOAST_MS = 3_000;
export const SEARCH_DEBOUNCE_MS = 120;

export const MASTER_PASSWORD_MIN_LEN = 12;
export const MASTER_PASSWORD_MAX_LEN = 1024;
export const PASSWORD_LEN_MIN = 12;
export const PASSWORD_LEN_MAX = 128;
export const PASSPHRASE_WORDS_MIN = 4;
export const PASSPHRASE_WORDS_MAX = 12;
export const TITLE_MAX_LEN = 120;
export const USERNAME_MAX_LEN = 200;
export const PASSWORD_MAX_LEN = 512;
export const NOTES_MAX_LEN = 10_000;
export const URL_MAX_LEN = 2048;
export const TAG_MAX_COUNT = 10;
export const TAG_MAX_CHARS = 24;
export const CARD_HOLDER_MAX_LEN = 120;
export const CARD_NUMBER_MIN_DIGITS = 12;
export const CARD_NUMBER_MAX_DIGITS = 19;
export const CARD_SECURITY_CODE_MIN_DIGITS = 3;
export const CARD_SECURITY_CODE_MAX_DIGITS = 4;
export const PASSWORD_HISTORY_MAX_ITEMS = 5;

export const IDLE_LOCK_CHOICES_MS = [
  30_000, 60_000, 120_000, 300_000, 900_000,
] as const;
export const BACKGROUND_GRACE_CHOICES_MS = [
  15_000, 30_000, 60_000, 300_000,
] as const;
export const DEFAULT_IDLE_LOCK_MS = 120_000;
export const DEFAULT_BACKGROUND_GRACE_MS = 30_000;

export const TOTP_ALGORITHMS = ["SHA1", "SHA256", "SHA512"] as const;
export const TOTP_DIGITS = [6, 8] as const;
export const TOTP_PERIOD_SECONDS = 30;
export const DEFAULT_TOTP_ALGORITHM = "SHA1";
export const DEFAULT_TOTP_DIGITS = 6;
export const TOTP_SECRET_MIN_BYTES = 10;
export const TOTP_SECRET_MAX_BYTES = 80;
