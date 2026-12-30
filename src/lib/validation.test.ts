import { describe, expect, it } from "vitest";
import type { CardFields, EntryKind } from "./types";
import {
  cleanTags,
  cleanTotpSecret,
  digitsOnly,
  isValidTotpSecret,
  trimWhitespace,
  validateEntryInput,
} from "./validation";

const TITLE_ERROR =
  "Judul wajib diisi (1–120 karakter) tanpa karakter kontrol.";
const USERNAME_ERROR =
  "Nama pengguna maks. 200 karakter tanpa karakter kontrol.";
const PASSWORD_ERROR =
  "Kata sandi wajib diisi (1–512 karakter) tanpa karakter kontrol.";
const NOTES_ERROR =
  "Catatan maks. 10.000 karakter; hanya baris baru dan tab yang boleh sebagai karakter kontrol.";
const URL_ERROR = "URL maks. 2048 karakter tanpa karakter kontrol.";
const TAG_ERROR =
  "Tag maks. 10 buah; tiap tag 1–24 karakter tanpa karakter kontrol.";
const CARD_HOLDER_ERROR =
  "Nama pemegang kartu wajib diisi (1–120 karakter) tanpa karakter kontrol.";
const CARD_NUMBER_ERROR = "Nomor kartu harus 12–19 digit angka.";
const CARD_EXPIRY_ERROR =
  "Masa berlaku kartu harus berformat MM/YY yang valid.";
const CARD_SECURITY_CODE_ERROR =
  "Kode keamanan kartu harus 3–4 digit angka.";
const NOTE_REQUIRED_ERROR = "Catatan wajib diisi untuk entri catatan.";

function input(
  overrides: Partial<Parameters<typeof validateEntryInput>[0]> = {},
) {
  return {
    kind: "login" as EntryKind,
    title: "Bank",
    username: "budi",
    password: "rahasia",
    notes: "",
    url: "",
    tags: [] as string[],
    card: null as CardFields | null,
    ...overrides,
  };
}

function card(overrides: Partial<CardFields> = {}): CardFields {
  return {
    holder: "Budi Santoso",
    number: "4111 1111 1111 1111",
    expiry: "01/30",
    securityCode: "123",
    ...overrides,
  };
}

describe("trimWhitespace", () => {
  it("memangkas spasi Unicode tetapi tidak membuang U+FEFF", () => {
    expect(trimWhitespace(" \t\n\u0085Bank\u0085 \r\n")).toBe("Bank");
    expect(trimWhitespace(" \uFEFFBank\uFEFF ")).toBe("\uFEFFBank\uFEFF");
    expect(trimWhitespace("")).toBe("");
    expect(trimWhitespace("   ")).toBe("");
  });
});

describe("cleanTotpSecret", () => {
  it("membuang spasi dan tanda hubung, membesarkan huruf, lalu memotong = di ujung", () => {
    expect(cleanTotpSecret(" jbsw y3dp-ehpk3pxp== ")).toBe(
      "JBSWY3DPEHPK3PXP",
    );
    expect(cleanTotpSecret("gezd\u0085gnbv\tgy3t\nqojq")).toBe(
      "GEZDGNBVGY3TQOJQ",
    );
    expect(cleanTotpSecret("JBSW=Y3DP")).toBe("JBSW=Y3DP");
    expect(cleanTotpSecret("====")).toBe("");
  });
});

describe("isValidTotpSecret", () => {
  it("menerima Base32 valid 10–80 byte setelah didekode", () => {
    expect(isValidTotpSecret("JBSWY3DPEHPK3PXP")).toBe(true);
    expect(
      isValidTotpSecret("gezd gnbv-gy3t qojq gezd gnbv gy3t qojq"),
    ).toBe(true);
    expect(isValidTotpSecret("  JBSWY3DPEHPK3PXP==  ")).toBe(true);
    expect(isValidTotpSecret("A".repeat(16))).toBe(true);
    expect(isValidTotpSecret("A".repeat(128))).toBe(true);
  });

  it("menolak rahasia kosong, karakter di luar alfabet, dan panjang di luar batas", () => {
    expect(isValidTotpSecret("")).toBe(false);
    expect(isValidTotpSecret("   ")).toBe(false);
    expect(isValidTotpSecret("bukan base32!")).toBe(false);
    expect(isValidTotpSecret("JBSWY3DP1")).toBe(false);
    expect(isValidTotpSecret("A".repeat(15))).toBe(false);
    expect(isValidTotpSecret("A".repeat(17))).toBe(false);
    expect(isValidTotpSecret("A".repeat(130))).toBe(false);
  });

  it("menolak panjang mod 8 yang tidak sah dan bit sisa yang bukan nol", () => {
    expect(isValidTotpSecret("A".repeat(19))).toBe(false);
    expect(isValidTotpSecret("A".repeat(22))).toBe(false);
    expect(isValidTotpSecret(`${"A".repeat(17)}E`)).toBe(true);
    expect(isValidTotpSecret(`${"A".repeat(17)}B`)).toBe(false);
  });
});

