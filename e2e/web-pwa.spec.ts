import { randomBytes } from "node:crypto";
import { readdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const BASE_URL = "http://127.0.0.1:8788";
const CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const MASTER = "Sandi-Induk-Kuroveil-2026!";
const FAST = { timeout: 15_000 };
const SLOW = { timeout: 60_000 };

function bacaIhdrPng(png: Buffer): { lebar: number; tinggi: number } {
  const tanda = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  expect(png.length, "PNG terlalu pendek").toBeGreaterThanOrEqual(24);
  expect(png.subarray(0, 8).equals(tanda), "tanda tangan PNG").toBe(true);
  expect(png.subarray(12, 16).toString("ascii"), "chunk IHDR").toBe("IHDR");
  return { lebar: png.readUInt32BE(16), tinggi: png.readUInt32BE(20) };
}

async function tungguSwAktif(page: Page): Promise<void> {
  await expect
    .poll(
      async () =>
        page.evaluate(async () => {
          const reg = await navigator.serviceWorker.getRegistration("/");
          return Boolean(reg?.active);
        }),
      { timeout: 90_000 },
    )
    .toBe(true);
}

test("header keamanan, MIME WASM, dan header API", async ({ request }) => {
  for (const jalur of ["/", "/index.html"]) {
    const res = await request.get(jalur);
    expect(res.status(), jalur).toBe(200);
    const h = res.headers();
    expect(h["content-security-policy"], jalur).toBe(CSP);
    expect(h["x-content-type-options"], jalur).toBe("nosniff");
    expect(h["referrer-policy"], jalur).toBe("no-referrer");
    expect(h["permissions-policy"], jalur).toBe(
      "camera=(), microphone=(), geolocation=()",
    );
  }

  const html = await (await request.get("/")).text();
  const tagLink = [...html.matchAll(/<link\b[^>]*>/g)].map((m) => m[0]);
  const gaya = tagLink
    .filter((tag) => /\brel="stylesheet"/.test(tag))
    .map((tag) => /\bhref="([^"]+)"/.exec(tag)?.[1])
    .filter((href): href is string => Boolean(href));
  const skrip = [...html.matchAll(/<script\b[^>]*>/g)]
    .map((m) => m[0])
    .filter((tag) => /\btype="module"/.test(tag))
    .map((tag) => /\bsrc="([^"]+)"/.exec(tag)?.[1])
    .filter((src): src is string => Boolean(src));

  expect(skrip.length, "skrip modul di index.html").toBeGreaterThan(0);
  expect(gaya.length, "stylesheet di index.html").toBeGreaterThan(0);

  const wasmDariTeks = new Set<string>();
  for (const url of [...skrip, ...gaya]) {
    expect(url.startsWith("/assets/"), url).toBe(true);
    const res = await request.get(url);
    expect(res.status(), url).toBe(200);
    const cache = res.headers()["cache-control"] ?? "";
    expect(cache, url).toContain("immutable");
    expect(cache, url).toContain("max-age=31536000");
    const teks = await res.text();
    for (const cocok of teks.matchAll(/\/assets\/[A-Za-z0-9_.-]+\.wasm/g)) {
      wasmDariTeks.add(cocok[0]);
    }
  }

  let daftarWasm = [...wasmDariTeks];
  if (daftarWasm.length === 0) {
    const dirAset = path.resolve(process.cwd(), "dist-web", "assets");
    daftarWasm = readdirSync(dirAset)
      .filter((nama) => nama.endsWith(".wasm"))
      .map((nama) => `/assets/${nama}`);
  }
  expect(daftarWasm.length, "berkas WASM ditemukan").toBeGreaterThan(0);
  for (const url of daftarWasm) {
    const res = await request.get(url);
    expect(res.status(), url).toBe(200);
    expect(res.headers()["content-type"] ?? "", url).toContain(
      "application/wasm",
    );
  }

  const sw = await request.get("/sw.js");
  expect(sw.status()).toBe(200);
  expect(sw.headers()["cache-control"] ?? "").toContain("no-cache");

  const manifest = await request.get("/manifest.webmanifest");
  expect(manifest.status()).toBe(200);
  expect(manifest.headers()["content-type"] ?? "").toContain(
    "application/manifest+json",
  );
  expect(manifest.headers()["cache-control"] ?? "").toContain("no-cache");

  const roomId = randomBytes(16).toString("hex");
  const api = await request.get(`/api/v1/vault/${roomId}`);
  expect(api.status()).toBe(401);
  const headerApi = api.headers();
  expect(headerApi["cache-control"]).toBe("no-store");
  expect(headerApi["x-content-type-options"]).toBe("nosniff");
  expect(headerApi["referrer-policy"]).toBe("no-referrer");
  expect(headerApi["content-security-policy"]).toBeUndefined();
  expect(await api.text()).toBe('{"error":"UNAUTHORIZED"}');
});

