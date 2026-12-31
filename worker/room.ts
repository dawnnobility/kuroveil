import { DurableObject } from "cloudflare:workers";
import type { Env } from "./index";
import { authHashOf, constantTimeEqualHex, readBearer } from "./auth";
import { isValidAuthHash, parseEnvelopeText, splitChunks } from "./validate";

interface MetaRow {
  auth_hash: string;
  revision: number;
  updated_at: number;
}

type Action = "get" | "put" | "rotate" | "delete";

const DDL = [
  "CREATE TABLE IF NOT EXISTS meta (" +
    "id INTEGER PRIMARY KEY CHECK (id = 1), " +
    "auth_hash TEXT NOT NULL, " +
    "revision INTEGER NOT NULL, " +
    "updated_at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS chunks (idx INTEGER PRIMARY KEY, body TEXT NOT NULL)",
];

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function unauthorized(): Response {
  return json({ error: "UNAUTHORIZED" }, 401);
}

function badRequest(): Response {
  return json({ error: "BAD_REQUEST" }, 400);
}

function parseRevisionHeader(value: string | null): number | null {
  if (value === null) return null;
  const match = /^\s*"(\d+)"\s*$/.exec(value);
  if (!match) return null;
  const revision = Number(match[1]);
  return Number.isSafeInteger(revision) && revision >= 1 ? revision : null;
}

function parseNewAuthHash(text: string): string | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
  const hash = (data as Record<string, unknown>).newAuthHash;
  return typeof hash === "string" && isValidAuthHash(hash) ? hash : null;
}

/**
 * Durable Object SQLite untuk satu ruang sinkronisasi. Setiap permintaan
 * terautentikasi memakai `auth_hash` tersimpan; isi ruang disimpan sebagai
 * potongan teks Envelope apa adanya.
 */