describe("validateEntryInput", () => {
  it("menerima input valid tanpa galat", () => {
    expect(validateEntryInput(input({}))).toEqual({});
  });

  it("judul di-trim; kosong atau spasi saja ditolak dengan pesan persis", () => {
    expect(validateEntryInput(input({ title: "  Bank  " }))).toEqual({});
    expect(validateEntryInput(input({ title: "" })).title).toBe(TITLE_ERROR);
    expect(validateEntryInput(input({ title: "   \t " })).title).toBe(
      TITLE_ERROR,
    );
    expect(validateEntryInput(input({ title: "\u0085Bank\u0085" }))).toEqual(
      {},
    );
    expect(
      validateEntryInput(input({ title: "\uFEFF" + "a".repeat(120) })).title,
    ).toBe(TITLE_ERROR);
    expect(
      validateEntryInput(input({ title: "\uFEFF" + "a".repeat(119) })).title,
    ).toBeUndefined();
    expect(
      validateEntryInput(input({ username: "\u0085budi\u0085" })),
    ).toEqual({});
  });

  it("judul 120 karakter diterima, 121 ditolak, menghitung code point", () => {
    expect(validateEntryInput(input({ title: "a".repeat(120) })).title).toBe(
      undefined,
    );
    expect(validateEntryInput(input({ title: "a".repeat(121) })).title).toBe(
      TITLE_ERROR,
    );
    expect(
      validateEntryInput(input({ title: "🏦".repeat(120) })).title,
    ).toBeUndefined();
    expect(validateEntryInput(input({ title: "🏦".repeat(121) })).title).toBe(
      TITLE_ERROR,
    );
    expect(
      validateEntryInput(input({ title: `${"a".repeat(119)}😀` })).title,
    ).toBeUndefined();
  });

  it("judul menolak karakter kontrol", () => {
    expect(validateEntryInput(input({ title: "Bank\u0007" })).title).toBe(
      TITLE_ERROR,
    );
    expect(validateEntryInput(input({ title: "Ban\nk" })).title).toBe(
      TITLE_ERROR,
    );
    expect(validateEntryInput(input({ title: "Bank\u007F" })).title).toBe(
      TITLE_ERROR,
    );
  });

  it("nama pengguna di-trim, boleh kosong, maks 200 karakter tanpa kontrol", () => {
    expect(validateEntryInput(input({ username: "  budi  " }))).toEqual({});
    expect(validateEntryInput(input({ username: "" }))).toEqual({});
    expect(validateEntryInput(input({ username: "   " }))).toEqual({});
    expect(
      validateEntryInput(input({ username: "u".repeat(200) })).username,
    ).toBeUndefined();
    expect(
      validateEntryInput(input({ username: "u".repeat(201) })).username,
    ).toBe(USERNAME_ERROR);
    expect(
      validateEntryInput(input({ username: "😀".repeat(200) })).username,
    ).toBeUndefined();
    expect(
      validateEntryInput(input({ username: "😀".repeat(201) })).username,
    ).toBe(USERNAME_ERROR);
    expect(validateEntryInput(input({ username: "bu\u0000di" })).username).toBe(
      USERNAME_ERROR,
    );
  });

  it("kata sandi tidak di-trim, 1–512 karakter tanpa kontrol", () => {
    expect(validateEntryInput(input({ password: "" })).password).toBe(
      PASSWORD_ERROR,
    );
    expect(validateEntryInput(input({ password: " " })).password).toBe(
      undefined,
    );
    expect(validateEntryInput(input({ password: "  rahasia  " }))).toEqual({});
    expect(
      validateEntryInput(input({ password: "p".repeat(512) })).password,
    ).toBeUndefined();
    expect(
      validateEntryInput(input({ password: "p".repeat(513) })).password,
    ).toBe(PASSWORD_ERROR);
    expect(
      validateEntryInput(input({ password: "😀".repeat(512) })).password,
    ).toBeUndefined();
    expect(
      validateEntryInput(input({ password: "😀".repeat(513) })).password,
    ).toBe(PASSWORD_ERROR);
    expect(validateEntryInput(input({ password: "rahasia\n" })).password).toBe(
      PASSWORD_ERROR,
    );
    expect(validateEntryInput(input({ password: "ra\u0007hasia" })).password).toBe(
      PASSWORD_ERROR,
    );
    expect(validateEntryInput(input({ password: "rahasia\t" })).password).toBe(
      PASSWORD_ERROR,
    );
  });

  it("catatan maks 10.000 karakter dan hanya mengizinkan baris baru serta tab", () => {
    expect(validateEntryInput(input({ notes: "baris1\nbaris2\tx" }))).toEqual(
      {},
    );
    expect(validateEntryInput(input({ notes: "" }))).toEqual({});
    expect(
      validateEntryInput(input({ notes: "n".repeat(10_000) })).notes,
    ).toBeUndefined();
    expect(
      validateEntryInput(input({ notes: "n".repeat(10_001) })).notes,
    ).toBe(NOTES_ERROR);
    expect(
      validateEntryInput(input({ notes: "😀".repeat(10_000) })).notes,
    ).toBeUndefined();
    expect(
      validateEntryInput(input({ notes: "😀".repeat(10_001) })).notes,
    ).toBe(NOTES_ERROR);
    expect(validateEntryInput(input({ notes: "x\u0007" })).notes).toBe(
      NOTES_ERROR,
    );
    expect(validateEntryInput(input({ notes: "x\r\ny" })).notes).toBe(
      NOTES_ERROR,
    );
    expect(validateEntryInput(input({ notes: "x\u0000" })).notes).toBe(
      NOTES_ERROR,
    );
  });

  it("URL boleh kosong, di-trim, maks 2048 karakter tanpa kontrol", () => {
    expect(validateEntryInput(input({ url: "" }))).toEqual({});
    expect(validateEntryInput(input({ url: "   " }))).toEqual({});
    expect(
      validateEntryInput(input({ url: "  https://contoh.id  " })).url,
    ).toBeUndefined();
    expect(
      validateEntryInput(input({ url: "u".repeat(2048) })).url,
    ).toBeUndefined();
    expect(
      validateEntryInput(input({ url: "u".repeat(2049) })).url,
    ).toBe(URL_ERROR);
    expect(
      validateEntryInput(input({ url: "😀".repeat(2048) })).url,
    ).toBeUndefined();
    expect(
      validateEntryInput(input({ url: "😀".repeat(2049) })).url,
    ).toBe(URL_ERROR);
    expect(validateEntryInput(input({ url: "https://contoh.id/\u0007" })).url).toBe(
      URL_ERROR,
    );
    expect(validateEntryInput(input({ url: "https://contoh.id/a\nb" })).url).toBe(
      URL_ERROR,
    );
  });

  it("melaporkan galat beberapa field sekaligus", () => {
    const errors = validateEntryInput({
      kind: "login",
      title: " ",
      username: "u".repeat(201),
      password: "",
      notes: "\u0007",
      url: "https://contoh.id/\u0000",
      tags: [],
      card: null,
    });
    expect(errors).toEqual({
      title: TITLE_ERROR,
      username: USERNAME_ERROR,
      password: PASSWORD_ERROR,
      notes: NOTES_ERROR,
      url: URL_ERROR,
    });
  });

  it("menerima tanda hubung dan aksara non-Latin", () => {
    expect(
      validateEntryInput(
        input({
          title: "🏦 Bank Émirats — 日本",
          username: "budi@contoh.id",
          password: "kata-sandi-panjang—日本語",
          notes: "baris satu\nbaris dua\t—",
        }),
      ),
    ).toEqual({});
  });

  it("Login mengabaikan card dan tetap memakai aturan lama", () => {
    expect(
      validateEntryInput(
        input({ card: card({ holder: "", number: "x", expiry: "x" }) }),
      ),
    ).toEqual({});
  });
});

