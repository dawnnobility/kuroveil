import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, gzipSync } from "node:zlib";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.resolve(root, process.argv[2] ?? "dist-web");

const KIB = 1024;
const MIB = 1024 * 1024;
const BATAS_TOTAL = 10 * MIB;
const BATAS_BERKAS = 6 * MIB;

const masalah = [];
const catat = (pesan) => masalah.push(pesan);

function formatUkuran(byte) {
  if (byte >= MIB) return `${(byte / MIB).toFixed(2)} MiB`;
  return `${(byte / KIB).toFixed(2)} KiB`;
}

function jenisBerkas(rel) {
  const nama = path.posix.basename(rel);
  if (nama === "sw.js" || /^workbox-[^/]+\.js$/.test(nama)) return "SW";
  if (nama.endsWith(".js") || nama.endsWith(".mjs")) return "JS";
  if (nama.endsWith(".css")) return "CSS";
  if (nama.endsWith(".wasm")) return "WASM";
  if (nama.endsWith(".webmanifest")) return "Manifest";
  if (/\.(png|svg|ico|jpe?g|webp)$/i.test(nama)) return "Ikon";
  if (nama.endsWith(".woff2") || nama.endsWith(".woff")) return "Font";
  if (nama.endsWith(".html")) return "HTML";
  return "Lainnya";
}

function daftarBerkas(dir) {
  const hasil = [];
  const telusuri = (d) => {
    const daftar = readdirSync(d, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entri of daftar) {
      const penuh = path.join(d, entri.name);
      if (entri.isDirectory()) telusuri(penuh);
      else if (entri.isFile()) hasil.push(penuh);
    }
  };
  telusuri(dir);
  return hasil;
}

