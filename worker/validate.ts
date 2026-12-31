export const CHUNK_MAX_BYTES = 512 * 1024;
export const MAX_BODY_BYTES = 4 * 1024 * 1024;

const ROOM_ID_PATTERN = /^[0-9a-f]{32}$/;
const AUTH_HASH_PATTERN = /^[0-9a-f]{64}$/;

export function isValidRoomId(value: string): boolean {
  return ROOM_ID_PATTERN.test(value);
}

export function isValidAuthHash(value: string): boolean {
  return AUTH_HASH_PATTERN.test(value);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function isSealed(value: unknown): boolean {
  return isPlainObject(value) && isNonEmptyString(value.nonce) && isNonEmptyString(value.ciphertext);
}

export type ParseEnvelopeResult =
  | { ok: true; envelope: Record<string, unknown> }
  | { ok: false };

/**
 * Memeriksa bentuk wajar Envelope tanpa mendekripsi isinya: objek JSON dengan
 * `format` 1, `vaultId` 32 hex, `kdf` berisi parameter KDF, serta `keyWrap` dan
 * `payload` berisi `nonce`/`ciphertext` berupa string tak kosong.
 */
export function parseEnvelopeText(text: string): ParseEnvelopeResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false };
  }
  if (!isPlainObject(data)) return { ok: false };
  if (data.format !== 1) return { ok: false };
  if (typeof data.vaultId !== "string" || !isValidRoomId(data.vaultId)) return { ok: false };
  if (!isPlainObject(data.kdf)) return { ok: false };
  const kdf = data.kdf;
  if (!isNonEmptyString(kdf.algorithm) || !isNonEmptyString(kdf.salt)) return { ok: false };
  if (
    !isPositiveInteger(kdf.mCostKib) ||
    !isPositiveInteger(kdf.tCost) ||
    !isPositiveInteger(kdf.pCost)
  ) {
    return { ok: false };
  }
  if (!isSealed(data.keyWrap) || !isSealed(data.payload)) return { ok: false };
  return { ok: true, envelope: data };
}

function utf8Width(codePoint: number): number {
  if (codePoint <= 0x7f) return 1;
  if (codePoint <= 0x7ff) return 2;
  if (codePoint <= 0xffff) return 3;
  return 4;
}

/**
 * Memotong teks menjadi potongan UTF-8 maksimal `CHUNK_MAX_BYTES` byte. Batas
 * potongan selalu di antara code point sehingga pasangan surrogate tidak terbelah.
 */
export function splitChunks(text: string): string[] {
  const chunks: string[] = [];
  let start = 0;
  let bytes = 0;
  let i = 0;
  while (i < text.length) {
    const codePoint = text.codePointAt(i) as number;
    const unit = codePoint > 0xffff ? 2 : 1;
    const width = utf8Width(codePoint);
    if (bytes + width > CHUNK_MAX_BYTES && i > start) {
      chunks.push(text.slice(start, i));
      start = i;
      bytes = 0;
    }
    bytes += width;
    i += unit;
  }
  if (start < text.length) chunks.push(text.slice(start));
  return chunks;
}