test("manifest dan ikon dapat dipasang", async ({ page, request }) => {
  const res = await request.get("/manifest.webmanifest");
  expect(res.status()).toBe(200);
  const manifest = (await res.json()) as {
    display?: string;
    start_url?: string;
    icons?: Array<{
      src?: string;
      sizes?: string;
      type?: string;
      purpose?: string;
    }>;
  };
  expect(manifest.display).toBe("standalone");
  expect(manifest.start_url).toBe("/");

  const ukuran = (ikon: { sizes?: string }) =>
    String(ikon.sizes ?? "")
      .trim()
      .split(/\s+/);
  const ikon = (manifest.icons ?? []).filter(
    (i) => typeof i.src === "string" && i.src.length > 0,
  );
  expect(
    ikon.some((i) => ukuran(i).includes("192x192")),
    "ikon 192x192",
  ).toBe(true);
  expect(
    ikon.some((i) => ukuran(i).includes("512x512")),
    "ikon 512x512",
  ).toBe(true);
  expect(
    ikon.some(
      (i) =>
        String(i.purpose ?? "")
          .toLowerCase()
          .split(/\s+/)
          .includes("maskable") && ukuran(i).includes("512x512"),
    ),
    "ikon maskable 512x512",
  ).toBe(true);

  for (const i of ikon) {
    const src = i.src as string;
    const ikonRes = await request.get(src);
    expect(ikonRes.status(), src).toBe(200);
    expect(ikonRes.headers()["content-type"] ?? "", src).toContain("image/png");
    const png = await ikonRes.body();
    const { lebar, tinggi } = bacaIhdrPng(png);
    expect(ukuran(i), src).toContain(`${lebar}x${tinggi}`);
    expect(["192x192", "512x512"], src).toContain(`${lebar}x${tinggi}`);
  }

  await page.goto("/");
  await tungguSwAktif(page);
  const registrasi = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    return {
      active: reg.active !== null,
      scriptURL: reg.active?.scriptURL ?? null,
      scope: reg.scope,
    };
  });
  expect(registrasi.active).toBe(true);
  expect(registrasi.scriptURL).toBe(`${BASE_URL}/sw.js`);
  expect(registrasi.scope).toBe(`${BASE_URL}/`);
});

test("peluncuran offline dan /api tidak pernah di-cache", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await tungguSwAktif(page);
  if (!(await page.evaluate(() => navigator.serviceWorker.controller !== null))) {
    await page.reload();
  }
  await expect
    .poll(
      () => page.evaluate(() => navigator.serviceWorker.controller !== null),
      { timeout: 60_000 },
    )
    .toBe(true);
  await expect(page.getByTestId("layar-buat")).toBeVisible(SLOW);

  try {
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByTestId("layar-buat")).toBeVisible(SLOW);

    const cache = await page.evaluate(async () => {
      const nama = await caches.keys();
      const url: string[] = [];
      for (const n of nama) {
        const c = await caches.open(n);
        for (const req of await c.keys()) url.push(req.url);
      }
      return { nama, url };
    });
    expect(cache.nama.length, "cache service worker ada").toBeGreaterThan(0);
    expect(cache.url.length, "isi cache service worker ada").toBeGreaterThan(0);
    for (const url of cache.url) {
      expect(new URL(url).pathname.startsWith("/api/"), url).toBe(false);
      expect(url, url).not.toContain("/api/");
    }

    const hasilFetch = await page.evaluate(async () => {
      try {
        await fetch(`/api/v1/vault/${"0".repeat(32)}`);
        return "terpenuhi";
      } catch {
        return "ditolak";
      }
    });
    expect(hasilFetch).toBe("ditolak");
  } finally {
    await context.setOffline(false);
  }
});

test("WASM berjalan tanpa pelanggaran CSP", async ({ page }) => {
  await page.addInitScript(() => {
    const daftar: Array<Record<string, unknown>> = [];
    (window as unknown as { __csp: unknown[] }).__csp = daftar;
    document.addEventListener("securitypolicyviolation", (event) => {
      daftar.push({
        directive: event.violatedDirective,
        effectiveDirective: event.effectiveDirective,
        blockedURI: event.blockedURI,
        sourceFile: event.sourceFile,
        lineNumber: event.lineNumber,
      });
    });
  });
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const responsesGagal: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  page.on("response", (res) => {
    if (res.status() >= 400) responsesGagal.push(`${res.status()} ${res.url()}`);
  });

  await page.goto("/");
  await expect(page.getByTestId("layar-buat")).toBeVisible(SLOW);
  await page.getByTestId("input-kata-sandi-induk").fill(MASTER);
  await page.getByTestId("input-ulangi").fill(MASTER);
  await page.getByTestId("cek-paham").check();
  await page.getByTestId("tombol-buat").click();
  await expect(page.getByTestId("layar-brankas")).toBeVisible(SLOW);
  await expect(page.getByTestId("daftar-kosong")).toBeVisible(SLOW);
  await page.waitForTimeout(500);

  const pelanggaran = await page.evaluate(
    () => (window as unknown as { __csp?: unknown[] }).__csp ?? [],
  );
  expect(pelanggaran).toEqual([]);
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
  expect(responsesGagal).toEqual([]);
});

