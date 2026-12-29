import { describe, expect, it } from "vitest";
import { trimWhitespace, validateEntryInput } from "./validation";

const TITLE_ERROR =
  "Judul wajib diisi (1–120 karakter) tanpa karakter kontrol.";
const USERNAME_ERROR =
  "Nama pengguna maks. 200 karakter tanpa karakter kontrol.";
const PASSWORD_ERROR =
  "Kata sandi wajib diisi (1–512 karakter) tanpa karakter kontrol.";
const NOTES_ERROR =
  "Catatan maks. 10.000 karakter; hanya baris baru dan tab yang boleh sebagai karakter kontrol.";
const URL_ERROR = "URL maks. 2048 karakter tanpa karakter kontrol.";

function input(overrides: Partial<Parameters<typeof validateEntryInput>[0]>) {
  return {
    title: "Bank",
    username: "budi",
    password: "rahasia",
    notes: "",
    url: "",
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
      title: " ",
      username: "u".repeat(201),
      password: "",
      notes: "\u0007",
      url: "https://contoh.id/\u0000",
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
});
