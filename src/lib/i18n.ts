export const LANGUAGES = ["id", "en"] as const;
export type Language = (typeof LANGUAGES)[number];

const id = {
  common: {
    tagline: "Brankas rahasia",
    status: {
      starting: "Persiapan",
      locked: "Terkunci",
      open: "Terbuka",
    },
    cancel: "Batal",
    back: "Kembali",
    copy: "Salin",
    show: "Tampilkan",
    hide: "Sembunyikan",
    edit: "Ubah",
    delete: "Hapus",
    retry: "Coba lagi",
    loading: "Memuat…",
    or: "atau",
  },
  splash: {
    opening: "Membuka Kuroveil",
  },
  security: {
    key: "Kunci",
    encryption: "Enkripsi",
    data: "Data",
    localOnly: "Lokal di perangkat",
  },
  firstRun: {
    eyebrow: "Langkah pertama",
    titleLead: "Buat kata sandi ",
    titleEm: "induk",
    hint: "Minimal 12 karakter. Kuroveil tidak bisa memulihkan kata sandi induk yang lupa.",
    masterPassword: "Kata sandi induk",
    repeatMasterPassword: "Ulangi kata sandi induk",
    charCount: (count: number) => `${count} karakter`,
    understand: "Saya mengerti kata sandi induk tidak bisa dipulihkan.",
    creating: "Membuat brankas…",
    submit: "Buat brankas",
  },
  lock: {
    eyebrow: "Brankas pribadi",
    titleLead: "Buka ",
    titleEm: "brankas",
    description:
      "Rahasia tersimpan hanya di perangkat ini. Buka dengan kata sandi induk atau sidik jari.",
    biometric: "Buka dengan sidik jari",
    masterPassword: "Kata sandi induk",
    submit: "Buka brankas",
  },
  vault: {
    eyebrow: "Brankas pribadi",
    title: "Brankas",
    resultCount: (count: number) => `${count} hasil`,
    entryCount: (count: number) => `${count} entri`,
    passwordHint: "Kata sandi tidak tampil tanpa verifikasi.",
    addEntry: "Tambah entri",
    lock: "Kunci",
    searchLabel: "Cari judul, nama pengguna, atau URL",
    biometricToggle: "Buka dengan sidik jari",
    listHeading: "Daftar entri",
    emptySearch: "Tidak ada entri yang cocok.",
    emptyVault: "Belum ada entri. Tambahkan akun pertama.",
    toastUpdated: "Entri diperbarui.",
    toastSaved: "Entri disimpan.",
    toastDeleted: "Entri dihapus.",
    deleteTitle: "Hapus entri?",
    deleteMessage: (title: string) =>
      `Entri "${title}" akan dihapus dari brankas.`,
    deleteConfirm: "Hapus",
  },
  entryCard: {
    favorite: "Favorit",
    hasNotes: "Ada catatan",
    usernameCopied: "Nama pengguna disalin",
    urlCopied: "URL disalin",
    copyUsernameAria: (title: string) => `Salin nama pengguna ${title}`,
    copyUrlAria: (title: string) => `Salin URL ${title}`,
  },
  entryDetail: {
    heading: "Detail entri",
    eyebrow: "Rahasia tersimpan",
    favorite: "Favorit",
    username: "Nama pengguna",
    password: "Kata sandi",
    notes: "Catatan",
    visible: "Terlihat",
    hidden: "Tersembunyi",
    copyUsernameAria: "Salin nama pengguna",
    copyUrlAria: "Salin URL",
    copyPasswordAria: "Salin kata sandi",
    passwordCopied:
      "Kata sandi disalin. Papan klip dikosongkan dalam 20 detik.",
    usernameCopied: "Nama pengguna disalin",
    urlCopied: "URL disalin",
  },
  entryForm: {
    eyebrowEdit: "Perbarui rahasia",
    eyebrowNew: "Entri baru",
    titleEdit: "Ubah entri",
    titleNew: "Tambah entri",
    loading: "Memuat entri…",
    title: "Judul",
    username: "Nama pengguna",
    password: "Kata sandi",
    optional: "(opsional)",
    urlPlaceholder: "https://contoh.id",
    strengthPrefix: "Kekuatan: ",
    generator: "Generator",
    favorite: "Tandai sebagai favorit",
    notes: "Catatan",
    save: "Simpan entri",
  },
  generator: {
    ariaLabel: "Jenis generator",
    password: "Kata sandi",
    passphrase: "Frasa sandi",
    length: "Panjang",
    words: "Jumlah kata",
    result: "Hasil",
    regenerate: "Acak ulang",
    copy: "Salin",
    use: "Pakai",
    toggles: {
      lowercase: "Huruf kecil",
      uppercase: "Huruf besar",
      digits: "Angka",
      symbols: "Simbol",
    },
    copied: "Teks disalin. Papan klip dikosongkan dalam 20 detik.",
  },
  verify: {
    eyebrow: "Proteksi rahasia",
    title: "Verifikasi diperlukan",
    description: "Verifikasi untuk mengakses rahasia entri ini.",
    biometric: "Gunakan sidik jari",
    useMasterPassword: "Pakai kata sandi induk",
    masterPassword: "Kata sandi induk",
    submit: "Verifikasi",
  },
  confirm: {
    eyebrow: "Tindakan permanen",
  },
  settings: {
    eyebrow: "Ruang kendali",
    title: "Pengaturan",
    close: "Tutup pengaturan",
    themeLegend: "Tema",
    accentLegend: "Aksen",
    motionLegend: "Gerakan",
    languageLegend: "Bahasa",
    generatorLegend: "Bawaan generator",
    generatorIntro: "Dipakai saat generator dibuka di formulir entri.",
    generatorModeAria: "Mode bawaan generator",
    passwordMode: "Kata sandi",
    passphraseMode: "Frasa sandi",
    passwordLength: "Panjang sandi",
    wordCount: "Jumlah kata",
    wordsValid: (min: number, max: number) =>
      `Antara ${min} dan ${max} kata.`,
    wordsInvalid: (min: number, max: number) =>
      `Masukkan angka ${min}–${max}.`,
    reset: "Kembalikan bawaan",
    done: "Selesai",
    storedNote: "Preferensi tersimpan di perangkat ini.",
    themes: {
      malam: { label: "Malam", hint: "Beludru hijau" },
      fajar: { label: "Fajar", hint: "Linen hangat" },
    },
    accents: {
      emas: "Emas",
      zamrud: "Zamrud",
      nilam: "Nilam",
      delima: "Delima",
    },
    motions: {
      system: { label: "Ikuti sistem", hint: "Pakai setelan perangkat" },
      full: { label: "Penuh", hint: "Animasi dan transisi" },
      reduced: { label: "Dikurangi", hint: "Minim gerakan" },
    },
    languages: {
      id: "Indonesia",
      en: "English",
    },
  },
  strength: {
    empty: "Belum diisi",
    weak: "Lemah",
    fair: "Cukup",
    strong: "Kuat",
    veryStrong: "Sangat kuat",
  },
  errors: {
    title: "Judul wajib diisi (1–120 karakter) tanpa karakter kontrol.",
    username: "Nama pengguna maks. 200 karakter tanpa karakter kontrol.",
    password:
      "Kata sandi wajib diisi (1–512 karakter) tanpa karakter kontrol.",
    notes:
      "Catatan maks. 10.000 karakter; hanya baris baru dan tab yang boleh sebagai karakter kontrol.",
    url: "URL maks. 2048 karakter tanpa karakter kontrol.",
  },
  toasts: {
    restored: "Brankas dipulihkan dari cadangan.",
    biometricOn: "Buka dengan sidik jari diaktifkan.",
    biometricOff: "Buka dengan sidik jari dimatikan.",
  },
};

