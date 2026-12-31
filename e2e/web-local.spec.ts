import { readFileSync } from "node:fs";
import {
  expect,
  test,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";

const BASE_URL = "http://localhost:4173";
const OLD_MASTER = "Rahasia-Kuroveil-2026!";
const NEW_MASTER = "Sandi-Induk-Baru-2026!";
const LOGIN_TITLE = "GitHub Kantor";
const LOGIN_USERNAME = "raka@kantor.id";
const LOGIN_PASSWORD = "Sandi-Login-Kuat-9!x";
const LOGIN_URL = "https://github.com/kantor";
const TOTP_TITLE = "Email Kantor";
const TOTP_PASSWORD = "Sandi-Email-Kuat-8#y";
const TOTP_SECRET = "JBSWY3DPEHPK3PXP";
const IMPORT_CSV = [
  "name,username,password,url",
  "Figma Kantor,desain@kantor.id,Figma-Pass-123!,https://figma.com",
  "Notion Tim,raka@kantor.id,Notion-Pass-456!,https://notion.so",
  "",
].join("\n");

const SLOW = { timeout: 60_000 };
const FAST = { timeout: 15_000 };

let context: BrowserContext;
let page: Page;
const apiRequests: string[] = [];

function watchApiRequests(target: Page) {
  target.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) {
      apiRequests.push(request.url());
    }
  });
}

function cards(target: Page): Locator {
  return target.getByTestId("kartu-entri");
}

function cardByTitle(target: Page, title: string): Locator {
  return cards(target).filter({
    has: target.getByText(title, { exact: true }),
  });
}

async function expectUnlocked(target: Page, count: number) {
  await expect(target.getByTestId("layar-brankas")).toBeVisible(SLOW);
  await expect(cards(target)).toHaveCount(count, SLOW);
}

async function unlockWith(target: Page, password: string, count?: number) {
  await expect(target.getByTestId("layar-kunci")).toBeVisible(FAST);
  await target.getByTestId("input-buka").fill(password);
  await target.getByTestId("tombol-buka").click();
  if (count === undefined) {
    await expect(target.getByTestId("layar-brankas")).toBeVisible(SLOW);
  } else {
    await expectUnlocked(target, count);
  }
}

async function verifyMaster(target: Page, password: string) {
  const sheet = target.getByTestId("lembar-verifikasi");
  await expect(sheet).toBeVisible(FAST);
  await expect(sheet.getByTestId("tombol-gunakan-sidik-jari")).toHaveCount(0);
  await sheet.getByTestId("input-verifikasi-kata-sandi").fill(password);
  await sheet.getByTestId("tombol-verifikasi").click();
  await expect(sheet).toHaveCount(0, SLOW);
}

async function closeDetail(target: Page) {
  await target.getByTestId("tombol-kembali").click();
  await expect(target.getByTestId("detail-entri")).toHaveCount(0);
}

async function addLogin(
  target: Page,
  input: {
    title: string;
    username: string;
    password: string;
    url: string;
    totpSecret?: string;
  },
) {
  await target.getByTestId("tombol-tambah").click();
  const form = target.getByTestId("formulir-entri");
  await expect(form).toBeVisible(FAST);
  await form.getByTestId("input-judul").fill(input.title);
  await form.getByTestId("input-username").fill(input.username);
  await form.getByTestId("input-password").fill(input.password);
  await form.getByTestId("input-url").fill(input.url);
  if (input.totpSecret !== undefined) {
    await form.getByTestId("input-totp-aktif").check();
    await form.getByTestId("input-totp-rahasia").fill(input.totpSecret);
  }
  await form.getByTestId("tombol-simpan").click();
  const detail = target.getByTestId("detail-entri");
  await expect(detail).toBeVisible(SLOW);
  await expect(detail).toContainText(input.title);
}

async function openSettings(target: Page) {
  await target.getByTestId("tombol-pengaturan").click();
  await expect(target.getByTestId("panel-pengaturan")).toBeVisible(FAST);
}

async function closeSettings(target: Page) {
  await target.getByTestId("tombol-selesai-pengaturan").click();
  await expect(target.getByTestId("panel-pengaturan")).toHaveCount(0);
}

async function chooseFile(
  target: Page,
  trigger: Locator,
  file: { name: string; mimeType: string; buffer: Buffer },
) {
  const chooserPromise = target.waitForEvent("filechooser");
  await trigger.click();
  const chooser = await chooserPromise;
  await chooser.setFiles(file);
}

async function readClipboard(target: Page): Promise<string> {
  return target.evaluate(() => navigator.clipboard.readText());
}