describe("digitsOnly dan cleanTags", () => {
  it("digitsOnly membuang spasi dan tanda hubung", () => {
    expect(digitsOnly("4111 1111-1111 1111")).toBe("4111111111111111");
    expect(digitsOnly(" 4111-1111 1111 ")).toBe("411111111111");
    expect(digitsOnly("")).toBe("");
    expect(digitsOnly("abcd")).toBe("abcd");
  });

  it("cleanTags memangkas, membuang kosong, dan dedupe dengan ejaan pertama", () => {
    expect(
      cleanTags([" Kerja ", "rumah", "kerja", "", "  ", "Rumah", " BANK "]),
    ).toEqual(["Kerja", "rumah", "BANK"]);
    expect(cleanTags([])).toEqual([]);
  });
});

describe("validateEntryInput untuk kartu dan catatan", () => {
  it("kartu valid tanpa galat; field Login diabaikan", () => {
    expect(
      validateEntryInput(
        input({
          kind: "card",
          username: "u".repeat(201),
          password: "",
          url: "u".repeat(2049),
          card: card(),
        }),
      ),
    ).toEqual({});
  });

  it("kartu menerima nomor 12–19 digit dengan spasi atau tanda hubung", () => {
    for (const number of [
      "411111111111",
      "4111 1111-1111 1111",
      "4111111111111111111",
      "4111-1111 1111 1111",
    ]) {
      expect(
        validateEntryInput(input({ kind: "card", card: card({ number }) })),
      ).toEqual({});
    }
  });

  it("kartu menolak nomor 11 digit, 20 digit, dan huruf", () => {
    for (const number of [
      "41111111111",
      "41111111111111111111",
      "4111abcd11111111",
      "4111 1111 111",
      "٤١١١١١١١١١١١",
    ]) {
      expect(
        validateEntryInput(input({ kind: "card", card: card({ number }) }))
          .cardNumber,
      ).toBe(CARD_NUMBER_ERROR);
    }
  });

  it("kartu menerima masa berlaku MM/YY yang valid", () => {
    for (const expiry of ["01/30", "12/99", " 06/45 "]) {
      expect(
        validateEntryInput(input({ kind: "card", card: card({ expiry }) })),
      ).toEqual({});
    }
    for (const expiry of [
      "13/30",
      "00/30",
      "1/30",
      "12/3",
      "ab/yy",
      "12/3a",
      "12-30",
      "12/30/1",
    ]) {
      expect(
        validateEntryInput(input({ kind: "card", card: card({ expiry }) }))
          .cardExpiry,
      ).toBe(CARD_EXPIRY_ERROR);
    }
  });

  it("kartu menerima kode keamanan 3–4 digit ASCII", () => {
    for (const securityCode of ["123", "1234", " 123 "]) {
      expect(
        validateEntryInput(
          input({ kind: "card", card: card({ securityCode }) }),
        ),
      ).toEqual({});
    }
    for (const securityCode of ["12", "12345", "12a", "١٢٣"]) {
      expect(
        validateEntryInput(
          input({ kind: "card", card: card({ securityCode }) }),
        ).cardSecurityCode,
      ).toBe(CARD_SECURITY_CODE_ERROR);
    }
  });

  it("kartu menolak pemegang kosong, spasi, terlalu panjang, dan kontrol", () => {
    for (const holder of ["", "   ", "a".repeat(121), "Budi\u0007"]) {
      expect(
        validateEntryInput(input({ kind: "card", card: card({ holder }) }))
          .cardHolder,
      ).toBe(CARD_HOLDER_ERROR);
    }
    expect(
      validateEntryInput(
        input({ kind: "card", card: card({ holder: "a".repeat(120) }) }),
      ),
    ).toEqual({});
    expect(
      validateEntryInput(
        input({ kind: "card", card: card({ holder: "  Budi  " }) }),
      ),
    ).toEqual({});
  });

  it("kartu tanpa card melaporkan galat pemegang", () => {
    const errors = validateEntryInput(
      input({ kind: "card", card: null }),
    );
    expect(errors.cardHolder).toBe(CARD_HOLDER_ERROR);
    expect(errors.cardNumber).toBeUndefined();
    expect(errors.cardExpiry).toBeUndefined();
    expect(errors.cardSecurityCode).toBeUndefined();
  });

  it("kartu tetap memeriksa judul, catatan, dan tag", () => {
    const errors = validateEntryInput(
      input({
        kind: "card",
        title: " ",
        notes: "x\u0007",
        tags: [""],
        card: card({ holder: "", number: "1", expiry: "x", securityCode: "1" }),
      }),
    );
    expect(errors).toEqual({
      title: TITLE_ERROR,
      notes: NOTES_ERROR,
      tags: TAG_ERROR,
      cardHolder: CARD_HOLDER_ERROR,
      cardNumber: CARD_NUMBER_ERROR,
      cardExpiry: CARD_EXPIRY_ERROR,
      cardSecurityCode: CARD_SECURITY_CODE_ERROR,
    });
  });

  it("catatan wajib berisi setelah trim", () => {
    for (const notes of ["", "   ", "\n\t "]) {
      expect(
        validateEntryInput(input({ kind: "note", notes })).notes,
      ).toBe(NOTE_REQUIRED_ERROR);
    }
    expect(
      validateEntryInput(input({ kind: "note", notes: "  isi catatan  " })),
    ).toEqual({});
  });

  it("catatan memakai aturan panjang dan kontrol lama", () => {
    expect(
      validateEntryInput(input({ kind: "note", notes: "n".repeat(10_001) }))
        .notes,
    ).toBe(NOTES_ERROR);
    expect(
      validateEntryInput(input({ kind: "note", notes: "x\u0007" })).notes,
    ).toBe(NOTES_ERROR);
    expect(
      validateEntryInput(input({ kind: "note", notes: "baris\nbaris\tx" })),
    ).toEqual({});
  });

  it("catatan mengabaikan nama pengguna, sandi, URL, dan kartu", () => {
    expect(
      validateEntryInput(
        input({
          kind: "note",
          notes: "rahasia bebas",
          username: "u".repeat(201),
          password: "",
          url: "u".repeat(2049),
          card: card({ holder: "", number: "x" }),
        }),
      ),
    ).toEqual({});
  });
});

