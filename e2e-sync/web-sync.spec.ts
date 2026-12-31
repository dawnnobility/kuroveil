import { readFileSync } from "node:fs";
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";

const MASTER = "Sandi-Induk-Kuroveil-2026!";
const FAST = { timeout: 15_000 };
const SLOW = { timeout: 60_000 };
const CODE_PATTERN = /^KV1\.[0-9a-f]{32}\.[A-Za-z0-9_-]{43}$/;

interface ApiCall {
  method: string;
  url: string;
  path: string;
  authorization: string | null;
  body: string | null;
}

const contexts: BrowserContext[] = [];

test.afterEach(async () => {
  const open = contexts.splice(0);
  await Promise.all(
    open.map((context) => context.close().catch(() => undefined)),
  );
});

function unik(prefix: string): string {
  const stamp = Date.now().toString(36);
  const random = Math.random().toString(36).slice(2, 7);
  return `${prefix} ${stamp}-${random}`;
}

async function createContext(browser: Browser): Promise<BrowserContext> {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    reducedMotion: "reduce",
  });
  contexts.push(context);
  return context;
}

function watchApiRequests(context: BrowserContext): ApiCall[] {
  const calls: ApiCall[] = [];
  context.on("request", (request) => {
    const url = new URL(request.url());
    if (!url.pathname.startsWith("/api/")) return;
    calls.push({
      method: request.method(),
      url: request.url(),
      path: url.pathname,
      authorization: request.headers()["authorization"] ?? null,
      body: request.postData(),
    });
  });
  return calls;
}

function cards(page: Page): Locator {
  return page.getByTestId("kartu-entri");
}

function cardByTitle(page: Page, title: string): Locator {
  return cards(page).filter({ has: page.getByText(title, { exact: true }) });
}

async function createVault(page: Page, password: string): Promise<void> {
  await page.goto("/");
  await expect(page.getByTestId("layar-buat")).toBeVisible(SLOW);
  await page.getByTestId("input-kata-sandi-induk").fill(password);
  await page.getByTestId("input-ulangi").fill(password);
  await page.getByTestId("cek-paham").check();
  await page.getByTestId("tombol-buat").click();
  await expect(page.getByTestId("layar-brankas")).toBeVisible(SLOW);
}

async function addLogin(
  page: Page,
  input: { title: string; username: string; password: string; url: string },
): Promise<void> {
  await page.getByTestId("tombol-tambah").click();
  const form = page.getByTestId("formulir-entri");
  await expect(form).toBeVisible(FAST);
  await form.getByTestId("input-judul").fill(input.title);
  await form.getByTestId("input-username").fill(input.username);
  await form.getByTestId("input-password").fill(input.password);
  await form.getByTestId("input-url").fill(input.url);
  await form.getByTestId("tombol-simpan").click();
  const detail = page.getByTestId("detail-entri");
  await expect(detail).toBeVisible(SLOW);
  await expect(detail).toContainText(input.title);
  await detail.getByTestId("tombol-kembali").click();
  await expect(detail).toHaveCount(0, FAST);
  await expect(cardByTitle(page, input.title)).toHaveCount(1, SLOW);
}

async function verifyMaster(page: Page, password: string): Promise<void> {
  const sheet = page.getByTestId("lembar-verifikasi");
  await expect(sheet).toBeVisible(FAST);
  await sheet.getByTestId("input-verifikasi-kata-sandi").fill(password);
  await sheet.getByTestId("tombol-verifikasi").click();
  await expect(sheet).toHaveCount(0, SLOW);
}

async function editEntryUsername(
  page: Page,
  title: string,
  password: string,
  newUsername: string,
): Promise<void> {
  await cardByTitle(page, title).locator("button").first().click();
  const detail = page.getByTestId("detail-entri");
  await expect(detail).toBeVisible(FAST);
  await detail.getByTestId("tombol-ubah").click();
  await verifyMaster(page, password);
  const form = page.getByTestId("formulir-entri");
  await expect(form).toBeVisible(SLOW);
  await form.getByTestId("input-username").fill(newUsername);
  await form.getByTestId("tombol-simpan").click();
  await expect(form).toHaveCount(0, SLOW);
  await expect(detail).toBeVisible(SLOW);
  await expect(detail).toContainText(newUsername);
  await detail.getByTestId("tombol-kembali").click();
  await expect(detail).toHaveCount(0, FAST);
}

