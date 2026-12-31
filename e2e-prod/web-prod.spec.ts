import { createHmac, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";

const CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const FAST = { timeout: 15_000 };
const SLOW = { timeout: 60_000 };
const CODE_PATTERN = /^KV1\.([0-9a-f]{32})\.([A-Za-z0-9_-]{43})$/;

interface ApiCall {
  method: string;
  url: string;
  path: string;
  body: string | null;
}

interface ApiResponseLog {
  status: number;
  path: string;
  cacheControl: string | undefined;
}

test.describe.configure({ mode: "serial" });

function sandiUji(): string {
  return `Sandi-Uji-${randomBytes(12).toString("base64url")}!`;
}

function judulUnik(awalan: string): string {
  return `${awalan} ${randomBytes(4).toString("hex")}`;
}

function sandiEntriUnik(awalan: string): string {
  return `${awalan}-${randomBytes(9).toString("base64url")}!`;
}

async function konteksBaru(browser: Browser): Promise<BrowserContext> {
  return browser.newContext({
    viewport: { width: 1280, height: 900 },
    reducedMotion: "reduce",
  });
}

function kartu(page: Page): Locator {
  return page.getByTestId("kartu-entri");
}

function kartuBerjudul(page: Page, judul: string): Locator {
  return kartu(page).filter({ has: page.getByText(judul, { exact: true }) });
}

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

async function bacaPelanggaranCsp(page: Page): Promise<unknown[]> {
  return page.evaluate(
    () =>
      (window as unknown as { __kuroveilCsp?: unknown[] }).__kuroveilCsp ??
      [],
  );
}

async function buatBrankas(page: Page, sandi: string): Promise<void> {
  await expect(page.getByTestId("layar-buat")).toBeVisible(SLOW);
  await page.getByTestId("input-kata-sandi-induk").fill(sandi);
  await page.getByTestId("input-ulangi").fill(sandi);
  await page.getByTestId("cek-paham").check();
  await page.getByTestId("tombol-buat").click();
  await expect(page.getByTestId("layar-brankas")).toBeVisible(SLOW);
}

async function tambahLogin(
  page: Page,
  input: { judul: string; pengguna: string; sandi: string; url: string },
): Promise<void> {
  await page.getByTestId("tombol-tambah").click();
  const form = page.getByTestId("formulir-entri");
  await expect(form).toBeVisible(FAST);
  await form.getByTestId("input-judul").fill(input.judul);
  await form.getByTestId("input-username").fill(input.pengguna);
  await form.getByTestId("input-password").fill(input.sandi);
  await form.getByTestId("input-url").fill(input.url);
  await form.getByTestId("tombol-simpan").click();
  const detail = page.getByTestId("detail-entri");
  await expect(detail).toBeVisible(SLOW);
  await expect(detail).toContainText(input.judul);
  await detail.getByTestId("tombol-kembali").click();
  await expect(detail).toHaveCount(0, FAST);
  await expect(kartuBerjudul(page, input.judul)).toHaveCount(1, SLOW);
}

async function bukaBrankas(
  page: Page,
  sandi: string,
  jumlahKartu: number,
): Promise<void> {
  await expect(page.getByTestId("layar-kunci")).toBeVisible(FAST);
  await page.getByTestId("input-buka").fill(sandi);
  await page.getByTestId("tombol-buka").click();
  await expect(page.getByTestId("layar-brankas")).toBeVisible(SLOW);
  await expect(kartu(page)).toHaveCount(jumlahKartu, SLOW);
}

async function bukaPengaturan(page: Page): Promise<void> {
  const panel = page.getByTestId("panel-pengaturan");
  if ((await panel.count()) === 0) {
    await page.getByTestId("tombol-pengaturan").click();
  }
  await expect(panel).toBeVisible(FAST);
}

async function tutupPengaturan(page: Page): Promise<void> {
  const panel = page.getByTestId("panel-pengaturan");
  if ((await panel.count()) === 0) return;
  await page.getByTestId("tombol-selesai-pengaturan").click();
  await expect(panel).toHaveCount(0, FAST);
}

async function eksporCadangan(page: Page, sandi: string): Promise<string> {
  await bukaPengaturan(page);
  await page.getByTestId("tombol-ekspor-cadangan-pengaturan").click();
  const dialog = page.getByTestId("dialog-ekspor-cadangan");
  await expect(dialog).toBeVisible(FAST);
  await dialog.getByTestId("input-sandi-ekspor").fill(sandi);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    dialog.getByTestId("tombol-ekspor-cadangan").click(),
  ]);
  await expect(dialog).toHaveCount(0, SLOW);
  const berkas = await download.path();
  expect(berkas).not.toBeNull();
  const isi = readFileSync(berkas as string, "utf8");
  expect(download.suggestedFilename()).toMatch(/\.json$/);
  await tutupPengaturan(page);
  return isi;
}