describe("validateEntryInput untuk tag", () => {
  it("menerima maksimal 10 tag unik tanpa memedulikan huruf besar-kecil", () => {
    const sepuluh = Array.from({ length: 10 }, (_, index) => `tag-${index}`);
    expect(validateEntryInput(input({ tags: sepuluh }))).toEqual({});
    expect(
      validateEntryInput(
        input({ tags: [...sepuluh, ...sepuluh.map((tag) => tag.toUpperCase())] }),
      ),
    ).toEqual({});
    expect(validateEntryInput(input({ tags: ["  Kerja  ", "kerja"] }))).toEqual(
      {},
    );
  });

  it("menolak 11 tag unik setelah dedup", () => {
    const sebelas = Array.from({ length: 11 }, (_, index) => `tag-${index}`);
    expect(validateEntryInput(input({ tags: sebelas })).tags).toBe(TAG_ERROR);
  });

  it("menolak tag kosong, terlalu panjang, dan karakter kontrol", () => {
    for (const tags of [
      [""],
      ["   "],
      ["a".repeat(25)],
      ["a".repeat(24) + "\u0007"],
      ["Ker\na"],
    ]) {
      expect(validateEntryInput(input({ tags })).tags).toBe(TAG_ERROR);
    }
    expect(
      validateEntryInput(input({ tags: ["a".repeat(24)] })),
    ).toEqual({});
  });

  it("tag valid di-trim dan menghitung code point", () => {
    expect(
      validateEntryInput(input({ tags: ["  🏦".repeat(1) + "x".repeat(22)] })),
    ).toEqual({});
    expect(
      validateEntryInput(input({ tags: ["🏦".repeat(24)] })),
    ).toEqual({});
    expect(
      validateEntryInput(input({ tags: ["🏦".repeat(25)] })).tags,
    ).toBe(TAG_ERROR);
  });
});