async function deleteEntry(
  page: Page,
  title: string,
  password: string,
): Promise<void> {
  await cardByTitle(page, title).locator("button").first().click();
  const detail = page.getByTestId("detail-entri");
  await expect(detail).toBeVisible(FAST);
  await detail.getByTestId("tombol-hapus").click();
  const confirm = page.getByTestId("dialog-konfirmasi");
  await expect(confirm).toBeVisible(FAST);
  await confirm.getByTestId("tombol-konfirmasi").click();
  const sheet = page.getByTestId("lembar-verifikasi");
  const card = cardByTitle(page, title);
  await expect
    .poll(
      async () => {
        if ((await sheet.count()) > 0) return "verify";
        if ((await card.count()) === 0) return "deleted";
        return "pending";
      },
      { timeout: 15_000 },
    )
    .not.toBe("pending");
  if ((await sheet.count()) > 0) {
    await verifyMaster(page, password);
  }
  await expect(card).toHaveCount(0, SLOW);
  await expect(detail).toHaveCount(0, SLOW);
}

async function openSettings(page: Page): Promise<void> {
  const panel = page.getByTestId("panel-pengaturan");
  if ((await panel.count()) === 0) {
    await page.getByTestId("tombol-pengaturan").click();
  }
  await expect(panel).toBeVisible(FAST);
}

async function closeSettings(page: Page): Promise<void> {
  const panel = page.getByTestId("panel-pengaturan");
  if ((await panel.count()) === 0) return;
  await page.getByTestId("tombol-selesai-pengaturan").click();
  await expect(panel).toHaveCount(0, FAST);
}

// Mengisi dialog kata sandi induk lalu menunggu dialog tertutup. Bila
// sinkronisasi otomatis kebetulan sedang berjalan, dialog menampilkan
// "Sinkronisasi sedang berjalan."; tunggu selesai lalu kirim ulang.
async function submitPasswordDialog(
  page: Page,
  password: string,
): Promise<void> {
  const dialog = page.getByTestId("dialog-kata-sandi-induk");
  await expect(dialog).toBeVisible(FAST);
  const input = dialog.getByTestId("input-sandi-induk");
  const submit = dialog.getByTestId("tombol-kirim-sandi-induk");
  await expect(submit).toBeEnabled(SLOW);
  await input.fill(password);
  await submit.click();

  const outcome = await Promise.race([
    dialog
      .waitFor({ state: "detached", timeout: 30_000 })
      .then(() => "closed" as const),
    dialog
      .getByTestId("galat-sandi-induk")
      .waitFor({ state: "visible", timeout: 30_000 })
      .then(() => "error" as const),
  ]).catch(() => "pending" as const);

  if (outcome === "closed") {
    await expect(dialog).toHaveCount(0, FAST);
    return;
  }
  if (outcome === "pending") {
    await expect(dialog).toHaveCount(0, SLOW);
    return;
  }

  const message = (
    (await dialog.getByTestId("galat-sandi-induk").textContent()) ?? ""
  ).trim();
  if (!message.includes("Sinkronisasi sedang berjalan")) {
    throw new Error(`Dialog kata sandi gagal: ${message}`);
  }

  const syncButton = page.getByTestId("tombol-sinkronkan-sekarang");
  if ((await syncButton.count()) > 0) {
    await expect(syncButton).toBeEnabled(SLOW);
  }
  await expect(input).toBeEnabled(SLOW);
  await input.fill(password);
  await submit.click();
  await expect(dialog).toHaveCount(0, SLOW);
}

async function revealCode(page: Page, password: string): Promise<string> {
  await page.getByTestId("tombol-lihat-kode").click();
  await submitPasswordDialog(page, password);
  const codeEl = page.getByTestId("kode-penghubung");
  await expect(codeEl).toHaveText(CODE_PATTERN, SLOW);
  return ((await codeEl.textContent()) ?? "").trim();
}

