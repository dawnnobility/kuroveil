import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.resolve(root, process.argv[2] ?? "dist-web");
const masalah = [];
const catat = (pesan) => masalah.push(pesan);

const CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const BARIS_CSP = `Content-Security-Policy: ${CSP}`;
const POLA_HASH = /-[A-Za-z0-9_-]{8,}\.[a-z0-9]+$/;
const POLA_SKRIP_BERHASH = /^\/assets\/[^/]+-[A-Za-z0-9_-]{8,}\.js$/;

function baca(relatif) {
  const target = path.join(outDir, relatif);
  return existsSync(target) ? readFileSync(target, "utf8") : null;
}

function daftarTag(html) {
  return html.match(/<[a-zA-Z][^>]*>/g) ?? [];
}

function atributTag(tag) {
  const isi = tag.replace(/^<[a-zA-Z0-9-]+/, "").replace(/\/?>$/, "");
  const hasil = [];
  const re = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let cocok;
  while ((cocok = re.exec(isi)) !== null) {
    hasil.push({
      nama: cocok[1].toLowerCase(),
      nilai: cocok[2] ?? cocok[3] ?? cocok[4] ?? "",
    });
  }
  return hasil;
}

function namaTag(tag) {
  return /^<([a-zA-Z0-9-]+)/.exec(tag)?.[1].toLowerCase() ?? "?";
}

function ambilAtribut(atribut, nama) {
  return atribut.find((a) => a.nama === nama)?.nilai.trim() ?? null;
}

// index.html
const skripModul = [];
const html = baca("index.html");
if (html === null) {
  catat("index.html tidak ada");
} else {
  const tags = daftarTag(html);
  let adaSkripModulBerhash = false;
  let adaTautanManifest = false;

  for (const tag of tags) {
    const atribut = atributTag(tag);
    const tagNama = namaTag(tag);

    if (tagNama === "script") {
      const src = ambilAtribut(atribut, "src");
      if (!src) {
        catat("index.html memuat <script> tanpa src (skrip inline)");
      } else if (ambilAtribut(atribut, "type")?.toLowerCase() === "module") {
        skripModul.push(src);
        if (POLA_SKRIP_BERHASH.test(src)) adaSkripModulBerhash = true;
      }
    }

    if (tagNama === "link") {
      const rel = (ambilAtribut(atribut, "rel") ?? "").toLowerCase().split(/\s+/);
      const href = ambilAtribut(atribut, "href");
      if (rel.includes("manifest") && href) adaTautanManifest = true;
    }

    for (const a of atribut) {
      if (/^on/i.test(a.nama)) {
        catat(`index.html memuat atribut inline ${a.nama} pada <${tagNama}>`);
      }
      if (a.nama === "src" || a.nama === "href") {
        const nilai = a.nilai.trim();
        if (/^(?:https?:)?\/\//i.test(nilai)) {
          catat(`index.html memuat ${a.nama} ke origin lain: ${nilai}`);
        }
      }
    }
  }

  if (!adaSkripModulBerhash) {
    catat('index.html tidak memuat <script type="module"> dengan src ber-hash di /assets/');
  }
  if (!adaTautanManifest) {
    catat('index.html tidak memuat <link rel="manifest">');
  }
}

// _headers
const headersTeks = baca("_headers");
if (headersTeks === null) {
  catat("_headers tidak ada");
} else {
  const baris = headersTeks.replace(/\r\n?/g, "\n").split("\n");
  const blok = new Map();
  let jalurAktif = null;
  for (const mentah of baris) {
    const rapikan = mentah.trim();
    if (rapikan === "" || rapikan.startsWith("#")) {
      if (rapikan === "") jalurAktif = null;
      continue;
    }
    if (/^\s/.test(mentah)) {
      if (jalurAktif !== null) blok.get(jalurAktif).push(rapikan);
    } else {
      jalurAktif = rapikan;
      if (!blok.has(jalurAktif)) blok.set(jalurAktif, []);
    }
  }

  if (/(^|[\s;])'unsafe-eval'(?=$|[\s;])/.test(headersTeks)) {
    catat("_headers memuat token 'unsafe-eval'");
  }

  const barisCsp = baris
    .map((b) => b.trim())
    .filter((b) => /^content-security-policy\s*:/i.test(b));
  if (barisCsp.length === 0) {
    catat("_headers tidak memuat Content-Security-Policy");
  }
  for (const b of barisCsp) {
    if (b !== BARIS_CSP) catat(`_headers memuat CSP yang tidak sesuai: ${b}`);
  }

  if (!blok.has("/*")) {
    catat("_headers tidak memuat blok /*");
  } else {
    const wajibAkar = [
      BARIS_CSP,
      "X-Content-Type-Options: nosniff",
      "Referrer-Policy: no-referrer",
      "Permissions-Policy: camera=(), microphone=(), geolocation=()",
    ];
    const isiAkar = blok.get("/*");
    for (const w of wajibAkar) {
      if (!isiAkar.includes(w)) catat(`_headers blok /* tidak memuat baris: ${w}`);
    }
  }

  const blokWajib = [
    ["/sw.js", "Cache-Control: no-cache"],
    ["/manifest.webmanifest", "Cache-Control: no-cache"],
    ["/assets/*", "Cache-Control: public, max-age=31536000, immutable"],
  ];
  for (const [jalur, barisWajib] of blokWajib) {
    if (!blok.has(jalur)) {
      catat(`_headers tidak memuat blok ${jalur}`);
    } else if (!blok.get(jalur).includes(barisWajib)) {
      catat(`_headers blok ${jalur} tidak memuat: ${barisWajib}`);
    }
  }
}

