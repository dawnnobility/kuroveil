// Pengelompokan nomor kartu untuk tampilan: digit tiap 4 dipisah spasi.
// Karakter non-digit dipertahankan apa adanya; string pendek tidak berubah.
export function groupCardNumber(digits: string): string {
  let result = "";
  let digitCount = 0;

  for (const ch of digits) {
    const isDigit = ch >= "0" && ch <= "9";
    if (!isDigit) {
      result += ch;
      continue;
    }
    const previous = result[result.length - 1];
    const previousIsDigit =
      previous !== undefined && previous >= "0" && previous <= "9";
    if (digitCount > 0 && digitCount % 4 === 0 && previousIsDigit) {
      result += " ";
    }
    result += ch;
    digitCount += 1;
  }

  return result;
}