async function enableSync(page: Page, password: string): Promise<string> {
  await openSettings(page);
  await page.getByTestId("tombol-aktifkan-sinkronisasi").click();
  await submitPasswordDialog(page, password);
  await expect(page.getByTestId("status-sinkronisasi")).toHaveText(
    "Tersinkron",
    SLOW,
  );
  const code = await revealCode(page, password);
  await closeSettings(page);
  return code;
}

async function syncNow(page: Page): Promise<void> {
  const openedHere = (await page.getByTestId("panel-pengaturan").count()) === 0;
  if (openedHere) await openSettings(page);
  const button = page.getByTestId("tombol-sinkronkan-sekarang");
  await expect(button).toBeEnabled(SLOW);
  const responsePromise = page.context().waitForEvent("response", {
    predicate: (response) =>
      new URL(response.url()).pathname.startsWith("/api/v1/vault/"),
    timeout: SLOW.timeout,
  });
  await button.click();
  await responsePromise;
  await expect(page.getByTestId("status-sinkronisasi")).toHaveText(
    "Tersinkron",
    SLOW,
  );
  await expect(button).toBeEnabled(FAST);
  if (openedHere) await closeSettings(page);
}

async function joinVault(
  page: Page,
  code: string,
  password: string,
): Promise<void> {
  await page.goto("/");
  await expect(page.getByTestId("layar-buat")).toBeVisible(SLOW);
  await page.getByTestId("tombol-kode-penghubung").click();
  const dialog = page.getByTestId("dialog-kode-penghubung");
  await expect(dialog).toBeVisible(FAST);
  await dialog.getByTestId("input-kode-penghubung").fill(code);
  await dialog.getByTestId("tombol-gabung-kode").click();
  const prompt = page.getByTestId("dialog-kata-sandi-induk");
  await expect(prompt).toBeVisible(SLOW);
  await expect(prompt).toContainText("Kata sandi induk brankas cloud");
  await prompt.getByTestId("input-sandi-induk").fill(password);
  await prompt.getByTestId("tombol-kirim-sandi-induk").click();
  await expect(prompt).toHaveCount(0, SLOW);
  await expect(page.getByTestId("layar-brankas")).toBeVisible(SLOW);
}

async function exportBackup(page: Page, password: string): Promise<string> {
  await openSettings(page);
  await page.getByTestId("tombol-ekspor-cadangan-pengaturan").click();
  const dialog = page.getByTestId("dialog-ekspor-cadangan");
  await expect(dialog).toBeVisible(FAST);
  await dialog.getByTestId("input-sandi-ekspor").fill(password);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    dialog.getByTestId("tombol-ekspor-cadangan").click(),
  ]);
  await expect(dialog).toHaveCount(0, SLOW);
  const filePath = await download.path();
  expect(filePath).not.toBeNull();
  const json = readFileSync(filePath as string, "utf8");
  expect(JSON.parse(json)).toBeTruthy();
  expect(download.suggestedFilename()).toMatch(/\.json$/);
  await closeSettings(page);
  return json;
}

async function openRestoreDialog(page: Page): Promise<Locator> {
  await openSettings(page);
  await page.getByTestId("tombol-pulihkan-cadangan-pengaturan").click();
  const dialog = page.getByTestId("dialog-pulihkan-cadangan");
  await expect(dialog).toBeVisible(FAST);
  return dialog;
}

async function chooseBackupFile(
  page: Page,
  trigger: Locator,
  name: string,
  json: string,
): Promise<void> {
  const chooserPromise = page.waitForEvent("filechooser");
  await trigger.click();
  const chooser = await chooserPromise;
  await chooser.setFiles({
    name,
    mimeType: "application/json",
    buffer: Buffer.from(json, "utf8"),
  });
}