async function kirimSandiInduk(page: Page, sandi: string): Promise<void> {
  const dialog = page.getByTestId("dialog-kata-sandi-induk");
  await expect(dialog).toBeVisible(FAST);
  const input = dialog.getByTestId("input-sandi-induk");
  const submit = dialog.getByTestId("tombol-kirim-sandi-induk");
  await expect(submit).toBeEnabled(SLOW);
  await input.fill(sandi);
  await submit.click();

  const hasil = await Promise.race([
    dialog
      .waitFor({ state: "detached", timeout: 30_000 })
      .then(() => "tutup" as const),
    dialog
      .getByTestId("galat-sandi-induk")
      .waitFor({ state: "visible", timeout: 30_000 })
      .then(() => "galat" as const),
  ]).catch(() => "tunggu" as const);

  if (hasil === "tutup") {
    await expect(dialog).toHaveCount(0, FAST);
    return;
  }
  if (hasil === "tunggu") {
    await expect(dialog).toHaveCount(0, SLOW);
    return;
  }

  const pesan = (
    (await dialog.getByTestId("galat-sandi-induk").textContent()) ?? ""
  ).trim();
  if (!pesan.includes("Sinkronisasi sedang berjalan")) {
    throw new Error(`Dialog kata sandi gagal: ${pesan}`);
  }
  const tombolSync = page.getByTestId("tombol-sinkronkan-sekarang");
  if ((await tombolSync.count()) > 0) {
    await expect(tombolSync).toBeEnabled(SLOW);
  }
  await expect(input).toBeEnabled(SLOW);
  await input.fill(sandi);
  await submit.click();
  await expect(dialog).toHaveCount(0, SLOW);
}

async function aktifkanSinkronisasi(
  page: Page,
  sandi: string,
): Promise<string> {
  await bukaPengaturan(page);
  await page.getByTestId("tombol-aktifkan-sinkronisasi").click();
  await kirimSandiInduk(page, sandi);
  await expect(page.getByTestId("status-sinkronisasi")).toHaveText(
    "Tersinkron",
    SLOW,
  );
  await page.getByTestId("tombol-lihat-kode").click();
  await kirimSandiInduk(page, sandi);
  const kodeEl = page.getByTestId("kode-penghubung");
  await expect(kodeEl).toHaveText(CODE_PATTERN, SLOW);
  const kode = ((await kodeEl.textContent()) ?? "").trim();
  await tutupPengaturan(page);
  return kode;
}

async function gabungBrankas(
  page: Page,
  kode: string,
  sandi: string,
): Promise<void> {
  await expect(page.getByTestId("layar-buat")).toBeVisible(SLOW);
  await page.getByTestId("tombol-kode-penghubung").click();
  const dialog = page.getByTestId("dialog-kode-penghubung");
  await expect(dialog).toBeVisible(FAST);
  await dialog.getByTestId("input-kode-penghubung").fill(kode);
  await dialog.getByTestId("tombol-gabung-kode").click();
  const prompt = page.getByTestId("dialog-kata-sandi-induk");
  await expect(prompt).toBeVisible(SLOW);
  await expect(prompt).toContainText("Kata sandi induk brankas cloud");
  await prompt.getByTestId("input-sandi-induk").fill(sandi);
  await prompt.getByTestId("tombol-kirim-sandi-induk").click();
  await expect(prompt).toHaveCount(0, SLOW);
  await expect(page.getByTestId("layar-brankas")).toBeVisible(SLOW);
}