// manifest.webmanifest
const manifestTeks = baca("manifest.webmanifest");
if (manifestTeks === null) {
  catat("manifest.webmanifest tidak ada");
} else {
  let manifest;
  let jsonValid = true;
  try {
    manifest = JSON.parse(manifestTeks);
  } catch {
    jsonValid = false;
    catat("manifest.webmanifest bukan JSON yang valid");
  }
  if (jsonValid && (typeof manifest !== "object" || manifest === null || Array.isArray(manifest))) {
    catat("manifest.webmanifest bukan objek JSON");
  } else if (jsonValid) {
    if (manifest.display !== "standalone") {
      catat('manifest.webmanifest display bukan "standalone"');
    }
    if (manifest.start_url !== "/") {
      catat('manifest.webmanifest start_url bukan "/"');
    }
    const ikon = Array.isArray(manifest.icons) ? manifest.icons : [];
    if (!Array.isArray(manifest.icons)) {
      catat("manifest.webmanifest tidak memuat daftar icons");
    }
    const daftarIkon = ikon.filter((i) => typeof i === "object" && i !== null);
    const ukuran = (i) => String(i.sizes ?? "").split(/\s+/);
    const ikon192 = daftarIkon.filter((i) => ukuran(i).includes("192x192"));
    const ikon512 = daftarIkon.filter((i) => ukuran(i).includes("512x512"));
    const maskable = daftarIkon.filter((i) =>
      String(i.purpose ?? "")
        .toLowerCase()
        .split(/\s+/)
        .includes("maskable"),
    );
    if (ikon192.length === 0) catat("manifest.webmanifest tidak memuat ikon 192x192");
    if (ikon512.length === 0) catat("manifest.webmanifest tidak memuat ikon 512x512");
    if (maskable.length === 0) catat("manifest.webmanifest tidak memuat ikon maskable");

    const diperiksa = new Set();
    for (const i of [...ikon192, ...ikon512, ...maskable]) {
      const src = typeof i.src === "string" ? i.src.trim() : "";
      if (!src) {
        catat("manifest.webmanifest memuat ikon tanpa src");
        continue;
      }
      if (diperiksa.has(src)) continue;
      diperiksa.add(src);
      const target = path.resolve(outDir, src.replace(/^\/+/, ""));
      const diDalam = target === outDir || target.startsWith(outDir + path.sep);
      if (!diDalam || !existsSync(target) || !statSync(target).isFile()) {
        catat(`berkas ikon manifest tidak ada: ${src}`);
      }
    }
  }
}

// assets CSS dan source map
const asetDir = path.join(outDir, "assets");
const berkasAset = existsSync(asetDir)
  ? readdirSync(asetDir, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name)
  : [];

for (const nama of berkasAset.filter((n) => n.endsWith(".css"))) {
  const css = readFileSync(path.join(asetDir, nama), "utf8");
  if (/url\(\s*['"]?(?:https?:)?\/\//i.test(css)) {
    catat(`assets/${nama} memuat url() ke origin lain`);
  }
  for (const cocok of css.matchAll(/@import\s+(?:url\(\s*)?['"]?([^'"\s);]+)/gi)) {
    if (/^(?:https?:)?\/\//i.test(cocok[1])) {
      catat(`assets/${nama} memuat @import ke origin lain: ${cocok[1]}`);
    }
  }
}

function cariPeta(dir) {
  if (!existsSync(dir)) return [];
  const hasil = [];
  for (const entri of readdirSync(dir, { withFileTypes: true })) {
    const penuh = path.join(dir, entri.name);
    if (entri.isDirectory()) {
      hasil.push(...cariPeta(penuh));
    } else if (entri.name.endsWith(".map")) {
      hasil.push(path.relative(outDir, penuh).split(path.sep).join("/"));
    }
  }
  return hasil;
}
for (const peta of cariPeta(outDir)) {
  catat(`berkas source map tidak boleh ada: ${peta}`);
}

// sw.js
const sw = baca("sw.js");
if (sw === null) {
  catat("sw.js tidak ada");
} else {
  if (sw.includes("/api/v1/vault")) catat("sw.js memuat string /api/v1/vault");

  const wasmBerhash = berkasAset.filter((n) => n.endsWith(".wasm") && POLA_HASH.test(n));
  if (wasmBerhash.length === 0) {
    catat("tidak ada berkas WASM ber-hash di assets/");
  }
  for (const nama of wasmBerhash) {
    if (!sw.includes(nama)) catat(`sw.js tidak memuat nama berkas WASM ${nama}`);
  }

  if (skripModul.length > 0) {
    for (const src of skripModul) {
      const nama = path.posix.basename(src);
      if (!sw.includes(nama)) catat(`sw.js tidak memuat berkas JS utama ${nama}`);
    }
  }
}

const unik = [...new Set(masalah)];
if (unik.length > 0) {
  console.error(`periksa-web: ${unik.length} masalah ditemukan di ${outDir}`);
  for (const m of unik) console.error(`- ${m}`);
  process.exit(1);
}

console.log(`periksa-web: ${outDir} lolos`);