test("aktifkan, gabung, dan perubahan dua arah", async ({ browser }) => {
  const contextA = await createContext(browser);
  const contextB = await createContext(browser);
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();

  await createVault(pageA, MASTER);
  await addLogin(pageA, {
    title: "GitHub",
    username: "budi",
    password: "Sandi-GitHub-2026!",
    url: "https://github.com",
  });
  const code = await enableSync(pageA, MASTER);
  expect(code).toMatch(CODE_PATTERN);

  // B bergabung dengan Kode Penghubung lalu melihat entri A.
  await joinVault(pageB, code, MASTER);
  await expect(pageB.getByTestId("layar-brankas")).toBeVisible(SLOW);
  await expect(cardByTitle(pageB, "GitHub")).toHaveCount(1, SLOW);
  await expect(cardByTitle(pageB, "GitHub")).toContainText("budi");

  // A menambah entri "Mail" dan menyinkronkan; B menariknya.
  await addLogin(pageA, {
    title: "Mail",
    username: "budi@mail.id",
    password: "Sandi-Mail-2026!",
    url: "https://mail.id",
  });
  await syncNow(pageA);
  await syncNow(pageB);
  await expect(cardByTitle(pageB, "Mail")).toHaveCount(1, SLOW);
  await expect(cardByTitle(pageB, "GitHub")).toHaveCount(1, SLOW);
  await expect(cards(pageB)).toHaveCount(2, SLOW);

  // B mengubah "GitHub" dan menyinkronkan; A menarik perubahan.
  await editEntryUsername(pageB, "GitHub", MASTER, "budi-baru");
  await syncNow(pageB);
  await syncNow(pageA);
  await expect(cardByTitle(pageA, "GitHub")).toContainText("budi-baru", SLOW);
  await expect(cardByTitle(pageA, "Mail")).toHaveCount(1, SLOW);
  await expect(cards(pageA)).toHaveCount(2, SLOW);
});

test("konflik bersamaan tergabung dan penghapusan tidak hidup lagi", async ({
  browser,
}) => {
  const contextA = await createContext(browser);
  const contextB = await createContext(browser);
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();

  await createVault(pageA, MASTER);
  await addLogin(pageA, {
    title: "Awal",
    username: "awal",
    password: "Sandi-Awal-2026!",
    url: "https://awal.id",
  });
  const code = await enableSync(pageA, MASTER);
  await joinVault(pageB, code, MASTER);
  await expect(cardByTitle(pageB, "Awal")).toHaveCount(1, SLOW);

  // Kedua perangkat mengubah tanpa saling menarik lebih dulu.
  await addLogin(pageA, {
    title: "Dari A",
    username: "dari-a",
    password: "Sandi-DariA-2026!",
    url: "https://a.id",
  });
  await addLogin(pageB, {
    title: "Dari B",
    username: "dari-b",
    password: "Sandi-DariB-2026!",
    url: "https://b.id",
  });

  // A mendorong lebih dulu; B mendorong dengan revisi lama lalu menggabung.
  await syncNow(pageA);
  await syncNow(pageB);
  await syncNow(pageA);

  for (const page of [pageA, pageB]) {
    await expect(cardByTitle(page, "Awal")).toHaveCount(1, SLOW);
    await expect(cardByTitle(page, "Dari A")).toHaveCount(1, SLOW);
    await expect(cardByTitle(page, "Dari B")).toHaveCount(1, SLOW);
    await expect(cards(page)).toHaveCount(3, SLOW);
  }

  // A menghapus "Dari A" dan menyinkronkan; B menarik dan ikut kehilangan.
  await deleteEntry(pageA, "Dari A", MASTER);
  await expect(cardByTitle(pageA, "Dari A")).toHaveCount(0, FAST);
  await syncNow(pageA);
  await syncNow(pageB);
  await expect(cardByTitle(pageB, "Dari A")).toHaveCount(0, SLOW);
  await expect(cardByTitle(pageB, "Dari B")).toHaveCount(1, SLOW);
  await expect(cards(pageB)).toHaveCount(2, SLOW);

  // B menambah entri baru lalu sinkron; tombstone "Dari A" tidak hidup lagi di A.
  await addLogin(pageB, {
    title: "Dari B Lagi",
    username: "dari-b-lagi",
    password: "Sandi-DariB2-2026!",
    url: "https://b2.id",
  });
  await syncNow(pageB);
  await syncNow(pageA);
  await expect(cardByTitle(pageA, "Dari A")).toHaveCount(0, SLOW);
  await expect(cardByTitle(pageA, "Dari B")).toHaveCount(1, SLOW);
  await expect(cardByTitle(pageA, "Dari B Lagi")).toHaveCount(1, SLOW);
  await expect(cards(pageA)).toHaveCount(3, SLOW);
  await expect(cardByTitle(pageB, "Dari A")).toHaveCount(0, SLOW);
});