async function sinkronSekarang(page: Page): Promise<void> {
  const dibukaLihat = (await page.getByTestId("panel-pengaturan").count()) === 0;
  if (dibukaLihat) await bukaPengaturan(page);
  const tombol = page.getByTestId("tombol-sinkronkan-sekarang");
  await expect(tombol).toBeEnabled(SLOW);
  const respons = page.context().waitForEvent("response", {
    predicate: (response) =>
      new URL(response.url()).pathname.startsWith("/api/v1/vault/"),
    timeout: SLOW.timeout,
  });
  await tombol.click();
  await respons;
  await expect(page.getByTestId("status-sinkronisasi")).toHaveText(
    "Tersinkron",
    SLOW,
  );
  await expect(tombol).toBeEnabled(FAST);
  if (dibukaLihat) await tutupPengaturan(page);
}

function pantauApi(context: BrowserContext): {
  requests: ApiCall[];
  responses: ApiResponseLog[];
} {
  const requests: ApiCall[] = [];
  const responses: ApiResponseLog[] = [];
  context.on("request", (request) => {
    const url = new URL(request.url());
    if (!url.pathname.startsWith("/api/")) return;
    requests.push({
      method: request.method(),
      url: request.url(),
      path: url.pathname,
      body: request.postData(),
    });
  });
  context.on("response", (response) => {
    const url = new URL(response.url());
    if (!url.pathname.startsWith("/api/")) return;
    responses.push({
      status: response.status(),
      path: url.pathname,
      cacheControl: response.headers()["cache-control"],
    });
  });
  return { requests, responses };
}

function kunciAuth(keyCode: string, roomId: string): string {
  const kunci = Buffer.from(keyCode, "base64url");
  return createHmac("sha256", kunci)
    .update(`kuroveil/v1/sync-auth${roomId}`)
    .digest("base64url");
}

