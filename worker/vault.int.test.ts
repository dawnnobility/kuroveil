import { describe, expect, it } from "vitest";
import { env as envMentah, runInDurableObject, SELF } from "cloudflare:test";
import type { Env } from "./index";
import type { VaultRoom } from "./room";
import { authHashOf, constantTimeEqualHex, readBearer, sha256Hex } from "./auth";
import {
  CHUNK_MAX_BYTES,
  isValidRoomId,
  MAX_BODY_BYTES,
  parseEnvelopeText,
  splitChunks,
} from "./validate";
import {
  authKeyFor,
  byteLength,
  hashAuthKey,
  headers,
  makeEnvelope,
} from "./fixtures";

const env = envMentah as unknown as Env;
const BASIS = "https://kuroveil.test";
const VAULT_ID = "0123456789abcdef0123456789abcdef";
const UNAUTHORIZED_BODY = '{"error":"UNAUTHORIZED"}';
// Batas dari spesifikasi, sengaja ditulis ulang sebagai oracle uji.
const BATAS_BODY = 4 * 1024 * 1024;
const BATAS_POTONGAN = 512 * 1024;

let nomorRuang = 0;

function roomBaru(): string {
  nomorRuang += 1;
  return nomorRuang.toString(16).padStart(32, "0");
}

function urlRuang(roomId: string, akhiran = ""): string {
  return `${BASIS}/api/v1/vault/${roomId}${akhiran}`;
}