test("rotasi kode menolak perangkat lama lalu hubungkan ulang memulihkan", async ({
  browser,
}) => {
  const contextA = await createContext(browser);
  const contextB = await createContext(browser);
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();

  await createVault(pageA, MASTER);
  await addLogin(pageA, {
    title: "Awal",
    username: "awal",
    password: "Sandi-Awal-2026!",
    url: "https://awal.id",
  });
  const oldCode = await enableSync(pageA, MASTER);
  await joinVault(pageB, oldCode, MASTER);
  await expect(cardByTitle(pageB, "Awal")).toHaveCount(1, SLOW);

  // A mengganti Kode Penghubung.
  await openSettings(pageA);
  await pageA.getByTestId("tombol-ganti-kode").click();
  await submitPasswordDialog(pageA, MASTER);
  await expect(pageA.getByTestId("status-sinkronisasi")).toHaveText(
    "Tersinkron",
    SLOW,
  );
  const newCode = await revealCode(pageA, MASTER);
  expect(newCode).toMatch(CODE_PATTERN);
  expect(newCode).not.toBe(oldCode);
  await closeSettings(pageA);

  // B mengubah data lokal lalu mencoba sinkron dengan kode lama: 401.
  await addLogin(pageB, {
    title: "Lokal B",
    username: "lokal-b",
    password: "Sandi-LokalB-2026!",
    url: "https://lokal-b.id",
  });
  await openSettings(pageB);
  const syncButton = pageB.getByTestId("tombol-sinkronkan-sekarang");
  await expect(syncButton).toBeEnabled(SLOW);
  await syncButton.click();
  const warning = pageB.getByTestId("peringatan-kode-perlu-diperbarui");
  await expect(warning).toBeVisible(SLOW);
  await expect(warning).toContainText("Kode perlu diperbarui");
  await expect(warning).toContainText(
    "Kode Penghubung sudah tidak berlaku di cloud.",
  );
  await expect(syncButton).toBeEnabled(SLOW);
  await closeSettings(pageB);
  await expect(cardByTitle(pageB, "Awal")).toHaveCount(1, FAST);
  await expect(cardByTitle(pageB, "Lokal B")).toHaveCount(1, FAST);
  await expect(cards(pageB)).toHaveCount(2, FAST);

  // B menghubungkan ulang dengan kode baru; perubahan lokal ikut terkirim.
  await openSettings(pageB);
  await expect(warning).toBeVisible(FAST);
  await pageB.getByTestId("tombol-hubungkan-ulang").click();
  const reconnectDialog = pageB.getByTestId("dialog-hubungkan-ulang");
  await expect(reconnectDialog).toBeVisible(FAST);
  await reconnectDialog.getByTestId("input-kode-penghubung").fill(newCode);
  await reconnectDialog.getByTestId("tombol-gabung-kode").click();
  await expect(reconnectDialog).toHaveCount(0, FAST);
  await submitPasswordDialog(pageB, MASTER);
  await expect(warning).toHaveCount(0, SLOW);
  await expect(pageB.getByTestId("status-sinkronisasi")).toHaveText(
    "Tersinkron",
    SLOW,
  );
  await closeSettings(pageB);
  await expect(cardByTitle(pageB, "Awal")).toHaveCount(1, FAST);
  await expect(cardByTitle(pageB, "Lokal B")).toHaveCount(1, FAST);

  // A menarik hasil hubungkan ulang B.
  await syncNow(pageA);
  await expect(cardByTitle(pageA, "Awal")).toHaveCount(1, SLOW);
  await expect(cardByTitle(pageA, "Lokal B")).toHaveCount(1, SLOW);
  await expect(cards(pageA)).toHaveCount(2, SLOW);

  // Perangkat C dengan kode lama ditolak dan tidak membentuk brankas.
  const contextC = await createContext(browser);
  const pageC = await contextC.newPage();
  await pageC.goto("/");
  await expect(pageC.getByTestId("layar-buat")).toBeVisible(SLOW);
  await pageC.getByTestId("tombol-kode-penghubung").click();
  const joinDialog = pageC.getByTestId("dialog-kode-penghubung");
  await expect(joinDialog).toBeVisible(FAST);
  await joinDialog.getByTestId("input-kode-penghubung").fill(oldCode);
  await joinDialog.getByTestId("tombol-gabung-kode").click();
  const joinError = joinDialog.getByTestId("galat-kode-penghubung");
  await expect(joinError).toBeVisible(SLOW);
  await expect(joinError).toContainText(
    "Kode Penghubung sudah tidak berlaku di cloud.",
  );
  await expect(pageC.getByTestId("layar-brankas")).toHaveCount(0);
  await pageC.reload();
  await expect(pageC.getByTestId("layar-buat")).toBeVisible(SLOW);
  await expect(pageC.getByTestId("layar-brankas")).toHaveCount(0);
  await expect(cards(pageC)).toHaveCount(0);
});