export class VaultRoom extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      for (const sql of DDL) ctx.storage.sql.exec(sql);
    });
  }

  async fetch(request: Request): Promise<Response> {
    return this.handle(request);
  }

  async handle(request: Request): Promise<Response> {
    switch (this.actionOf(request)) {
      case "get":
        return this.handleGet(request);
      case "put":
        return this.handlePut(request);
      case "rotate":
        return this.handleRotate(request);
      case "delete":
        return this.handleDelete(request);
      default:
        return json({ error: "METHOD_NOT_ALLOWED" }, 405);
    }
  }

  private actionOf(request: Request): Action | null {
    const explicit = request.headers.get("x-kuroveil-action");
    if (explicit === "get" || explicit === "put" || explicit === "rotate" || explicit === "delete") {
      return explicit;
    }
    const path = new URL(request.url).pathname;
    const rotate = path.endsWith("/rotate-key");
    switch (request.method) {
      case "GET":
        return rotate ? null : "get";
      case "PUT":
        return rotate ? null : "put";
      case "POST":
        return rotate ? "rotate" : null;
      case "DELETE":
        return rotate ? null : "delete";
      default:
        return null;
    }
  }

  private readMeta(): MetaRow | null {
    const rows = this.ctx.storage.sql
      .exec<{ auth_hash: string; revision: number; updated_at: number }>(
        "SELECT auth_hash, revision, updated_at FROM meta WHERE id = 1",
      )
      .toArray();
    return rows.length > 0 ? rows[0] : null;
  }

  private readEnvelope(): string {
    const rows = this.ctx.storage.sql
      .exec<{ body: string }>("SELECT body FROM chunks ORDER BY idx ASC")
      .toArray();
    let text = "";
    for (const row of rows) text += row.body;
    return text;
  }

  private writeEnvelope(text: string): void {
    this.ctx.storage.sql.exec("DELETE FROM chunks");
    const chunks = splitChunks(text);
    for (let i = 0; i < chunks.length; i++) {
      this.ctx.storage.sql.exec("INSERT INTO chunks (idx, body) VALUES (?, ?)", i, chunks[i]);
    }
  }

  private conflict(meta: MetaRow): Response {
    return json(
      { revision: meta.revision, updatedAt: meta.updated_at, envelope: this.readEnvelope() },
      409,
    );
  }

  private async handleGet(request: Request): Promise<Response> {
    const token = readBearer(request);
    if (token === null) return unauthorized();
    const hash = await authHashOf(token);
    const meta = this.readMeta();
    if (meta === null || !constantTimeEqualHex(hash, meta.auth_hash)) return unauthorized();

    const etag = `"${meta.revision}"`;
    const ifNoneMatch = request.headers.get("if-none-match");
    if (ifNoneMatch !== null && parseRevisionHeader(ifNoneMatch) === meta.revision) {
      return new Response(null, { status: 304, headers: { ETag: etag } });
    }
    const res = json({
      revision: meta.revision,
      updatedAt: meta.updated_at,
      envelope: this.readEnvelope(),
    });
    res.headers.set("ETag", etag);
    return res;
  }

  private async handlePut(request: Request): Promise<Response> {
    const token = readBearer(request);
    if (token === null) return unauthorized();
    const text = await request.text();
    if (!parseEnvelopeText(text).ok) return badRequest();
    const ifNoneMatch = request.headers.get("if-none-match");
    const ifMatch = request.headers.get("if-match");
    if (ifNoneMatch === null && ifMatch === null) return badRequest();
    const hash = await authHashOf(token);

    if (ifNoneMatch !== null) {
      if (ifNoneMatch.trim() !== "*" || ifMatch !== null) return badRequest();
      return this.ctx.storage.transactionSync(() => {
        const meta = this.readMeta();
        if (meta === null) {
          const now = Date.now();
          this.writeEnvelope(text);
          this.ctx.storage.sql.exec(
            "INSERT INTO meta (id, auth_hash, revision, updated_at) VALUES (1, ?, 1, ?)",
            hash,
            now,
          );
          return json({ revision: 1 }, 201);
        }
        if (!constantTimeEqualHex(hash, meta.auth_hash)) return unauthorized();
        return this.conflict(meta);
      });
    }

    const expected = parseRevisionHeader(ifMatch);
    if (expected === null) return badRequest();
    return this.ctx.storage.transactionSync(() => {
      const meta = this.readMeta();
      if (meta === null || !constantTimeEqualHex(hash, meta.auth_hash)) return unauthorized();
      if (meta.revision !== expected) return this.conflict(meta);
      const revision = meta.revision + 1;
      this.writeEnvelope(text);
      this.ctx.storage.sql.exec(
        "UPDATE meta SET revision = ?, updated_at = ? WHERE id = 1",
        revision,
        Date.now(),
      );
      return json({ revision }, 200);
    });
  }

  private async handleRotate(request: Request): Promise<Response> {
    const token = readBearer(request);
    if (token === null) return unauthorized();
    const text = await request.text();
    const hash = await authHashOf(token);
    return this.ctx.storage.transactionSync(() => {
      const meta = this.readMeta();
      if (meta === null || !constantTimeEqualHex(hash, meta.auth_hash)) return unauthorized();
      const newHash = parseNewAuthHash(text);
      if (newHash === null) return badRequest();
      this.ctx.storage.sql.exec("UPDATE meta SET auth_hash = ? WHERE id = 1", newHash);
      return json({ revision: meta.revision });
    });
  }

  private async handleDelete(request: Request): Promise<Response> {
    const token = readBearer(request);
    if (token === null) return unauthorized();
    const hash = await authHashOf(token);
    const ifMatch = request.headers.get("if-match");
    return this.ctx.storage.transactionSync(() => {
      const meta = this.readMeta();
      if (meta === null || !constantTimeEqualHex(hash, meta.auth_hash)) return unauthorized();
      if (ifMatch === null) return badRequest();
      const expected = parseRevisionHeader(ifMatch);
      if (expected === null) return badRequest();
      if (meta.revision !== expected) return this.conflict(meta);
      this.ctx.storage.sql.exec("DELETE FROM chunks");
      this.ctx.storage.sql.exec("DELETE FROM meta WHERE id = 1");
      return new Response(null, { status: 204 });
    });
  }
}