test.describe.serial("web lokal", () => {
  test.beforeAll(async ({ browser }) => {
    context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      reducedMotion: "reduce",
    });
    await context.grantPermissions(["clipboard-read", "clipboard-write"], {
      origin: BASE_URL,
    });
    page = await context.newPage();
    watchApiRequests(page);
  });

  test.afterAll(async () => {
    if (context) {
      await context.close();
    }
  });

  test("1. alur lokal utama dari buat brankas sampai ganti kata sandi", async () => {
    await page.goto(`${BASE_URL}/`);
    await expect(page.getByTestId("layar-buat")).toBeVisible(SLOW);
    await page.getByTestId("input-kata-sandi-induk").fill(OLD_MASTER);
    await page.getByTestId("input-ulangi").fill(OLD_MASTER);
    await page.getByTestId("cek-paham").check();
    await page.getByTestId("tombol-buat").click();
    await expectUnlocked(page, 0);
    await expect(page.getByTestId("daftar-kosong")).toBeVisible(FAST);

    // Tambah entri Login pertama.
    await addLogin(page, {
      title: LOGIN_TITLE,
      username: LOGIN_USERNAME,
      password: LOGIN_PASSWORD,
      url: LOGIN_URL,
    });
    await closeDetail(page);
    await expect(cards(page)).toHaveCount(1);
    await expect(cardByTitle(page, LOGIN_TITLE)).toHaveCount(1);

    // Tambah entri Login dengan TOTP, lalu tampilkan kode 6 digit.
    await addLogin(page, {
      title: TOTP_TITLE,
      username: LOGIN_USERNAME,
      password: TOTP_PASSWORD,
      url: "https://mail.kantor.id",
      totpSecret: TOTP_SECRET,
    });
    await page.getByTestId("tombol-tampilkan-totp").click();
    await verifyMaster(page, OLD_MASTER);
    const totpValue = page.getByTestId("nilai-totp");
    await expect(totpValue).toBeVisible(FAST);
    await expect(totpValue).toHaveText(/^\d{6}$/);
    await closeDetail(page);
    await expect(cards(page)).toHaveCount(2);

    // Cari, buka detail, verifikasi kata sandi induk, lalu salin rahasia.
    const search = page.getByTestId("input-cari");
    await search.fill("GitHub");
    await expect(cards(page)).toHaveCount(1);
    await expect(cardByTitle(page, LOGIN_TITLE)).toHaveCount(1);
    await search.fill("");
    await expect(cards(page)).toHaveCount(2);

    await cardByTitle(page, LOGIN_TITLE).locator("button").first().click();
    const detail = page.getByTestId("detail-entri");
    await expect(detail).toBeVisible(FAST);
    await expect(detail).toContainText(LOGIN_USERNAME);
    await expect(detail.getByTestId("nilai-url")).toHaveText(LOGIN_URL);

    await detail.getByTestId("tombol-tampilkan-password").click();
    await verifyMaster(page, OLD_MASTER);
    await expect(detail.getByTestId("nilai-password")).toHaveText(LOGIN_PASSWORD);

    await detail.getByTestId("tombol-salin-password").click();
    await expect(page.getByTestId("toast")).toContainText(
      "Kata sandi disalin. Papan klip dikosongkan dalam 20 detik.",
    );
    await expect.poll(() => readClipboard(page)).toBe(LOGIN_PASSWORD);

    await detail.getByTestId("tombol-favorit-detail").click();
    await expect(page.getByTestId("toast")).toContainText(
      "Ditandai sebagai favorit.",
    );
    await expect(detail.getByTestId("lencana-favorit")).toBeVisible();
    await closeDetail(page);

    // Saring favorit lalu urutkan judul.
    await page.getByTestId("chip-favorit").click();
    await expect(cards(page)).toHaveCount(1);
    await expect(cardByTitle(page, LOGIN_TITLE)).toHaveCount(1);
    await page.getByTestId("chip-semua").click();
    await expect(cards(page)).toHaveCount(2);

    // Lepas tanda favorit agar urutan judul murni alfabetis.
    await cardByTitle(page, LOGIN_TITLE).locator("button").first().click();
    await expect(detail).toBeVisible(FAST);
    await detail.getByTestId("tombol-favorit-detail").click();
    await expect(page.getByTestId("toast")).toContainText(
      "Dihapus dari favorit.",
    );
    await closeDetail(page);

    const sort = page.getByTestId("pilih-urutan");
    await sort.selectOption("titleDesc");
    await expect(cards(page).nth(0)).toContainText(LOGIN_TITLE);
    await expect(cards(page).nth(1)).toContainText(TOTP_TITLE);
    await sort.selectOption("titleAsc");
    await expect(cards(page).nth(0)).toContainText(TOTP_TITLE);
    await expect(cards(page).nth(1)).toContainText(LOGIN_TITLE);

    // Generator: kata sandi dan frasa sandi, lalu salin keduanya.
    await page.getByTestId("tombol-tambah").click();
    const form = page.getByTestId("formulir-entri");
    await expect(form).toBeVisible(FAST);
    await form.getByRole("button", { name: "Generator", exact: true }).click();
    const generator = form.getByTestId("panel-generator");
    await expect(generator).toBeVisible(FAST);
    const result = generator.getByTestId("hasil-generator");
    await expect(result).not.toHaveText("", FAST);
    const generatedPassword = (await result.textContent())?.trim() ?? "";
    expect(generatedPassword.length).toBeGreaterThanOrEqual(12);
    await generator.getByRole("button", { name: "Salin", exact: true }).click();
    await expect(page.getByTestId("toast")).toContainText(
      "Teks disalin. Papan klip dikosongkan dalam 20 detik.",
    );
    await expect.poll(() => readClipboard(page)).toBe(generatedPassword);

    await generator
      .getByRole("button", { name: "Frasa sandi", exact: true })
      .click();
    await expect(result).not.toHaveText(generatedPassword, FAST);
    const passphrase = (await result.textContent())?.trim() ?? "";
    expect(passphrase.split("-").length).toBeGreaterThanOrEqual(4);
    await generator.getByRole("button", { name: "Salin", exact: true }).click();
    await expect.poll(() => readClipboard(page)).toBe(passphrase);
    await form.getByTestId("tombol-tutup-entri").click();
    await expect(form).toHaveCount(0);
    await expect(cards(page)).toHaveCount(2);

    // Impor CSV.
    await openSettings(page);
    await chooseFile(page, page.getByTestId("tombol-impor"), {
      name: "impor-kantor.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(IMPORT_CSV, "utf8"),
    });
    const importDialog = page.getByTestId("dialog-impor");
    await expect(importDialog).toBeVisible(FAST);
    await expect(importDialog.getByTestId("impor-bisa")).toContainText("2");
    await importDialog.getByTestId("input-sandi-impor").fill(OLD_MASTER);
    await importDialog.getByTestId("tombol-impor-terapkan").click();
    const importResult = importDialog.getByTestId("hasil-impor");
    await expect(importResult).toBeVisible(SLOW);
    await expect(importResult).toContainText("2 entri diimpor.");
    await importDialog.getByTestId("tombol-tutup-impor").click();
    await expect(importDialog).toHaveCount(0);
    await closeSettings(page);
    await expect(cards(page)).toHaveCount(4);
    for (const title of ["Figma Kantor", "Notion Tim"]) {
      await expect(cardByTitle(page, title)).toHaveCount(1);
    }

    // Ekspor cadangan terenkripsi.
    await openSettings(page);
    await page.getByTestId("tombol-ekspor-cadangan-pengaturan").click();
    const exportDialog = page.getByTestId("dialog-ekspor-cadangan");
    await expect(exportDialog).toBeVisible(FAST);
    await exportDialog.getByTestId("input-sandi-ekspor").fill(OLD_MASTER);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      exportDialog.getByTestId("tombol-ekspor-cadangan").click(),
    ]);
    await expect(exportDialog).toHaveCount(0, SLOW);
    const backupPath = await download.path();
    expect(backupPath).not.toBeNull();
    const backupJson = readFileSync(backupPath as string, "utf8");
    expect(JSON.parse(backupJson)).toBeTruthy();
    expect(download.suggestedFilename()).toMatch(/\.json$/);
    expect(backupJson).not.toContain('"title"');
    expect(backupJson).not.toContain('"roomId"');
    for (const plaintext of [
      LOGIN_TITLE,
      TOTP_TITLE,
      LOGIN_PASSWORD,
      "Figma-Pass-123!",
      LOGIN_USERNAME,
    ]) {
      expect(backupJson).not.toContain(plaintext);
    }

    // Pulihkan mode gabung tidak menambah duplikat.
    await page.getByTestId("tombol-pulihkan-cadangan-pengaturan").click();
    const restoreDialog = page.getByTestId("dialog-pulihkan-cadangan");
    await expect(restoreDialog).toBeVisible(FAST);
    await page.getByText("Gabung dengan brankas ini", { exact: true }).click();
    await expect(restoreDialog.getByTestId("mode-pulihkan-merge")).toBeChecked();
    await chooseFile(page, restoreDialog.getByTestId("tombol-pilih-cadangan"), {
      name: "cadangan.json",
      mimeType: "application/json",
      buffer: Buffer.from(backupJson, "utf8"),
    });
    await restoreDialog.getByTestId("input-sandi-pulihkan").fill(OLD_MASTER);
    await restoreDialog.getByTestId("tombol-pulihkan-cadangan-submit").click();
    const mergeResult = restoreDialog.getByTestId("hasil-gabung");
    await expect(mergeResult).toBeVisible(SLOW);
    await expect(mergeResult).toContainText("0 ditambah");
    await expect(mergeResult).toContainText("0 diperbarui");
    await expect(mergeResult).toContainText("4 tetap");
    await restoreDialog.getByTestId("tombol-tutup-hasil-gabung").click();
    await expect(restoreDialog).toHaveCount(0);
    await closeSettings(page);
    await expect(cards(page)).toHaveCount(4);
    await expect(cardByTitle(page, LOGIN_TITLE)).toHaveCount(1);

    // Ganti kata sandi induk, kunci manual, lalu buka dengan sandi baru.
    await openSettings(page);
    await page.getByTestId("tombol-ganti-sandi-induk").click();
    const changeDialog = page.getByTestId("dialog-ganti-sandi");
    await expect(changeDialog).toBeVisible(FAST);
    await changeDialog.getByTestId("input-sandi-sekarang").fill(OLD_MASTER);
    await changeDialog.getByTestId("input-sandi-baru").fill(NEW_MASTER);
    await changeDialog.getByTestId("input-sandi-ulang").fill(NEW_MASTER);
    await changeDialog.getByTestId("tombol-simpan-sandi-baru").click();
    await expect(page.getByTestId("toast")).toContainText(
      "Kata sandi induk diperbarui.",
      SLOW,
    );
    await expect(changeDialog).toHaveCount(0, SLOW);
    await closeSettings(page);

    await page.getByTestId("tombol-kunci").click();
    await expect(page.getByTestId("layar-kunci")).toBeVisible(FAST);
    await expect(page.getByTestId("tombol-buka-sidik-jari")).toHaveCount(0);
    await expect(page.getByTestId("layar-brankas")).toHaveCount(0);
    await unlockWith(page, NEW_MASTER, 4);

    // Penyimpanan hanya memuat amplop terenkripsi dan preferensi.
    const storage = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("kuroveil-web");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const stores = Array.from(db.objectStoreNames);
      const envelopeJson = await new Promise<string | null>((resolve, reject) => {
        const tx = db.transaction("envelope", "readonly");
        const request = tx.objectStore("envelope").get("current");
        request.onsuccess = () => {
          const row = request.result as { json?: string } | undefined;
          resolve(row?.json ?? null);
        };
        request.onerror = () => reject(request.error);
      });
      db.close();
      return {
        stores,
        envelopeJson,
        localStorageKeys: Object.keys(localStorage),
        prefs: localStorage.getItem("kuroveil-prefs"),
      };
    });
    expect([...storage.stores].sort()).toEqual([
      "envelope",
      "syncMeta",
      "throttle",
    ]);
    expect(storage.envelopeJson).not.toBeNull();
    const envelopeJson = storage.envelopeJson ?? "";
    for (const plaintext of [
      LOGIN_TITLE,
      TOTP_TITLE,
      "Figma Kantor",
      "Notion Tim",
      LOGIN_PASSWORD,
      "Figma-Pass-123!",
      '"title"',
      '"roomId"',
    ]) {
      expect(envelopeJson).not.toContain(plaintext);
    }
    const envelope = JSON.parse(envelopeJson) as Record<string, unknown>;
    expect(envelope).toHaveProperty("payload");
    expect(envelope).not.toHaveProperty("title");
    expect(envelope).not.toHaveProperty("entries");
    expect(storage.localStorageKeys).toEqual(["kuroveil-prefs"]);
    expect(storage.prefs ?? "").not.toContain(LOGIN_TITLE);
    expect(storage.prefs ?? "").not.toContain(LOGIN_PASSWORD);

    expect(apiRequests).toEqual([]);
  });

  test("2. muat ulang halaman mengunci brankas", async () => {
    await page.reload();
    await expect(page.getByTestId("layar-kunci")).toBeVisible(SLOW);
    await expect(page.getByTestId("layar-brankas")).toHaveCount(0);
    await expect(page.getByTestId("daftar-entri")).toHaveCount(0);
    await unlockWith(page, NEW_MASTER, 4);
  });

  test("3. tab kedua terblokir dan bisa mengambil alih", async () => {
    const first = page;
    const second = await context.newPage();
    watchApiRequests(second);
    await second.goto(`${BASE_URL}/`);

    const blocked = second.getByTestId("layar-tab-terblokir");
    await expect(blocked).toBeVisible(SLOW);
    await expect(
      blocked.getByRole("heading", {
        name: "Kuroveil sudah terbuka di tab lain",
      }),
    ).toBeVisible();
    await second
      .getByRole("button", { name: "Ambil alih di tab ini" })
      .click();

    const superseded = first.getByTestId("layar-tab-terblokir");
    await expect(superseded).toBeVisible(SLOW);
    await expect(superseded).toHaveAttribute("data-state", "superseded");
    await expect(
      superseded.getByRole("heading", {
        name: "Tab ini diambil alih tab lain",
      }),
    ).toBeVisible();
    await expect(
      superseded.getByRole("button", { name: "Muat ulang halaman" }),
    ).toBeVisible();
    await expect(first.getByTestId("layar-kunci")).toHaveCount(0);
    await expect(first.getByTestId("layar-brankas")).toHaveCount(0);
    await expect(second.getByTestId("layar-kunci")).toBeVisible(SLOW);
    await unlockWith(second, NEW_MASTER, 4);

    page = second;
    await first.close();
  });

  test("4. tab tersembunyi melewati masa tenggang mengunci brankas", async () => {
    await openSettings(page);
    const grace = page.getByTestId("pilih-kunci-latar-15000");
    await expect(grace).toBeVisible(FAST);
    await page
      .locator('label:has([data-testid="pilih-kunci-latar-15000"])')
      .click();
    await expect(grace).toBeChecked();
    await expect(page.getByTestId("toast")).toContainText(
      "Kunci otomatis diperbarui.",
      SLOW,
    );
    await closeSettings(page);

    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "hidden",
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.waitForTimeout(16_000);
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "visible",
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(page.getByTestId("layar-kunci")).toBeVisible(SLOW);
    await expect(page.getByTestId("layar-brankas")).toHaveCount(0);
    await page.evaluate(() => {
      delete (document as unknown as { visibilityState?: string })
        .visibilityState;
    });
    await unlockWith(page, NEW_MASTER, 4);
  });

  test("5. impor ditolak dengan aman untuk berkas besar, format asing, dan batal", async () => {
    await expect(page.getByTestId("layar-brankas")).toBeVisible(FAST);
    await openSettings(page);
    const importButton = page.getByTestId("tombol-impor");
    const toast = page.getByTestId("toast");
    const importDialog = page.getByTestId("dialog-impor");

    await chooseFile(page, importButton, {
      name: "terlalu-besar.csv",
      mimeType: "text/csv",
      buffer: Buffer.alloc(4 * 1024 * 1024 + 1, 0x61),
    });
    await expect(toast).toContainText(
      "Berkas impor terlalu besar; maksimal 4 MiB dan 2.000 baris.",
      FAST,
    );
    await expect(importDialog).toHaveCount(0);
    await expect(toast).toHaveCount(0, { timeout: 10_000 });

    await chooseFile(page, importButton, {
      name: "rusak.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("foo,bukan,header\n1,2,3\n", "utf8"),
    });
    await expect(toast).toContainText(
      "Format berkas impor tidak didukung.",
      FAST,
    );
    await expect(importDialog).toHaveCount(0);
    await expect(toast).toHaveCount(0, { timeout: 10_000 });

    await chooseFile(page, importButton, {
      name: "asing.json",
      mimeType: "application/json",
      buffer: Buffer.from('{"format":"lain","data":[]}', "utf8"),
    });
    await expect(toast).toContainText(
      "Format berkas impor tidak didukung.",
      FAST,
    );
    await expect(importDialog).toHaveCount(0);
    await expect(toast).toHaveCount(0, { timeout: 10_000 });

    const chooserPromise = page.waitForEvent("filechooser");
    await importButton.click();
    const chooser = await chooserPromise;
    await chooser.element().dispatchEvent("cancel");
    await page.waitForTimeout(300);
    await expect(importDialog).toHaveCount(0);
    await expect(toast).toHaveCount(0);

    await closeSettings(page);
    await expect(cards(page)).toHaveCount(4);
    await expect(cardByTitle(page, LOGIN_TITLE)).toHaveCount(1);
    expect(apiRequests).toEqual([]);
  });
});
