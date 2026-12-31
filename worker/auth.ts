const encoder = new TextEncoder();
const HEX = "0123456789abcdef";

/** SHA-256 hex huruf kecil dari byte UTF-8 teks. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(text));
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (const byte of bytes) {
    hex += HEX[byte >> 4] + HEX[byte & 0x0f];
  }
  return hex;
}

/**
 * Hash yang disimpan server untuk sebuah authKey: SHA-256 hex dari byte UTF-8
 * string authKey (base64url tanpa padding), bukan dari hasil dekodenya.
 */
export async function authHashOf(authKey: string): Promise<string> {
  return sha256Hex(authKey);
}

/** Perbandingan string heksadesimal tanpa berhenti di karakter pertama yang beda. */
export function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/** Membaca token dari header `Authorization: Bearer <token>`; null bila tidak ada/tidak sah. */
export function readBearer(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (header === null) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : null;
}