test("tidak ada plaintext atau origin eksternal saat sinkronisasi belum aktif", async ({
  page,
  context,
}) => {
  const permintaan: string[] = [];
  context.on("request", (req) => permintaan.push(req.url()));

  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const judul = `Rahasia ${suffix}`;
  const sandi = `Sandi-${suffix}-Kuat-9!x`;
  const pengguna = `pengguna-${suffix}@contoh.id`;

  await page.goto("/");
  await expect(page.getByTestId("layar-buat")).toBeVisible(SLOW);
  await page.getByTestId("input-kata-sandi-induk").fill(MASTER);
  await page.getByTestId("input-ulangi").fill(MASTER);
  await page.getByTestId("cek-paham").check();
  await page.getByTestId("tombol-buat").click();
  await expect(page.getByTestId("layar-brankas")).toBeVisible(SLOW);

  await page.getByTestId("tombol-tambah").click();
  const form = page.getByTestId("formulir-entri");
  await expect(form).toBeVisible(FAST);
  await form.getByTestId("input-judul").fill(judul);
  await form.getByTestId("input-username").fill(pengguna);
  await form.getByTestId("input-password").fill(sandi);
  await form.getByTestId("input-url").fill("https://contoh.id");
  await form.getByTestId("tombol-simpan").click();
  const detail = page.getByTestId("detail-entri");
  await expect(detail).toBeVisible(SLOW);
  await expect(detail).toContainText(judul);
  await detail.getByTestId("tombol-kembali").click();
  await expect(detail).toHaveCount(0, FAST);
  await expect(page.getByTestId("kartu-entri")).toHaveCount(1, SLOW);

  // Kunci lalu buka lagi dengan kata sandi induk.
  await page.getByTestId("tombol-kunci").click();
  await expect(page.getByTestId("layar-kunci")).toBeVisible(FAST);
  await page.getByTestId("input-buka").fill(MASTER);
  await page.getByTestId("tombol-buka").click();
  await expect(page.getByTestId("layar-brankas")).toBeVisible(SLOW);
  await expect(page.getByTestId("kartu-entri")).toHaveCount(1, SLOW);

  await page.waitForTimeout(1_000);

  expect(permintaan.length).toBeGreaterThan(0);
  for (const url of permintaan) {
    const u = new URL(url);
    expect(u.origin, url).toBe(BASE_URL);
    expect(u.pathname.startsWith("/api/"), url).toBe(false);
  }

  const storage = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("kuroveil-web");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const stores = Array.from(db.objectStoreNames);
    const kunci: Record<string, IDBValidKey[]> = {};
    const nilai: string[] = [];
    for (const nama of stores) {
      const tx = db.transaction(nama, "readonly");
      const store = tx.objectStore(nama);
      const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
        const r = store.getAllKeys();
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
      const values = await new Promise<unknown[]>((resolve, reject) => {
        const r = store.getAll();
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
      kunci[nama] = keys;
      for (const v of values) nilai.push(JSON.stringify(v));
    }
    db.close();
    const localKeys = Object.keys(localStorage);
    const sessionKeys = Object.keys(sessionStorage);
    return {
      stores,
      kunci,
      dump: nilai.join("\n"),
      localStorageKeys: localKeys,
      localStorageDump: localKeys
        .map((k) => `${k}=${localStorage.getItem(k) ?? ""}`)
        .join("\n"),
      sessionStorageKeys: sessionKeys,
      sessionStorageDump: sessionKeys
        .map((k) => `${k}=${sessionStorage.getItem(k) ?? ""}`)
        .join("\n"),
    };
  });

  expect([...storage.stores].sort()).toEqual([
    "envelope",
    "syncMeta",
    "throttle",
  ]);
  for (const nama of Object.keys(storage.kunci)) {
    for (const key of storage.kunci[nama]) {
      expect(key, `kunci store ${nama}`).toBe("current");
    }
  }
  expect(storage.kunci.envelope ?? []).toEqual(["current"]);
  expect(storage.dump.length).toBeGreaterThan(0);

  for (const rahasia of [judul, sandi, pengguna]) {
    expect(storage.dump).not.toContain(rahasia);
    expect(storage.localStorageDump).not.toContain(rahasia);
    expect(storage.sessionStorageDump).not.toContain(rahasia);
  }
  expect(storage.dump).not.toContain('"title"');
  expect(storage.dump).not.toContain('"entries"');
  expect(
    storage.localStorageKeys.filter((k) => k !== "kuroveil-prefs"),
  ).toEqual([]);
  expect(storage.sessionStorageKeys).toEqual([]);
});