test("lepas lokal dan matikan sinkronisasi tidak menghapus data atau meninggalkan ruang", async ({
  browser,
  request,
}) => {
  const contextA = await createContext(browser);
  const contextB = await createContext(browser);
  const apiA = watchApiRequests(contextA);
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();

  await createVault(pageA, MASTER);
  await addLogin(pageA, {
    title: "Awal",
    username: "awal",
    password: "Sandi-Awal-2026!",
    url: "https://awal.id",
  });
  const code = await enableSync(pageA, MASTER);
  await joinVault(pageB, code, MASTER);
  await expect(cardByTitle(pageB, "Awal")).toHaveCount(1, SLOW);
  await expect(cards(pageA)).toHaveCount(1, SLOW);

  const authorized = apiA.filter(
    (call) =>
      call.authorization !== null && call.path.startsWith("/api/v1/vault/"),
  );
  expect(authorized.length).toBeGreaterThan(0);
  const bearerCall = authorized[authorized.length - 1];

  // B melepas sinkronisasi lokal: data tetap, perubahan lokal tidak memicu /api.
  await openSettings(pageB);
  await pageB.getByTestId("tombol-lepas-sinkronisasi").click();
  const detachConfirm = pageB.getByTestId("dialog-konfirmasi");
  await expect(detachConfirm).toBeVisible(FAST);
  await expect(detachConfirm).toContainText("Lepas sinkronisasi lokal?");
  await detachConfirm.getByTestId("tombol-konfirmasi").click();
  await expect(detachConfirm).toHaveCount(0, SLOW);
  await expect(
    pageB.getByTestId("tombol-aktifkan-sinkronisasi"),
  ).toBeVisible(SLOW);
  await expect(pageB.getByTestId("status-sinkronisasi")).toHaveCount(0, FAST);
  await closeSettings(pageB);
  await expect(cardByTitle(pageB, "Awal")).toHaveCount(1, FAST);
  await expect(cards(pageB)).toHaveCount(1, FAST);

  const apiAfterDetach = watchApiRequests(contextB);
  await addLogin(pageB, {
    title: "Lokal Setelah Lepas",
    username: "lepas",
    password: "Sandi-Lepas-2026!",
    url: "https://lepas.id",
  });
  await pageB.waitForTimeout(3_000);
  expect(apiAfterDetach).toEqual([]);
  await expect(pageB.getByTestId("layar-brankas")).toBeVisible(FAST);
  await expect(cardByTitle(pageB, "Lokal Setelah Lepas")).toHaveCount(1, FAST);
  await expect(cards(pageB)).toHaveCount(2, FAST);

  // A mematikan sinkronisasi: ruang cloud dihapus, data lokal tetap.
  await openSettings(pageA);
  await pageA.getByTestId("tombol-matikan-sinkronisasi").click();
  const disableConfirm = pageA.getByTestId("dialog-konfirmasi");
  await expect(disableConfirm).toBeVisible(FAST);
  await expect(disableConfirm).toContainText("Matikan sinkronisasi?");
  await disableConfirm.getByTestId("tombol-konfirmasi").click();
  await submitPasswordDialog(pageA, MASTER);
  await expect(
    pageA.getByTestId("tombol-aktifkan-sinkronisasi"),
  ).toBeVisible(SLOW);
  await expect(pageA.getByTestId("status-sinkronisasi")).toHaveCount(0, FAST);
  await closeSettings(pageA);
  await expect(cardByTitle(pageA, "Awal")).toHaveCount(1, FAST);
  await expect(cards(pageA)).toHaveCount(1, FAST);

  // GET ruang lama dengan bearer lama harus ditolak.
  const oldRoom = await request.get(bearerCall.url, {
    headers: { authorization: bearerCall.authorization as string },
  });
  expect(oldRoom.status()).toBe(401);
});

