// Alat bantu uji Worker; tidak dipakai kode produksi.

const encoder = new TextEncoder();
const VAULT_ID_BAWAAN = "0123456789abcdef0123456789abcdef";

export function byteLength(text: string): number {
  return encoder.encode(text).byteLength;
}

export interface EnvelopeOptions {
  vaultId?: string;
  /** Panjang ciphertext payload dalam karakter base64 (dibulatkan ke kelipatan 4). */
  payloadSize?: number;
}

/** Menyusun teks Envelope valid sesuai format vault-core. */
export function makeEnvelope(options: EnvelopeOptions = {}): string {
  const vaultId = options.vaultId ?? VAULT_ID_BAWAAN;
  const payloadSize = Math.max(4, Math.ceil((options.payloadSize ?? 64) / 4) * 4);
  return JSON.stringify({
    format: 1,
    vaultId,
    kdf: {
      algorithm: "argon2id",
      mCostKib: 19_456,
      tCost: 2,
      pCost: 1,
      salt: "AAAAAAAAAAAAAAAAAAAAAA==",
    },
    keyWrap: {
      nonce: "AAAAAAAAAAAAAAAA",
      ciphertext: "A".repeat(64),
    },
    payload: {
      nonce: "AAAAAAAAAAAAAAAA",
      ciphertext: "A".repeat(payloadSize),
    },
  });
}

/** Token bearer uji deterministik; hanya memuat karakter aman header. */
export function authKeyFor(label: string): string {
  return `auth_${label.replace(/[^A-Za-z0-9_-]/g, "_")}`;
}

/** SHA-256 hex dari string UTF-8; peniru `authHashOf` untuk oracle uji. */
export async function hashAuthKey(authKey: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(authKey));
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

export function headers(
  authKey: string | null,
  extra: Record<string, string> = {},
): Record<string, string> {
  const result: Record<string, string> = {};
  if (authKey !== null) result.authorization = `Bearer ${authKey}`;
  for (const [name, value] of Object.entries(extra)) {
    result[name] = value;
  }
  return result;
}
