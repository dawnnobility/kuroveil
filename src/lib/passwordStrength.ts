// Perkiraan kasar kekuatan kata sandi untuk umpan balik di formulir.
// Bukan pengganti pengukur entropi sungguhan; cukup untuk menunjukkan
// apakah sandi pendek, sedang, atau panjang dan beragam.

export type StrengthScore = 0 | 1 | 2 | 3 | 4;

export interface PasswordStrength {
  score: StrengthScore;
  label: string;
}

function poolSize(value: string): number {
  let pool = 0;
  if (/\p{Ll}/u.test(value)) pool += 26;
  if (/\p{Lu}/u.test(value)) pool += 26;
  if (/\p{Nd}/u.test(value)) pool += 10;
  if (/[^\p{L}\p{Nd}\s]/u.test(value)) pool += 33;
  if (/[^\x00-\x7F]/.test(value)) pool += 32;
  if (pool === 0) pool = 26;
  return pool;
}

export function passwordStrength(value: string): PasswordStrength {
  if (value === "") {
    return { score: 0, label: "Belum diisi" };
  }

  const bits = value.length * Math.log2(poolSize(value));
  const unique = new Set(value).size;
  // Sandi yang hanya mengulang satu atau dua karakter tidak layak disebut kuat.
  const adjusted = unique <= 2 ? Math.min(bits, 20) : bits;

  if (adjusted < 40) return { score: 1, label: "Lemah" };
  if (adjusted < 60) return { score: 2, label: "Cukup" };
  if (adjusted < 80) return { score: 3, label: "Kuat" };
  return { score: 4, label: "Sangat kuat" };
}