test("cadangan tanpa sync dan aturan restore saat sync aktif", async ({
  browser,
}) => {
  const contextA = await createContext(browser);
  const contextB = await createContext(browser);
  const contextC = await createContext(browser);
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();
  const pageC = await contextC.newPage();

  const awal = unik("Awal");
  const dariCadangan = unik("Cadangan");
  await createVault(pageA, MASTER);
  await addLogin(pageA, {
    title: awal,
    username: "awal@contoh.id",
    password: "Sandi-Awal-2026!",
    url: "https://awal.id",
  });
  const code = await enableSync(pageA, MASTER);
  await joinVault(pageB, code, MASTER);
  await expect(cardByTitle(pageB, awal)).toHaveCount(1, SLOW);
  await joinVault(pageC, code, MASTER);
  await expect(cardByTitle(pageC, awal)).toHaveCount(1, SLOW);

  // C (brankas yang sama) membuat cadangan berisi entri tambahan.
  await addLogin(pageC, {
    title: dariCadangan,
    username: "cadangan@contoh.id",
    password: "Sandi-Cadangan-2026!",
    url: "https://cadangan.id",
  });
  const backupC = await exportBackup(pageC, MASTER);
  const backupA = await exportBackup(pageA, MASTER);

  for (const backup of [backupA, backupC]) {
    expect(backup).not.toContain('"roomId"');
    expect(backup).not.toContain('"key"');
    expect(backup).not.toContain('"pendingKey"');
    expect(backup).not.toContain(awal);
    expect(backup).not.toContain(dariCadangan);
  }

  // Restore mode ganti saat sync aktif ditolak dan tidak mengubah data.
  const replaceDialog = await openRestoreDialog(pageA);
  await expect(replaceDialog.getByTestId("mode-pulihkan-replace")).toBeChecked();
  await chooseBackupFile(
    pageA,
    replaceDialog.getByTestId("tombol-pilih-cadangan"),
    "cadangan-a.json",
    backupA,
  );
  await replaceDialog.getByTestId("input-sandi-pulihkan").fill(MASTER);
  await replaceDialog.getByTestId("tombol-pulihkan-cadangan-submit").click();
  const restoreError = replaceDialog.getByTestId("galat-pulihkan-cadangan");
  await expect(restoreError).toBeVisible(SLOW);
  await expect(restoreError).toContainText(
    "Matikan sinkronisasi sebelum mengganti isi brankas.",
  );
  await replaceDialog.getByTestId("tombol-batal-pulihkan").click();
  await expect(replaceDialog).toHaveCount(0, FAST);
  await closeSettings(pageA);
  await expect(cardByTitle(pageA, awal)).toHaveCount(1, FAST);
  await expect(cardByTitle(pageA, dariCadangan)).toHaveCount(0, FAST);
  await expect(cards(pageA)).toHaveCount(1, FAST);

  // Restore mode gabung menambah entri dari cadangan C lalu mendorongnya ke cloud.
  const mergeDialog = await openRestoreDialog(pageA);
  await mergeDialog.getByText("Gabung dengan brankas ini", { exact: true }).click();
  await expect(mergeDialog.getByTestId("mode-pulihkan-merge")).toBeChecked();
  await chooseBackupFile(
    pageA,
    mergeDialog.getByTestId("tombol-pilih-cadangan"),
    "cadangan-c.json",
    backupC,
  );
  await mergeDialog.getByTestId("input-sandi-pulihkan").fill(MASTER);
  await mergeDialog.getByTestId("tombol-pulihkan-cadangan-submit").click();
  const mergeResult = mergeDialog.getByTestId("hasil-gabung");
  await expect(mergeResult).toBeVisible(SLOW);
  await expect(mergeResult).toContainText("1 ditambah");
  await expect(mergeResult).toContainText("1 tetap");
  await mergeDialog.getByTestId("tombol-tutup-hasil-gabung").click();
  await expect(mergeDialog).toHaveCount(0, FAST);
  await closeSettings(pageA);
  await expect(cardByTitle(pageA, dariCadangan)).toHaveCount(1, SLOW);

  await syncNow(pageA);
  await syncNow(pageB);
  await expect(cardByTitle(pageB, awal)).toHaveCount(1, SLOW);
  await expect(cardByTitle(pageB, dariCadangan)).toHaveCount(1, SLOW);
  await expect(cards(pageB)).toHaveCount(2, SLOW);
});