type Widen<T> = T extends (...args: infer A) => infer R
  ? (...args: A) => R
  : T extends object
    ? { [K in keyof T]: Widen<T[K]> }
    : T;

export type Messages = Widen<typeof id>;

const en: Messages = {
  common: {
    tagline: "Secret vault",
    status: {
      starting: "Preparing",
      locked: "Locked",
      open: "Open",
    },
    cancel: "Cancel",
    back: "Back",
    copy: "Copy",
    show: "Show",
    hide: "Hide",
    edit: "Edit",
    delete: "Delete",
    retry: "Try again",
    loading: "Loading…",
    or: "or",
  },
  splash: {
    opening: "Opening Kuroveil",
  },
  security: {
    key: "Key",
    encryption: "Encryption",
    data: "Data",
    localOnly: "On this device",
  },
  firstRun: {
    eyebrow: "First step",
    titleLead: "Create a master ",
    titleEm: "password",
    hint: "At least 12 characters. Kuroveil cannot recover a forgotten master password.",
    masterPassword: "Master password",
    repeatMasterPassword: "Repeat master password",
    charCount: (count: number) =>
      `${count} character${count === 1 ? "" : "s"}`,
    understand: "I understand the master password cannot be recovered.",
    creating: "Creating vault…",
    submit: "Create vault",
  },
  lock: {
    eyebrow: "Private vault",
    titleLead: "Unlock ",
    titleEm: "vault",
    description:
      "Secrets stay on this device only. Unlock with your master password or fingerprint.",
    biometric: "Unlock with fingerprint",
    masterPassword: "Master password",
    submit: "Unlock vault",
  },
  vault: {
    eyebrow: "Private vault",
    title: "Vault",
    resultCount: (count: number) =>
      `${count} ${count === 1 ? "result" : "results"}`,
    entryCount: (count: number) =>
      `${count} ${count === 1 ? "entry" : "entries"}`,
    passwordHint: "Passwords stay hidden until you verify.",
    addEntry: "Add entry",
    lock: "Lock",
    searchLabel: "Search titles, usernames, or URLs",
    biometricToggle: "Unlock with fingerprint",
    listHeading: "Entries",
    emptySearch: "No matching entries.",
    emptyVault: "No entries yet. Add your first account.",
    toastUpdated: "Entry updated.",
    toastSaved: "Entry saved.",
    toastDeleted: "Entry deleted.",
    deleteTitle: "Delete entry?",
    deleteMessage: (title: string) =>
      `The entry "${title}" will be removed from the vault.`,
    deleteConfirm: "Delete",
  },
  entryCard: {
    favorite: "Favorite",
    hasNotes: "Has notes",
    usernameCopied: "Username copied",
    urlCopied: "URL copied",
    copyUsernameAria: (title: string) => `Copy username for ${title}`,
    copyUrlAria: (title: string) => `Copy URL for ${title}`,
  },
  entryDetail: {
    heading: "Entry details",
    eyebrow: "Stored secret",
    favorite: "Favorite",
    username: "Username",
    password: "Password",
    notes: "Notes",
    visible: "Visible",
    hidden: "Hidden",
    copyUsernameAria: "Copy username",
    copyUrlAria: "Copy URL",
    copyPasswordAria: "Copy password",
    passwordCopied:
      "Password copied. Clipboard clears in 20 seconds.",
    usernameCopied: "Username copied",
    urlCopied: "URL copied",
  },
  entryForm: {
    eyebrowEdit: "Update secret",
    eyebrowNew: "New entry",
    titleEdit: "Edit entry",
    titleNew: "Add entry",
    loading: "Loading entry…",
    title: "Title",
    username: "Username",
    password: "Password",
    optional: "(optional)",
    urlPlaceholder: "https://example.com",
    strengthPrefix: "Strength: ",
    generator: "Generator",
    favorite: "Mark as favorite",
    notes: "Notes",
    save: "Save entry",
  },
  generator: {
    ariaLabel: "Generator type",
    password: "Password",
    passphrase: "Passphrase",
    length: "Length",
    words: "Word count",
    result: "Result",
    regenerate: "Regenerate",
    copy: "Copy",
    use: "Use",
    toggles: {
      lowercase: "Lowercase",
      uppercase: "Uppercase",
      digits: "Digits",
      symbols: "Symbols",
    },
    copied: "Text copied. Clipboard clears in 20 seconds.",
  },
  verify: {
    eyebrow: "Secret protection",
    title: "Verification required",
    description: "Verify to access this entry's secrets.",
    biometric: "Use fingerprint",
    useMasterPassword: "Use master password",
    masterPassword: "Master password",
    submit: "Verify",
  },
  confirm: {
    eyebrow: "Permanent action",
  },
  settings: {
    eyebrow: "Control room",
    title: "Settings",
    close: "Close settings",
    themeLegend: "Theme",
    accentLegend: "Accent",
    motionLegend: "Motion",
    languageLegend: "Language",
    generatorLegend: "Generator defaults",
    generatorIntro: "Used when the generator opens in the entry form.",
    generatorModeAria: "Default generator mode",
    passwordMode: "Password",
    passphraseMode: "Passphrase",
    passwordLength: "Password length",
    wordCount: "Word count",
    wordsValid: (min: number, max: number) =>
      `Between ${min} and ${max} words.`,
    wordsInvalid: (min: number, max: number) =>
      `Enter a number from ${min}–${max}.`,
    reset: "Restore defaults",
    done: "Done",
    storedNote: "Preferences are stored on this device.",
    themes: {
      malam: { label: "Night", hint: "Velvet green" },
      fajar: { label: "Dawn", hint: "Warm linen" },
    },
    accents: {
      emas: "Gold",
      zamrud: "Emerald",
      nilam: "Indigo",
      delima: "Ruby",
    },
    motions: {
      system: { label: "Follow system", hint: "Use device setting" },
      full: { label: "Full", hint: "Animations and transitions" },
      reduced: { label: "Reduced", hint: "Minimal motion" },
    },
    languages: {
      id: "Indonesia",
      en: "English",
    },
  },
  strength: {
    empty: "Not entered",
    weak: "Weak",
    fair: "Fair",
    strong: "Strong",
    veryStrong: "Very strong",
  },
  errors: {
    title: "Title is required (1–120 characters) with no control characters.",
    username:
      "Username must be at most 200 characters with no control characters.",
    password:
      "Password is required (1–512 characters) with no control characters.",
    notes:
      "Notes must be at most 10,000 characters; only newlines and tabs are allowed as control characters.",
    url: "URL must be at most 2048 characters with no control characters.",
  },
  toasts: {
    restored: "Vault restored from backup.",
    biometricOn: "Fingerprint unlock enabled.",
    biometricOff: "Fingerprint unlock disabled.",
  },
};