function bacaGlobPatterns() {
  const konfigurasi = path.join(root, "vite.web.config.ts");
  if (!existsSync(konfigurasi)) return null;
  const teks = readFileSync(konfigurasi, "utf8");
  const blok = /globPatterns\s*:\s*\[([\s\S]*?)\]/.exec(teks);
  if (!blok) return null;
  const pola = [...blok[1].matchAll(/["'`]([^"'`]+)["'`]/g)].map(
    (cocok) => cocok[1],
  );
  return pola.length > 0 ? pola : null;
}

function polaKeRegex(pola) {
  let hasil = "";
  for (let i = 0; i < pola.length; i++) {
    const c = pola[i];
    if (c === "*") {
      if (pola[i + 1] === "*") {
        i++;
        if (pola[i + 1] === "/") {
          i++;
          hasil += "(?:.*/)?";
        } else {
          hasil += ".*";
        }
      } else {
        hasil += "[^/]*";
      }
    } else if (c === "?") {
      hasil += "[^/]";
    } else if (c === "{") {
      const tutup = pola.indexOf("}", i);
      if (tutup === -1) {
        hasil += "\\{";
        continue;
      }
      const opsi = pola
        .slice(i + 1, tutup)
        .split(",")
        .map((s) => s.replace(/[.+^$()|[\]\\]/g, "\\$&"));
      hasil += `(?:${opsi.join("|")})`;
      i = tutup;
    } else {
      hasil += c.replace(/[.+^$()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${hasil}$`);
}

if (!existsSync(outDir) || !statSync(outDir).isDirectory()) {
  console.error(`laporan-bundel: direktori tidak ada: ${outDir}`);
  process.exit(1);
}

const berkas = daftarBerkas(outDir).map((penuh) => {
  const rel = path.relative(outDir, penuh).split(path.sep).join("/");
  const isi = readFileSync(penuh);
  return {
    rel,
    jenis: jenisBerkas(rel),
    mentah: isi.length,
    gzip: gzipSync(isi).length,
    brotli: brotliCompressSync(isi).length,
    isi,
  };
});
if (berkas.length === 0) catat(`direktori kosong: ${outDir}`);

const totalDist = berkas.reduce((n, b) => n + b.mentah, 0);
if (totalDist > BATAS_TOTAL) {
  catat(
    `total dist-web ${formatUkuran(totalDist)} melebihi batas 10 MiB`,
  );
}

// precache Workbox: berkas yang cocok globPatterns, tanpa sw.js dan runtime workbox.
const globPatterns = bacaGlobPatterns();
if (globPatterns === null) {
  catat("globPatterns Workbox tidak ditemukan di vite.web.config.ts");
}
const regexGlob = (globPatterns ?? []).map(polaKeRegex);
const berkasPrecache = berkas.filter((b) => {
  const nama = path.posix.basename(b.rel);
  if (b.rel === "sw.js" || /^workbox-[^/]+\.js$/.test(nama)) return false;
  return regexGlob.some((re) => re.test(b.rel));
});
const totalPrecache = berkasPrecache.reduce((n, b) => n + b.mentah, 0);

const POLA_EVAL = /(^|[^A-Za-z0-9_$])eval\s*\(/;
const POLA_NEW_FUNCTION = /(^|[^A-Za-z0-9_$])new\s+Function\s*\(/;
for (const b of berkas) {
  if (b.rel.endsWith(".map")) {
    catat(`berkas source map tidak boleh ada: ${b.rel}`);
  }
  if (b.mentah > BATAS_BERKAS) {
    catat(
      `berkas ${b.rel} ${formatUkuran(b.mentah)} melebihi batas 6 MiB`,
    );
  }
  if (b.rel.endsWith(".js")) {
    const teks = b.isi.toString("utf8");
    if (POLA_EVAL.test(teks)) catat(`${b.rel} memuat eval(`);
    if (POLA_NEW_FUNCTION.test(teks)) catat(`${b.rel} memuat new Function(`);
  }
}

const manifestBerkas = berkas.find((b) => b.rel === "manifest.webmanifest");
if (!manifestBerkas) {
  catat("manifest.webmanifest tidak ada");
} else {
  let manifest;
  let jsonValid = true;
  try {
    manifest = JSON.parse(manifestBerkas.isi.toString("utf8"));
  } catch {
    jsonValid = false;
    catat("manifest.webmanifest bukan JSON yang valid");
  }
  if (jsonValid) {
    if (typeof manifest !== "object" || manifest === null || Array.isArray(manifest)) {
      catat("manifest.webmanifest bukan objek JSON");
    } else {
      if (manifest.display !== "standalone") {
        catat('manifest.webmanifest display bukan "standalone"');
      }
      if (manifest.start_url !== "/") {
        catat('manifest.webmanifest start_url bukan "/"');
      }
      if (!Array.isArray(manifest.icons)) {
        catat("manifest.webmanifest tidak memuat daftar icons");
      } else {
        const ikon = manifest.icons.filter(
          (i) => typeof i === "object" && i !== null,
        );
        const ukuran = (i) => String(i.sizes ?? "").split(/\s+/);
        if (!ikon.some((i) => ukuran(i).includes("192x192"))) {
          catat("manifest.webmanifest tidak memuat ikon 192x192");
        }
        if (!ikon.some((i) => ukuran(i).includes("512x512"))) {
          catat("manifest.webmanifest tidak memuat ikon 512x512");
        }
        if (
          !ikon.some((i) =>
            String(i.purpose ?? "")
              .toLowerCase()
              .split(/\s+/)
              .includes("maskable"),
          )
        ) {
          catat("manifest.webmanifest tidak memuat ikon maskable");
        }
        for (const i of ikon) {
          const src = typeof i.src === "string" ? i.src.trim() : "";
          if (!src) {
            catat("manifest.webmanifest memuat ikon tanpa src");
            continue;
          }
          const target = path.resolve(outDir, src.replace(/^\/+/, ""));
          const diDalam =
            target === outDir || target.startsWith(outDir + path.sep);
          if (!diDalam || !existsSync(target) || !statSync(target).isFile()) {
            catat(`berkas ikon manifest tidak ada: ${src}`);
          }
        }
      }
    }
  }
}

const berkasUrut = [...berkas].sort((a, b) => b.mentah - a.mentah);
const lebarRel = Math.max(6, ...berkasUrut.map((b) => b.rel.length));
const lebarJenis = Math.max(6, ...berkasUrut.map((b) => b.jenis.length));
const lebarMentah = Math.max(
  "Mentah (B)".length,
  ...berkasUrut.map((b) => String(b.mentah).length),
);
const lebarGzip = Math.max(
  "Gzip (B)".length,
  ...berkasUrut.map((b) => String(b.gzip).length),
);
const lebarBrotli = Math.max(
  "Brotli (B)".length,
  ...berkasUrut.map((b) => String(b.brotli).length),
);
const garis = "-".repeat(
  lebarRel + 2 + lebarJenis + 2 + lebarMentah + 2 + lebarGzip + 2 + lebarBrotli,
);

console.log(`Laporan bundel: ${outDir}`);
console.log("");
console.log(
  `${"Berkas".padEnd(lebarRel)}  ${"Jenis".padEnd(lebarJenis)}  ${"Mentah (B)".padStart(lebarMentah)}  ${"Gzip (B)".padStart(lebarGzip)}  ${"Brotli (B)".padStart(lebarBrotli)}`,
);
console.log(garis);
for (const b of berkasUrut) {
  console.log(
    `${b.rel.padEnd(lebarRel)}  ${b.jenis.padEnd(lebarJenis)}  ${String(b.mentah).padStart(lebarMentah)}  ${String(b.gzip).padStart(lebarGzip)}  ${String(b.brotli).padStart(lebarBrotli)}`,
  );
}
console.log(garis);
console.log("");
console.log(
  `Total dist-web: ${berkas.length} berkas, ${totalDist} byte (${formatUkuran(totalDist)})`,
);
console.log(
  `Total precache: ${berkasPrecache.length} berkas cocok globPatterns, ${totalPrecache} byte (${formatUkuran(totalPrecache)})`,
);
console.log("");
console.log("10 berkas terbesar:");
berkasUrut.slice(0, 10).forEach((b, indeks) => {
  console.log(
    `${String(indeks + 1).padStart(2)}. ${b.rel} ${b.mentah} byte (${formatUkuran(b.mentah)})`,
  );
});
console.log("");

if (masalah.length > 0) {
  console.error(`Status: GAGAL (${masalah.length} masalah)`);
  for (const m of masalah) console.error(`- ${m}`);
  process.exit(1);
}
console.log("Status: LOLOS");