async function jsonObject(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

async function harapGalat(res: Response, status: number, kode: string): Promise<void> {
  expect(res.status).toBe(status);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(await res.json()).toEqual({ error: kode });
}

async function harap401(res: Response): Promise<void> {
  expect(res.status).toBe(401);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(await res.text()).toBe(UNAUTHORIZED_BODY);
}

function harapHeaderApi(res: Response): void {
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  expect(res.headers.get("content-security-policy")).toBeNull();
}

async function buatRuang(roomId: string, authKey: string, envelope: string): Promise<void> {
  const res = await SELF.fetch(urlRuang(roomId), {
    method: "PUT",
    headers: headers(authKey, { "if-none-match": "*" }),
    body: envelope,
  });
  expect(res.status).toBe(201);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(await res.json()).toEqual({ revision: 1 });
}

function ambil(
  roomId: string,
  authKey: string | null,
  extra: Record<string, string> = {},
): Promise<Response> {
  return SELF.fetch(urlRuang(roomId), { method: "GET", headers: headers(authKey, extra) });
}

function simpan(
  roomId: string,
  authKey: string | null,
  envelope: string,
  extra: Record<string, string>,
): Promise<Response> {
  return SELF.fetch(urlRuang(roomId), {
    method: "PUT",
    headers: headers(authKey, extra),
    body: envelope,
  });
}

describe("API vault", () => {
  it("1. menolak roomId tidak valid dengan 400 dan metode tak dikenal dengan JSON", async () => {
    const tidakValid = ["", "abc", "0".repeat(31), "0".repeat(33), "A".repeat(32), "g".repeat(32)];
    for (const roomId of tidakValid) {
      const res = await ambil(roomId, authKeyFor("x"));
      await harapGalat(res, 400, "BAD_REQUEST");
    }

    const roomId = roomBaru();
    const salahMetode = await SELF.fetch(urlRuang(roomId), {
      method: "PATCH",
      headers: headers(authKeyFor(roomId)),
    });
    expect(salahMetode.status).toBe(405);
    expect(salahMetode.headers.get("cache-control")).toBe("no-store");
    expect(await salahMetode.json()).toEqual({ error: "METHOD_NOT_ALLOWED" });

    const salahMetodeRotasi = await SELF.fetch(urlRuang(roomId, "/rotate-key"), {
      method: "GET",
      headers: headers(authKeyFor(roomId)),
    });
    expect(salahMetodeRotasi.status).toBe(405);

    const ruteAsing = await SELF.fetch(`${BASIS}/api/v1/vault/${roomId}/tidak-ada`, {
      method: "GET",
      headers: headers(authKeyFor(roomId)),
    });
    await harapGalat(ruteAsing, 404, "NOT_FOUND");
  });

  it("2. alur buat, ambil, dan 304 dengan teks envelope utuh", async () => {
    const roomId = roomBaru();
    const kunci = authKeyFor(roomId);
    const envelope = JSON.stringify(JSON.parse(makeEnvelope({ vaultId: VAULT_ID })), null, 2);

    const tanpaKondisi = await simpan(roomId, kunci, envelope, {});
    await harapGalat(tanpaKondisi, 400, "BAD_REQUEST");

    await harap401(await ambil(roomId, authKeyFor("salah")));

    await buatRuang(roomId, kunci, envelope);

    await harap401(await ambil(roomId, null));
    await harap401(await ambil(roomId, authKeyFor("salah")));

    const res = await ambil(roomId, kunci);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const data = await jsonObject(res);
    expect(Object.keys(data).sort()).toEqual(["envelope", "revision", "updatedAt"]);
    expect(data.revision).toBe(1);
    expect(Number.isInteger(data.updatedAt)).toBe(true);
    expect(data.updatedAt as number).toBeGreaterThan(0);
    expect(data.envelope).toBe(envelope);

    const belumBerubah = await ambil(roomId, kunci, { "if-none-match": '"1"' });
    expect(belumBerubah.status).toBe(304);
    expect(belumBerubah.headers.get("cache-control")).toBe("no-store");
    expect(await belumBerubah.text()).toBe("");

    const revisiLain = await ambil(roomId, kunci, { "if-none-match": '"2"' });
    expect(revisiLain.status).toBe(200);
    expect((await jsonObject(revisiLain)).envelope).toBe(envelope);
  });

  it("3. If-None-Match ulang pada ruang aktif menjawab 409 dengan envelope bila bearer cocok", async () => {
    const roomId = roomBaru();
    const kunci = authKeyFor(roomId);
    const envelope = makeEnvelope({ vaultId: VAULT_ID });
    await buatRuang(roomId, kunci, envelope);

    const lain = makeEnvelope({ vaultId: VAULT_ID, payloadSize: 128 });
    const res = await simpan(roomId, kunci, lain, { "if-none-match": "*" });
    expect(res.status).toBe(409);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const data = await jsonObject(res);
    expect(Object.keys(data).sort()).toEqual(["envelope", "revision", "updatedAt"]);
    expect(data.revision).toBe(1);
    expect(Number.isInteger(data.updatedAt)).toBe(true);
    expect(data.envelope).toBe(envelope);

    await harap401(await simpan(roomId, authKeyFor("salah"), lain, { "if-none-match": "*" }));

    const cek = await ambil(roomId, kunci);
    expect((await jsonObject(cek)).envelope).toBe(envelope);
  });

  it("4. If-Match menaikkan revisi dan konflik mengembalikan envelope terbaru", async () => {
    const roomId = roomBaru();
    const kunci = authKeyFor(roomId);
    const env1 = makeEnvelope({ vaultId: VAULT_ID });
    const env2 = makeEnvelope({ vaultId: VAULT_ID, payloadSize: 200 });
    const env3 = makeEnvelope({ vaultId: VAULT_ID, payloadSize: 300 });
    await buatRuang(roomId, kunci, env1);

    const ubah = await simpan(roomId, kunci, env2, { "if-match": '"1"' });
    expect(ubah.status).toBe(200);
    expect(ubah.headers.get("cache-control")).toBe("no-store");
    expect(await ubah.json()).toEqual({ revision: 2 });

    const konflik = await simpan(roomId, kunci, env3, { "if-match": '"1"' });
    expect(konflik.status).toBe(409);
    expect(konflik.headers.get("cache-control")).toBe("no-store");
    const data = await jsonObject(konflik);
    expect(Object.keys(data).sort()).toEqual(["envelope", "revision", "updatedAt"]);
    expect(data.revision).toBe(2);
    expect(data.envelope).toBe(env2);

    await harap401(await simpan(roomId, authKeyFor("salah"), env3, { "if-match": '"2"' }));

    const dapat = await ambil(roomId, kunci);
    expect(dapat.status).toBe(200);
    const isi = await jsonObject(dapat);
    expect(isi.revision).toBe(2);
    expect(isi.envelope).toBe(env2);
  });

  it("5. menolak body terlalu besar, JSON rusak, dan Envelope tidak valid tanpa menyimpan", async () => {
    const roomId = roomBaru();
    const kunci = authKeyFor(roomId);

    const terlaluBesar = await simpan(roomId, kunci, "x".repeat(BATAS_BODY + 1), {
      "if-none-match": "*",
    });
    await harapGalat(terlaluBesar, 413, "TOO_LARGE");
    await harap401(await ambil(roomId, kunci));

    const valid = JSON.parse(makeEnvelope({ vaultId: VAULT_ID })) as Record<string, unknown>;
    const tanpa = (field: string): string => {
      const salinan = JSON.parse(JSON.stringify(valid)) as Record<string, unknown>;
      delete salinan[field];
      return JSON.stringify(salinan);
    };
    const ubah = (field: string, nilai: unknown): string => {
      const salinan = JSON.parse(JSON.stringify(valid)) as Record<string, unknown>;
      salinan[field] = nilai;
      return JSON.stringify(salinan);
    };
    const kdfRusak = {
      ...valid,
      kdf: { ...(valid.kdf as Record<string, unknown>), salt: 7 },
    };
    const buruk = [
      "bukan json",
      "{",
      "[]",
      "null",
      "{}",
      tanpa("format"),
      tanpa("payload"),
      ubah("format", 2),
      ubah("format", "1"),
      ubah("vaultId", "bukan-32-hex"),
      ubah("vaultId", VAULT_ID.toUpperCase()),
      ubah("kdf", null),
      JSON.stringify(kdfRusak),
      ubah("keyWrap", { nonce: "AAAA", ciphertext: "" }),
    ];
    for (const body of buruk) {
      const res = await simpan(roomId, kunci, body, { "if-none-match": "*" });
      await harapGalat(res, 400, "BAD_REQUEST");
    }
    await harap401(await ambil(roomId, kunci));

    await buatRuang(roomId, kunci, makeEnvelope({ vaultId: VAULT_ID }));
  });

  it("6. Envelope 1,2 MiB tersimpan dalam potongan <= 512 KiB dan kembali utuh", async () => {
    const roomId = roomBaru();
    const kunci = authKeyFor(roomId);
    const envelope = makeEnvelope({ vaultId: VAULT_ID, payloadSize: 1_200_000 });
    expect(byteLength(envelope)).toBeGreaterThan(1_000_000);
    expect(byteLength(envelope)).toBeLessThanOrEqual(BATAS_BODY);

    await buatRuang(roomId, kunci, envelope);

    const baris = await runInDurableObject(
      env.VAULTS.get(env.VAULTS.idFromName(roomId)),
      async (_inst: VaultRoom, ctx) =>
        ctx.storage.sql
          .exec<{ idx: number; body: string }>("SELECT idx, body FROM chunks ORDER BY idx")
          .toArray(),
    );
    expect(baris.length).toBeGreaterThanOrEqual(3);
    expect(baris.map((r) => r.idx)).toEqual(baris.map((_, i) => i));
    for (const r of baris) {
      expect(byteLength(r.body)).toBeLessThanOrEqual(BATAS_POTONGAN);
      expect(byteLength(r.body)).toBeGreaterThan(0);
    }
    expect(baris.map((r) => r.body).join("")).toBe(envelope);

    const res = await ambil(roomId, kunci);
    expect(res.status).toBe(200);
    const data = await jsonObject(res);
    expect(data.envelope).toBe(envelope);
    expect(byteLength(data.envelope as string)).toBe(byteLength(envelope));
  });

  it("7. rotate-key mengganti hash tanpa mengubah revisi, updatedAt, atau envelope", async () => {
    const roomId = roomBaru();
    const kunciLama = authKeyFor(roomId);
    const env1 = makeEnvelope({ vaultId: VAULT_ID });
    const env2 = makeEnvelope({ vaultId: VAULT_ID, payloadSize: 96 });
    await buatRuang(roomId, kunciLama, env1);

    const naik = await simpan(roomId, kunciLama, env2, { "if-match": '"1"' });
    expect(naik.status).toBe(200);
    const sebelum = await jsonObject(await ambil(roomId, kunciLama));
    expect(sebelum.revision).toBe(2);

    const kunciBaru = authKeyFor("baru-" + roomId);
    const hashBaru = await hashAuthKey(kunciBaru);

    const rotasi = await SELF.fetch(urlRuang(roomId, "/rotate-key"), {
      method: "POST",
      headers: headers(kunciLama, { "content-type": "application/json" }),
      body: JSON.stringify({ newAuthHash: hashBaru }),
    });
    expect(rotasi.status).toBe(200);
    expect(rotasi.headers.get("cache-control")).toBe("no-store");
    expect(await rotasi.json()).toEqual({ revision: 2 });

    await harap401(await ambil(roomId, kunciLama));

    const sesudah = await ambil(roomId, kunciBaru);
    expect(sesudah.status).toBe(200);
    expect(await jsonObject(sesudah)).toEqual({
      revision: 2,
      updatedAt: sebelum.updatedAt,
      envelope: env2,
    });

    const tanpaRuang = await SELF.fetch(urlRuang(roomBaru(), "/rotate-key"), {
      method: "POST",
      headers: headers(authKeyFor("hantu"), { "content-type": "application/json" }),
      body: JSON.stringify({ newAuthHash: hashBaru }),
    });
    await harap401(tanpaRuang);

    const salahKunci = await SELF.fetch(urlRuang(roomId, "/rotate-key"), {
      method: "POST",
      headers: headers(authKeyFor("salah"), { "content-type": "application/json" }),
      body: JSON.stringify({ newAuthHash: await hashAuthKey(authKeyFor("pengganti")) }),
    });
    await harap401(salahKunci);

    const bodyBuruk = [
      "bukan json",
      "{}",
      "[]",
      JSON.stringify({ newAuthHash: "abc" }),
      JSON.stringify({ newAuthHash: "a".repeat(63) }),
      JSON.stringify({ newAuthHash: "a".repeat(65) }),
      JSON.stringify({ newAuthHash: "g".repeat(64) }),
      JSON.stringify({ newAuthHash: "A".repeat(64) }),
      JSON.stringify({ newAuthHash: 123 }),
    ];
    for (const body of bodyBuruk) {
      const res = await SELF.fetch(urlRuang(roomId, "/rotate-key"), {
        method: "POST",
        headers: headers(kunciBaru, { "content-type": "application/json" }),
        body,
      });
      await harapGalat(res, 400, "BAD_REQUEST");
    }

    const masih = await ambil(roomId, kunciBaru);
    expect(masih.status).toBe(200);
    expect((await jsonObject(masih)).envelope).toBe(env2);
  });

  it("8. DELETE butuh If-Match yang cocok lalu ruang bisa dibuat ulang dengan bearer baru", async () => {
    const roomId = roomBaru();
    const kunci = authKeyFor(roomId);
    const env1 = makeEnvelope({ vaultId: VAULT_ID });
    const env2 = makeEnvelope({ vaultId: VAULT_ID, payloadSize: 300 });
    await buatRuang(roomId, kunci, env1);
    expect((await simpan(roomId, kunci, env2, { "if-match": '"1"' })).status).toBe(200);

    const tanpaIfMatch = await SELF.fetch(urlRuang(roomId), {
      method: "DELETE",
      headers: headers(kunci),
    });
    await harapGalat(tanpaIfMatch, 400, "BAD_REQUEST");

    const basi = await SELF.fetch(urlRuang(roomId), {
      method: "DELETE",
      headers: headers(kunci, { "if-match": '"1"' }),
    });
    expect(basi.status).toBe(409);
    expect(basi.headers.get("cache-control")).toBe("no-store");
    const konflik = await jsonObject(basi);
    expect(Object.keys(konflik).sort()).toEqual(["envelope", "revision", "updatedAt"]);
    expect(konflik.revision).toBe(2);
    expect(konflik.envelope).toBe(env2);

    await harap401(
      await SELF.fetch(urlRuang(roomId), {
        method: "DELETE",
        headers: headers(authKeyFor("salah"), { "if-match": '"2"' }),
      }),
    );

    const hapus = await SELF.fetch(urlRuang(roomId), {
      method: "DELETE",
      headers: headers(kunci, { "if-match": '"2"' }),
    });
    expect(hapus.status).toBe(204);
    expect(hapus.headers.get("cache-control")).toBe("no-store");
    expect(await hapus.text()).toBe("");

    await harap401(await ambil(roomId, kunci));

    const kosong = await runInDurableObject(
      env.VAULTS.get(env.VAULTS.idFromName(roomId)),
      async (_inst: VaultRoom, ctx) => ({
        meta: ctx.storage.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM meta").one().n,
        chunks: ctx.storage.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM chunks").one().n,
      }),
    );
    expect(kosong).toEqual({ meta: 0, chunks: 0 });

    const kunciBaru = authKeyFor("pemilik-baru-" + roomId);
    const envBaru = makeEnvelope({ vaultId: VAULT_ID, payloadSize: 40 });
    await buatRuang(roomId, kunciBaru, envBaru);
    await harap401(await ambil(roomId, kunci));
    const dapat = await ambil(roomId, kunciBaru);
    expect(dapat.status).toBe(200);
    const data = await jsonObject(dapat);
    expect(data.revision).toBe(1);
    expect(data.envelope).toBe(envBaru);
  });

  it("9. semua respons API memakai Cache-Control: no-store dan 401 seragam", async () => {
    const roomId = roomBaru();
    const kunci = authKeyFor(roomId);
    const envelope = makeEnvelope({ vaultId: VAULT_ID });

    const dibuat = await SELF.fetch(urlRuang(roomId), {
      method: "PUT",
      headers: headers(kunci, { "if-none-match": "*" }),
      body: envelope,
    });
    expect(dibuat.status).toBe(201);

    const semua = [
      dibuat,
      await ambil(roomId, kunci),
      await ambil(roomId, kunci, { "if-none-match": '"1"' }),
      await simpan(roomId, kunci, envelope, { "if-none-match": "*" }),
      await SELF.fetch(urlRuang(roomId), { method: "DELETE", headers: headers(kunci) }),
      await SELF.fetch(urlRuang(roomId, "/rotate-key"), {
        method: "POST",
        headers: headers(kunci),
        body: "{}",
      }),
      await ambil("tidak-valid", null),
      await SELF.fetch(urlRuang(roomId), { method: "PATCH" }),
    ];
    for (const res of semua) {
      expect(res.headers.get("cache-control")).toBe("no-store");
    }

    const tanpaIzin = [
      await ambil(roomId, null),
      await ambil(roomId, authKeyFor("salah")),
      await ambil(roomBaru(), kunci),
      await SELF.fetch(urlRuang(roomBaru(), "/rotate-key"), {
        method: "POST",
        headers: headers(kunci),
        body: JSON.stringify({ newAuthHash: "a".repeat(64) }),
      }),
      await simpan(roomId, authKeyFor("salah"), envelope, { "if-match": '"1"' }),
    ];
    for (const res of tanpaIzin) {
      await harap401(res);
    }
  });

  it("10. semua respons API membawa header keamanan tanpa CSP aset", async () => {
    const roomId = roomBaru();
    const kunci = authKeyFor(roomId);
    const envelope = makeEnvelope({ vaultId: VAULT_ID });

    const dibuat = await simpan(roomId, kunci, envelope, { "if-none-match": "*" });
    expect(dibuat.status).toBe(201);
    harapHeaderApi(dibuat);

    const daftar: Array<[string, Response, number]> = [
      ["200", await ambil(roomId, kunci), 200],
      ["304", await ambil(roomId, kunci, { "if-none-match": '"1"' }), 304],
      ["409", await simpan(roomId, kunci, envelope, { "if-none-match": "*" }), 409],
      ["401", await ambil(roomId, null), 401],
      ["400", await ambil("tidak-valid", kunci), 400],
      [
        "413",
        await simpan(roomId, kunci, "x".repeat(BATAS_BODY + 1), { "if-none-match": "*" }),
        413,
      ],
      [
        "204",
        await SELF.fetch(urlRuang(roomId), {
          method: "DELETE",
          headers: headers(kunci, { "if-match": '"1"' }),
        }),
        204,
      ],
    ];
    for (const [nama, res, status] of daftar) {
      expect(res.status, nama).toBe(status);
      harapHeaderApi(res);
    }
  });
});

describe("alat bantu Worker", () => {
  it("authHashOf sama dengan SHA-256 UTF-8 dari string authKey (vektor Rust)", async () => {
    const authKey = "-vlWJzeZm5z8sKy7BnXMvxopoELVkSFGUkRiqOYGRfA";
    const harapan = "adfd5f05051aa46b8a2a8d70f35c7bc0b5ecd4a4b817bb9c20ebbf96e36fa9e2";
    expect(await sha256Hex(authKey)).toBe(harapan);
    expect(await authHashOf(authKey)).toBe(harapan);
    expect(await hashAuthKey(authKey)).toBe(harapan);
  });

  it("constantTimeEqualHex dan readBearer", async () => {
    expect(constantTimeEqualHex("abcd", "abcd")).toBe(true);
    expect(constantTimeEqualHex("abcd", "abce")).toBe(false);
    expect(constantTimeEqualHex("abcd", "abc")).toBe(false);
    expect(constantTimeEqualHex("", "")).toBe(true);

    const dengan = (authorization: string): Request =>
      new Request(`${BASIS}/`, { headers: { authorization } });
    expect(readBearer(dengan("Bearer token-uji"))).toBe("token-uji");
    expect(readBearer(dengan("bearer token-uji"))).toBe("token-uji");
    expect(readBearer(dengan("Basic abc"))).toBeNull();
    expect(readBearer(dengan("Bearer "))).toBeNull();
    expect(readBearer(new Request(`${BASIS}/`))).toBeNull();
  });

  it("isValidRoomId, parseEnvelopeText, dan konstanta", () => {
    expect(isValidRoomId("0123456789abcdef0123456789abcdef")).toBe(true);
    expect(isValidRoomId("0123456789ABCDEF0123456789abcdef")).toBe(false);
    expect(isValidRoomId("0123456789abcdef0123456789abcde")).toBe(false);
    expect(parseEnvelopeText(makeEnvelope({ vaultId: VAULT_ID })).ok).toBe(true);
    expect(parseEnvelopeText("[]").ok).toBe(false);
    expect(CHUNK_MAX_BYTES).toBe(BATAS_POTONGAN);
    expect(MAX_BODY_BYTES).toBe(BATAS_BODY);
  });

  it("splitChunks tidak membelah pasangan surrogate dan tiap potongan <= 512 KiB", () => {
    const emoji = "\u{1F600}";
    const text = "a".repeat(BATAS_POTONGAN - 2) + emoji + "b".repeat(10);
    const chunks = splitChunks(text);
    expect(chunks.length).toBe(2);
    expect(chunks[0]).toBe("a".repeat(BATAS_POTONGAN - 2));
    expect(chunks[1]).toBe(emoji + "b".repeat(10));
    expect(chunks.join("")).toBe(text);
    for (const chunk of chunks) {
      expect(byteLength(chunk)).toBeLessThanOrEqual(BATAS_POTONGAN);
      const akhir = chunk.charCodeAt(chunk.length - 1);
      expect(akhir >= 0xd800 && akhir <= 0xdbff).toBe(false);
    }

    const besar = makeEnvelope({ vaultId: VAULT_ID, payloadSize: 1_200_000 });
    const potongan = splitChunks(besar);
    expect(potongan.length).toBeGreaterThanOrEqual(3);
    expect(potongan.every((p) => byteLength(p) <= BATAS_POTONGAN)).toBe(true);
    expect(potongan.join("")).toBe(besar);
  });
});
