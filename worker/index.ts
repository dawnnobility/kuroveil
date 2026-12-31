import { isValidRoomId, MAX_BODY_BYTES, parseEnvelopeText } from "./validate";
import { VaultRoom } from "./room";

export { VaultRoom };

export interface Env {
  VAULTS: DurableObjectNamespace<VaultRoom>;
  ASSETS: Fetcher;
  PEMBATAS: RateLimit;
}

const encoder = new TextEncoder();

const API_SECURITY_HEADERS = [
  ["Cache-Control", "no-store"],
  ["X-Content-Type-Options", "nosniff"],
  ["Referrer-Policy", "no-referrer"],
] as const;

function apiResponse(
  body: BodyInit | null,
  status: number,
  extra: HeadersInit = {},
): Response {
  const headers = new Headers(extra);
  for (const [name, value] of API_SECURITY_HEADERS) headers.set(name, value);
  const tanpaBadan = status === 204 || status === 304;
  return new Response(tanpaBadan ? null : body, { status, headers });
}

function jsonError(
  status: number,
  code: string,
  extraHeaders: Record<string, string> = {},
): Response {
  return apiResponse(JSON.stringify({ error: code }), status, {
    "Content-Type": "application/json",
    ...extraHeaders,
  });
}

function forwardHeaders(request: Request, names: string[]): Headers {
  const headers = new Headers();
  for (const name of names) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  return headers;
}

async function forwardToRoom(
  env: Env,
  roomId: string,
  action: "get" | "put" | "rotate" | "delete",
  headers: Headers,
  body?: string,
): Promise<Response> {
  const stub = env.VAULTS.get(env.VAULTS.idFromName(roomId));
  headers.set("X-Kuroveil-Action", action);
  const response = await stub.fetch(`https://vault.internal/${action}`, {
    method: "POST",
    headers,
    body,
  });
  return apiResponse(response.body, response.status, response.headers);
}

type HasilBaca = { ok: true; text: string } | { ok: false; tooLarge: boolean };

async function bacaBody(request: Request): Promise<HasilBaca> {
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const length = Number(contentLength);
    if (Number.isFinite(length) && length > MAX_BODY_BYTES) {
      return { ok: false, tooLarge: true };
    }
  }
  let text: string;
  try {
    text = await request.text();
  } catch {
    return { ok: false, tooLarge: false };
  }
  if (encoder.encode(text).byteLength > MAX_BODY_BYTES) return { ok: false, tooLarge: true };
  return { ok: true, text };
}

function galatBaca(hasil: { ok: false; tooLarge: boolean }): Response {
  return hasil.tooLarge ? jsonError(413, "TOO_LARGE") : jsonError(400, "BAD_REQUEST");
}

async function handleApi(request: Request, env: Env): Promise<Response> {
  const ip = request.headers.get("cf-connecting-ip") ?? "lokal";
  const { success } = await env.PEMBATAS.limit({ key: ip });
  if (!success) return jsonError(429, "RATE_LIMITED");

  const { pathname } = new URL(request.url);
  const parts = pathname.split("/");
  const akarVault = parts[1] === "api" && parts[2] === "v1" && parts[3] === "vault";
  const jalurRuang = akarVault && parts.length === 5;
  const jalurRotasi = akarVault && parts.length === 6 && parts[5] === "rotate-key";
  if (!jalurRuang && !jalurRotasi) return jsonError(404, "NOT_FOUND");

  const roomId = parts[4];
  if (!isValidRoomId(roomId)) return jsonError(400, "BAD_REQUEST");

  if (jalurRotasi) {
    if (request.method !== "POST") {
      return jsonError(405, "METHOD_NOT_ALLOWED", { Allow: "POST" });
    }
    const hasil = await bacaBody(request);
    if (!hasil.ok) return galatBaca(hasil);
    return forwardToRoom(
      env,
      roomId,
      "rotate",
      forwardHeaders(request, ["authorization"]),
      hasil.text,
    );
  }

  switch (request.method) {
    case "GET":
      return forwardToRoom(
        env,
        roomId,
        "get",
        forwardHeaders(request, ["authorization", "if-none-match"]),
      );
    case "PUT": {
      const hasil = await bacaBody(request);
      if (!hasil.ok) return galatBaca(hasil);
      if (!parseEnvelopeText(hasil.text).ok) return jsonError(400, "BAD_REQUEST");
      if (
        request.headers.get("if-none-match") === null &&
        request.headers.get("if-match") === null
      ) {
        return jsonError(400, "BAD_REQUEST");
      }
      return forwardToRoom(
        env,
        roomId,
        "put",
        forwardHeaders(request, ["authorization", "if-none-match", "if-match"]),
        hasil.text,
      );
    }
    case "DELETE":
      return forwardToRoom(
        env,
        roomId,
        "delete",
        forwardHeaders(request, ["authorization", "if-match"]),
      );
    default:
      return jsonError(405, "METHOD_NOT_ALLOWED", { Allow: "GET, PUT, DELETE" });
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      return handleApi(request, env);
    }
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