test("header, PWA, alur lokal, dan cadangan tanpa sync", async ({
  browser,
  request,
}) => {
  const halaman = await request.get("/");
  expect(halaman.status()).toBe(200);
  const header = halaman.headers();
  expect(header["content-security-policy"]).toBe(CSP);
  expect(header["x-content-type-options"]).toBe("nosniff");
  expect(header["referrer-policy"]).toBe("no-referrer");
  expect(header["permissions-policy"]).toBe(
    "camera=(), microphone=(), geolocation=()",
  );

  const api = await request.get(`/api/v1/vault/${randomBytes(16).toString("hex")}`);
  expect(api.status()).toBe(401);
  const headerApi = api.headers();
  expect(headerApi["cache-control"]).toBe("no-store");
  expect(headerApi["x-content-type-options"]).toBe("nosniff");
  expect(headerApi["referrer-policy"]).toBe("no-referrer");
  expect(headerApi["content-security-policy"]).toBeUndefined();
  expect(await api.text()).toBe('{"error":"UNAUTHORIZED"}');

  const manifestRes = await request.get("/manifest.webmanifest");
  expect(manifestRes.status()).toBe(200);
  const manifest = (await manifestRes.json()) as {
    display?: string;
    start_url?: string;
    icons?: Array<{ src?: string; sizes?: string; type?: string }>;
  };
  expect(manifest.display).toBe("standalone");
  expect(manifest.start_url).toBe("/");
  const ikon = (manifest.icons ?? []).filter(
    (i) => typeof i.src === "string" && i.src.length > 0,
  );
  expect(ikon.some((i) => i.sizes === "192x192"), "ikon 192x192").toBe(true);
  expect(ikon.some((i) => i.sizes === "512x512"), "ikon 512x512").toBe(true);
  for (const i of ikon) {
    const src = i.src as string;
    const ikonRes = await request.get(src);
    expect(ikonRes.status(), src).toBe(200);
    expect(ikonRes.headers()["content-type"] ?? "", src).toContain("image/png");
    const { lebar, tinggi } = bacaIhdrPng(await ikonRes.body());
    expect(i.sizes, src).toContain(`${lebar}x${tinggi}`);
  }

  const context = await konteksBaru(browser);
  try {
    const page = await context.newPage();
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const pelanggaran: unknown[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(String(err)));
    await page.addInitScript(() => {
      const w = window as unknown as { __kuroveilCsp?: unknown[] };
      w.__kuroveilCsp = [];
      document.addEventListener("securitypolicyviolation", (event) => {
        w.__kuroveilCsp?.push({
          directive: event.effectiveDirective,
          blockedURI: event.blockedURI,
          sourceFile: event.sourceFile,
          lineNumber: event.lineNumber,
        });
      });
    });

    const sandi = sandiUji();
    const judul = judulUnik("Produksi Lokal");
    const sandiEntri = sandiEntriUnik("Entri");
    const pengguna = `pengguna-${randomBytes(4).toString("hex")}@contoh.id`;

    await page.goto("/");
    await expect(page.getByTestId("layar-buat")).toBeVisible(SLOW);
    await tungguSwAktif(page);
    const registrasi = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      return {
        active: reg.active !== null,
        scriptURL: reg.active?.scriptURL ?? null,
        scope: reg.scope,
      };
    });
    const origin = new URL(page.url()).origin;
    expect(registrasi.active).toBe(true);
    expect(registrasi.scriptURL).toBe(`${origin}/sw.js`);
    expect(registrasi.scope).toBe(`${origin}/`);
    pelanggaran.push(...(await bacaPelanggaranCsp(page)));

    await buatBrankas(page, sandi);
    await tambahLogin(page, {
      judul,
      pengguna,
      sandi: sandiEntri,
      url: "https://contoh.id",
    });
    pelanggaran.push(...(await bacaPelanggaranCsp(page)));

    await page.reload();
    await expect(page.getByTestId("layar-kunci")).toBeVisible(SLOW);
    await expect(page.getByTestId("layar-brankas")).toHaveCount(0);
    await expect(page.getByTestId("daftar-entri")).toHaveCount(0);
    await expect(kartu(page)).toHaveCount(0);
    await bukaBrankas(page, sandi, 1);
    await expect(kartuBerjudul(page, judul)).toHaveCount(1);
    pelanggaran.push(...(await bacaPelanggaranCsp(page)));

    const backupJson = await eksporCadangan(page, sandi);
    const backup = JSON.parse(backupJson) as unknown;
    expect(backup).toBeTruthy();
    expect(typeof backup).toBe("object");
    for (const terlarang of [
      '"roomId"',
      '"key"',
      '"pendingKey"',
      '"title"',
      judul,
      sandiEntri,
    ]) {
      expect(backupJson).not.toContain(terlarang);
    }
    pelanggaran.push(...(await bacaPelanggaranCsp(page)));

    expect(pelanggaran).toEqual([]);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("sinkronisasi dua browser dan pembersihan ruang", async ({
  browser,
  request,
}) => {
  const master = sandiUji();
  const judulA = "Produksi A";
  const judulB = "Produksi B";
  const sandiA = sandiEntriUnik("Sandi-A");
  const sandiB = sandiEntriUnik("Sandi-B");

  let contextA: BrowserContext | null = null;
  let contextB: BrowserContext | null = null;
  let roomId: string | null = null;
  let authKey: string | null = null;
  let ruangTerhapus = false;

  try {
    contextA = await konteksBaru(browser);
    contextB = await konteksBaru(browser);
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();
    const apiA = pantauApi(contextA);
    const apiB = pantauApi(contextB);

    await pageA.goto("/");
    await buatBrankas(pageA, master);
    await tambahLogin(pageA, {
      judul: judulA,
      pengguna: "a@contoh.id",
      sandi: sandiA,
      url: "https://a.contoh.id",
    });
    const kode = await aktifkanSinkronisasi(pageA, master);
    const cocok = CODE_PATTERN.exec(kode);
    if (cocok !== null) {
      roomId = cocok[1];
      authKey = kunciAuth(cocok[2], roomId);
    }
    expect(cocok, "format Kode Penghubung").not.toBeNull();
    const idRuang = roomId as string;
    const kunciAuthRuang = authKey as string;

    await pageB.goto("/");
    await gabungBrankas(pageB, kode, master);
    await expect(kartuBerjudul(pageB, judulA)).toHaveCount(1, SLOW);

    await tambahLogin(pageB, {
      judul: judulB,
      pengguna: "b@contoh.id",
      sandi: sandiB,
      url: "https://b.contoh.id",
    });
    await sinkronSekarang(pageB);
    await sinkronSekarang(pageA);
    await expect(kartuBerjudul(pageA, judulB)).toHaveCount(1, SLOW);
    await expect(kartu(pageA)).toHaveCount(2, SLOW);

    const sebelum = await request.get(`/api/v1/vault/${idRuang}`, {
      headers: { Authorization: `Bearer ${kunciAuthRuang}` },
    });
    expect(sebelum.status()).toBe(200);
    await sebelum.dispose();

    await bukaPengaturan(pageA);
    await pageA.getByTestId("tombol-matikan-sinkronisasi").click();
    const konfirmasi = pageA.getByTestId("dialog-konfirmasi");
    await expect(konfirmasi).toBeVisible(FAST);
    await expect(konfirmasi).toContainText("Matikan sinkronisasi?");
    await konfirmasi.getByTestId("tombol-konfirmasi").click();
    await kirimSandiInduk(pageA, master);
    await expect(
      pageA.getByTestId("tombol-aktifkan-sinkronisasi"),
    ).toBeVisible(SLOW);
    await expect(pageA.getByTestId("status-sinkronisasi")).toHaveCount(0, FAST);
    await tutupPengaturan(pageA);
    await expect(kartuBerjudul(pageA, judulA)).toHaveCount(1, FAST);
    await expect(kartuBerjudul(pageA, judulB)).toHaveCount(1, FAST);
    await expect(kartu(pageA)).toHaveCount(2, FAST);

    const sesudah = await request.get(`/api/v1/vault/${idRuang}`, {
      headers: { Authorization: `Bearer ${kunciAuthRuang}` },
    });
    expect(sesudah.status()).toBe(401);
    expect(sesudah.headers()["cache-control"]).toBe("no-store");
    ruangTerhapus = true;

    const semuaPermintaan = [...apiA.requests, ...apiB.requests];
    const semuaRespons = [...apiA.responses, ...apiB.responses];
    expect(semuaPermintaan.length).toBeGreaterThan(0);
    expect(semuaRespons.length).toBeGreaterThan(0);
    expect(
      semuaPermintaan.some(
        (call) => call.method === "PUT" && call.body !== null,
      ),
    ).toBe(true);
    const polos = [judulA, judulB, sandiA, sandiB];
    for (const call of semuaPermintaan) {
      expect(call.path.startsWith("/api/v1/vault/")).toBe(true);
      for (const teks of [...polos, '"title"', '"password"', '"entries"']) {
        expect(call.body ?? "").not.toContain(teks);
        expect(decodeURIComponent(call.url)).not.toContain(teks);
      }
    }
    for (const response of semuaRespons) {
      expect(
        response.cacheControl,
        `${response.status} ${response.path}`,
      ).toBe("no-store");
    }
  } finally {
    await Promise.all([
      contextA?.close().catch(() => undefined),
      contextB?.close().catch(() => undefined),
    ]);
    if (roomId !== null && authKey !== null && !ruangTerhapus) {
      try {
        const sebelumHapus = await request.get(`/api/v1/vault/${roomId}`, {
          headers: { Authorization: `Bearer ${authKey}` },
        });
        const statusHapus = sebelumHapus.status();
        // Cloudflare bisa mengirim ETag lemah (W/"N"); server hanya menerima "N".
        const etag = (sebelumHapus.headers()["etag"] ?? "").replace(/^W\//, "");
        await sebelumHapus.dispose();
        if (statusHapus === 200 && /^"\d+"$/.test(etag)) {
          await request.delete(`/api/v1/vault/${roomId}`, {
            headers: {
              Authorization: `Bearer ${authKey}`,
              "If-Match": etag,
            },
          });
        }
      } catch {
        // Pembersihan upaya terbaik tidak boleh menutupi galat tes.
      }
    }
  }
});

test("offline setelah kunjungan pertama di produksi", async ({ browser }) => {
  const context = await konteksBaru(browser);
  try {
    const page = await context.newPage();
    await page.goto("/");
    await tungguSwAktif(page);
    if (
      !(await page.evaluate(
        () => navigator.serviceWorker.controller !== null,
      ))
    ) {
      await page.reload();
    }
    await expect
      .poll(
        () =>
          page.evaluate(() => navigator.serviceWorker.controller !== null),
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
      expect(cache.url.length, "isi cache service worker ada").toBeGreaterThan(
        0,
      );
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
  } finally {
    await context.close();
  }
});
