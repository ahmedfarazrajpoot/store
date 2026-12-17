import { URL } from "node:url";

/**
 * Writes standard JSON response with security headers.
 */
export function sendJson(res, statusCode, payload, extraHeaders = {}) {
  if (res.writableEnded) return;
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    ...extraHeaders
  });
  res.end(body);
}

export function ok(res, data, statusCode = 200, extraHeaders = {}) {
  return sendJson(res, statusCode, { ok: true, ...data }, extraHeaders);
}

export function fail(res, statusCode, error, details = undefined, extraHeaders = {}) {
  const payload = { ok: false, error: String(error || "Request failed") };
  if (details !== undefined) payload.details = details;
  return sendJson(res, statusCode, payload, extraHeaders);
}

export function methodNotAllowed(res, allowed) {
  return fail(
    res,
    405,
    `Method not allowed. Expected: ${allowed.join(", ")}`,
    undefined,
    { Allow: allowed.join(", ") }
  );
}

/**
 * Reads raw request body as a Buffer (needed for Stripe webhook signature verification).
 */
export async function readRawBody(req, maxBytes = 2 * 1024 * 1024) {
  if (Buffer.isBuffer(req.rawBody)) return req.rawBody;
  if (typeof req.rawBody === "string") return Buffer.from(req.rawBody, "utf8");
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === "string") return Buffer.from(req.body, "utf8");

  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        const err = new Error("Payload too large");
        err.statusCode = 413;
        req.destroy(err);
        reject(err);
        return;
      }
      chunks.push(buf);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/**
 * Parses JSON body safely whether pre-parsed by Vercel or streamed in Node.
 */
export async function readJson(req, maxBytes = 2 * 1024 * 1024) {
  if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) {
    return req.body;
  }
  const buf = await readRawBody(req, maxBytes);
  const text = buf.toString("utf8").trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    const err = new Error("Invalid JSON body");
    err.statusCode = 400;
    throw err;
  }
}

export function getQuery(req) {
  const url = new URL(req.url || "/", "http://localhost");
  return url.searchParams;
}

export function getClientIp(req) {
  const fwd = req.headers?.["x-forwarded-for"];
  if (typeof fwd === "string" && fwd.trim()) {
    return fwd.split(",")[0].trim();
  }
  return req.socket?.remoteAddress || "unknown";
}

export function resolveRequestOrigin(req, fallbackUrl) {
  const host = req.headers?.["x-forwarded-host"] || req.headers?.host;
  const proto = req.headers?.["x-forwarded-proto"] || (host && host.includes("localhost") ? "http" : "https");
  if (host) return `${proto}://${host}`;
  return fallbackUrl;
}
