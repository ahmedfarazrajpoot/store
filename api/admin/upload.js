import crypto from "node:crypto";
import { requireAdmin } from "../../lib/auth.js";
import { getEnv } from "../../lib/env.js";
import { fail, methodNotAllowed, ok, readJson } from "../../lib/http.js";
import { checkRateLimit } from "../../lib/rate-limit.js";
import { getAdminSupabase } from "../../lib/supabase.js";
import { imageUploadSchema, parseBody } from "../../lib/validate.js";

const EXT_BY_MIME = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp"
};

export default async function handler(req, res) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  if (!checkRateLimit(req, res, { key: "admin-upload", max: 40, windowMs: 60_000 })) return;

  try {
    const admin = await requireAdmin(req, res);
    if (!admin) return;

    const body = await readJson(req, 6 * 1024 * 1024);
    const parsed = parseBody(imageUploadSchema, body);
    if (!parsed.ok) return fail(res, 400, parsed.message, parsed.issues);

    const { fileName, contentType, base64Data } = parsed.data;
    const cleanB64 = base64Data.replace(/^data:[^;]+;base64,/, "");
    const buffer = Buffer.from(cleanB64, "base64");
    if (!buffer.length || buffer.length > 4.5 * 1024 * 1024) {
      return fail(res, 400, "Decoded image must be between 1 byte and 4.5 MB.");
    }

    const safeStem = fileName.replace(/[^a-z0-9_-]/gi, "-").replace(/-+/g, "-").slice(0, 60) || "product";
    const ext = EXT_BY_MIME[contentType] || "jpg";
    const objectPath = `uploads/${Date.now()}-${crypto.randomBytes(4).toString("hex")}-${safeStem}.${ext}`;

    const db = getAdminSupabase();
    const bucket = getEnv().storageBucket;
    const { error: uploadErr } = await db.storage.from(bucket).upload(objectPath, buffer, {
      contentType,
      upsert: false
    });
    if (uploadErr) return fail(res, 400, uploadErr.message);

    const { data: pub } = db.storage.from(bucket).getPublicUrl(objectPath);
    return ok(res, { url: pub.publicUrl, path: objectPath, bucket }, 201);
  } catch (err) {
    return fail(res, err.statusCode || 500, err.message || "Image upload failed");
  }
}