test("tidak ada plaintext brankas di jaringan atau IndexedDB", async ({
  browser,
}) => {
  const context = await createContext(browser);
  const apiCalls = watchApiRequests(context);
  const page = await context.newPage();

  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const title1 = `Rahasia ${suffix}`;
  const secret1 = `Sandi-${suffix}-Kuat-9!x`;
  const user1 = `pengguna-${suffix}`;
  const title2 = `Catatan ${suffix}`;
  const secret2 = `Rahasia-${suffix}-Kuat-8#y`;
  const user2 = `akun-${suffix}`;

  await createVault(page, MASTER);
  await addLogin(page, {
    title: title1,
    username: user1,
    password: secret1,
    url: "https://satu.contoh.id",
  });
  await enableSync(page, MASTER);
  await addLogin(page, {
    title: title2,
    username: user2,
    password: secret2,
    url: "https://dua.contoh.id",
  });
  await syncNow(page);

  // Jaringan: tidak ada body /api/* yang memuat judul atau sandi polos.
  const plaintexts = [title1, secret1, user1, title2, secret2, user2];
  expect(apiCalls.length).toBeGreaterThan(0);
  for (const call of apiCalls) {
    expect(call.path.startsWith("/api/v1/vault/")).toBe(true);
    expect(call.url).not.toContain(suffix);
    if (call.body === null) continue;
    for (const plaintext of plaintexts) {
      expect(call.body).not.toContain(plaintext);
    }
    expect(call.body).not.toContain('"title"');
    expect(call.body).not.toContain('"entries"');
    expect(call.body).not.toContain('"password"');
  }
  const envelopeBodies = apiCalls
    .filter((call) => call.method === "PUT" && call.body !== null)
    .map((call) => JSON.parse(call.body as string) as Record<string, unknown>);
  expect(envelopeBodies.length).toBeGreaterThanOrEqual(2);
  for (const body of envelopeBodies) {
    expect(body).toHaveProperty("vaultId");
    expect(body).toHaveProperty("kdf");
    expect(body).toHaveProperty("keyWrap");
    expect(body).toHaveProperty("payload");
    expect(body).not.toHaveProperty("title");
    expect(body).not.toHaveProperty("entries");
  }

  // Sentuh preferensi agar lapisan persist menulis ke localStorage.
  await page.getByTestId("chip-favorit").click();
  await page.getByTestId("chip-semua").click();
  await expect(cards(page)).toHaveCount(2, SLOW);

  // IndexedDB dan localStorage hanya menyimpan amplop terenkripsi dan preferensi.
  const storage = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("kuroveil-web");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const stores = Array.from(db.objectStoreNames);
    const records: Record<string, unknown[]> = {};
    for (const name of stores) {
      records[name] = await new Promise<unknown[]>((resolve, reject) => {
        const tx = db.transaction(name, "readonly");
        const request = tx.objectStore(name).getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    }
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
      records,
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
  const storedDump = JSON.stringify(storage.records);
  for (const plaintext of [...plaintexts, '"title"', '"entries"']) {
    expect(envelopeJson).not.toContain(plaintext);
    expect(storedDump).not.toContain(plaintext);
  }
  const envelope = JSON.parse(envelopeJson) as Record<string, unknown>;
  expect(envelope).toHaveProperty("vaultId");
  expect(envelope).toHaveProperty("kdf");
  expect(envelope).toHaveProperty("keyWrap");
  expect(envelope).toHaveProperty("payload");
  expect(envelope).not.toHaveProperty("title");
  expect(envelope).not.toHaveProperty("entries");
  expect(storage.localStorageKeys).toEqual(["kuroveil-prefs"]);
  expect(storage.prefs ?? "").not.toContain(title1);
  expect(storage.prefs ?? "").not.toContain(secret1);
});
