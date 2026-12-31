// Pesan dari backend dan toast disimpan dalam bahasa Indonesia; saat tampil
// dalam bahasa Inggris, teks yang dikenal dipetakan lewat tabel ini.
export const TRANSLATIONS_EN: Record<string, string> = {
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
  "Berkas cadangan tidak valid.": "Backup file is not valid.",
  "Gagal menulis berkas cadangan.": "Failed to write the backup file.",
  "Berkas tujuan sudah berisi data. Pilih nama lain.":
    "The destination file already has data. Choose another name.",
  "Gagal membaca berkas cadangan.": "Failed to read the backup file.",
  "Pilihan kunci otomatis tidak didukung.":
    "Auto-lock choice is not supported.",
  "Entri ini tidak memiliki kode 2FA.": "This entry has no 2FA code.",
  "Rahasia 2FA harus Base32 yang valid sepanjang 10–80 byte setelah didekode.":
    "2FA secret must be valid Base32, 10–80 bytes after decoding.",
  "Algoritma 2FA harus SHA1, SHA256, atau SHA512.":
    "2FA algorithm must be SHA1, SHA256, or SHA512.",
  "Jumlah digit 2FA harus 6 atau 8.": "2FA digits must be 6 or 8.",
  "Periode 2FA harus 30 detik.": "2FA period must be 30 seconds.",
  "Gagal membaca berkas impor.": "Failed to read the import file.",
  "Berkas impor terlalu besar; maksimal 4 MiB dan 2.000 baris.":
    "Import file is too large; maximum 4 MiB and 2,000 rows.",
  "Format berkas impor tidak didukung.":
    "Import file format is not supported.",
  "Berkas impor kosong.": "Import file is empty.",
  "Sesi impor sudah berakhir. Pilih ulang berkas.":
    "Import session has expired. Choose the file again.",
  "Tidak bisa membuka situs.": "Could not open the site.",
  "Tidak bisa membuka pengaturan isi otomatis.":
    "Could not open autofill settings.",
  "Bahasa tidak dikenal.": "Unknown language.",
  "Tag maks. 10 buah; tiap tag 1–24 karakter tanpa karakter kontrol.":
    "At most 10 tags; each tag must be 1–24 characters with no control characters.",
  "Nama pemegang kartu wajib diisi (1–120 karakter) tanpa karakter kontrol.":
    "Cardholder name is required (1–120 characters) with no control characters.",
  "Nomor kartu harus 12–19 digit angka.":
    "Card number must be 12–19 digits.",
  "Masa berlaku kartu harus berformat MM/YY yang valid.":
    "Card expiry must be a valid MM/YY date.",
  "Kode keamanan kartu harus 3–4 digit angka.":
    "Card security code must be 3–4 digits.",
  "Catatan wajib diisi untuk entri catatan.":
    "Notes are required for a note entry.",
  "Field ini tidak dipakai oleh jenis entri tersebut.":
    "This field is not used by this entry type.",
  "Rahasia ini tidak tersedia untuk entri tersebut.":
    "This secret is not available for that entry.",
  "Jenis entri tidak bisa diubah.": "Entry type cannot be changed.",
  "URL belum diisi.": "URL is empty.",
  "URL tidak valid.": "URL is not valid.",
  "URL hanya boleh http atau https.": "URL must use http or https only.",
  "Tautan otpauth:// tidak valid.": "Invalid otpauth:// link.",
  "Hanya tautan otpauth://totp yang didukung.":
    "Only otpauth://totp links are supported.",
  "Rahasia disalin. Papan klip dikosongkan dalam 20 detik.":
    "Secret copied. Clipboard clears in 20 seconds.",
  "Fitur ini hanya tersedia di aplikasi Android.":
    "This feature is only available in the Android app.",
  "Brankas diubah di tab lain. Muat ulang halaman.":
    "The vault was changed in another tab. Reload the page.",
  "Kuroveil sudah terbuka di tab lain":
    "Kuroveil is already open in another tab",
  "Brankas hanya bisa dibuka di satu tab. Ambil alih di tab ini untuk melanjutkan; tab lama akan langsung terkunci.":
    "The vault can only be open in one tab. Take over in this tab to continue; the old tab will lock right away.",
  "Ambil alih di tab ini": "Take over in this tab",
  "Browser ini belum mendukung mode satu tab":
    "This browser does not support single-tab mode yet",
  "Kuroveil membutuhkan Web Locks agar brankas hanya terbuka di satu tab. Buka lewat browser terbaru atau aplikasi Android.":
    "Kuroveil needs Web Locks to keep the vault open in only one tab. Open it in a recent browser or the Android app.",
  "Tab lain tidak merespons. Tutup tab lain lalu coba lagi.":
    "The other tab is not responding. Close the other tab and try again.",
  "Versi skema brankas tidak didukung.":
    "Vault schema version is not supported.",
  "Kode Penghubung tidak valid.": "Connect Code is not valid.",
  "Kode Penghubung sudah tidak berlaku di cloud.":
    "The Connect Code is no longer valid on the cloud.",
  "Tidak bisa terhubung ke cloud. Periksa koneksi internet.":
    "Could not reach the cloud. Check your internet connection.",
  "Cloud menolak permintaan sinkronisasi.":
    "The cloud rejected the sync request.",
  "Sinkronisasi sedang berjalan.": "Sync is already running.",
  "Sinkronisasi tetap bentrok setelah beberapa percobaan.":
    "Sync still conflicts after several tries.",
  "Brankas di cloud tidak bisa dibuka dengan kunci ini.":
    "The cloud vault cannot be opened with this key.",
  "Brankas di cloud berasal dari brankas lain.":
    "The cloud vault belongs to a different vault.",
  "Matikan sinkronisasi sebelum mengganti isi brankas.":
    "Turn off sync before replacing the vault contents.",
  "Kata sandi induk berubah di dua perangkat. Pilih yang dipertahankan.":
    "The master password changed on two devices. Choose which one to keep.",
};