// Pesan dari backend dan toast disimpan dalam bahasa Indonesia; saat tampil
// dalam bahasa Inggris, teks yang dikenal dipetakan lewat tabel ini.
const TRANSLATIONS_EN: Record<string, string> = {
  "Kata sandi induk salah atau berkas rusak.":
    "Incorrect master password or corrupted file.",
  "Brankas terkunci.": "Vault is locked.",
  "Verifikasi sidik jari diperlukan.": "Fingerprint verification required.",
  "Brankas sudah ada.": "Vault already exists.",
  "Brankas belum dibuat.": "Vault has not been created yet.",
  "Entri tidak ditemukan.": "Entry not found.",
  "Kata sandi induk harus 12–1024 karakter dan tidak boleh hanya spasi.":
    "Master password must be 12–1024 characters and cannot be only spaces.",
  "Parameter kunci tidak didukung.": "Key parameters are not supported.",
  "Gagal menyimpan brankas.": "Failed to save the vault.",
  "Terjadi kesalahan internal.": "An internal error occurred.",
  "Verifikasi sidik jari gagal atau dibatalkan.":
    "Fingerprint verification failed or was cancelled.",
  "Buka dengan sidik jari belum diaktifkan.":
    "Fingerprint unlock is not enabled yet.",
  "Gagal menulis ke papan klip.": "Failed to write to the clipboard.",
  "Judul wajib diisi (1–120 karakter) tanpa karakter kontrol.":
    "Title is required (1–120 characters) with no control characters.",
  "Nama pengguna maks. 200 karakter tanpa karakter kontrol.":
    "Username must be at most 200 characters with no control characters.",
  "Kata sandi wajib diisi (1–512 karakter) tanpa karakter kontrol.":
    "Password is required (1–512 characters) with no control characters.",
  "Catatan maks. 10.000 karakter; hanya baris baru dan tab yang boleh sebagai karakter kontrol.":
    "Notes must be at most 10,000 characters; only newlines and tabs are allowed as control characters.",
  "URL maks. 2048 karakter tanpa karakter kontrol.":
    "URL must be at most 2048 characters with no control characters.",
  "Judul wajib diisi.": "Title is required.",
  "Panjang kata sandi harus 12–128 karakter.":
    "Password length must be 12–128 characters.",
  "Pilih minimal satu jenis karakter.":
    "Select at least one character type.",
  "Jumlah kata harus 4–12.": "Word count must be 4–12.",
  "Entri ini belum memiliki URL.": "This entry does not have a URL yet.",
  "Teks yang disalin kosong atau terlalu panjang.":
    "The text to copy is empty or too long.",
  "Verifikasi dibatalkan. Kata sandi entri belum dimuat.":
    "Verification cancelled. The entry password was not loaded.",
  "Verifikasi dibatalkan. Catatan entri belum dimuat.":
    "Verification cancelled. The entry notes were not loaded.",
  "Aplikasi tersembunyi. Muat ulang kata sandi dan catatan entri.":
    "App hidden. Reload the entry password and notes.",
  "Nama pengguna disalin": "Username copied",
  "URL disalin": "URL copied",
  "Kata sandi disalin. Papan klip dikosongkan dalam 20 detik.":
    "Password copied. Clipboard clears in 20 seconds.",
  "Teks disalin. Papan klip dikosongkan dalam 20 detik.":
    "Text copied. Clipboard clears in 20 seconds.",
  "Entri diperbarui.": "Entry updated.",
  "Entri disimpan.": "Entry saved.",
  "Entri dihapus.": "Entry deleted.",
  "Brankas dipulihkan dari cadangan.": "Vault restored from backup.",
  "Buka dengan sidik jari diaktifkan.": "Fingerprint unlock enabled.",
  "Buka dengan sidik jari dimatikan.": "Fingerprint unlock disabled.",
};

export function getMessages(language: Language): Messages {
  return language === "en" ? en : id;
}

export function translate(message: string, language: Language): string {
  if (language !== "en") return message;
  return TRANSLATIONS_EN[message] ?? message;
}
