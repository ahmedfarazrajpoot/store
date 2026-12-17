import { requireAdmin, resolveAuthContext } from "../lib/auth.js";
import { fail, getQuery, methodNotAllowed, ok, readJson } from "../lib/http.js";
import { checkRateLimit } from "../lib/rate-limit.js";
import { getAdminSupabase, getPublicSupabase } from "../lib/supabase.js";
import { categorySchema, parseBody } from "../lib/validate.js";

export default async function handler(req, res) {
  try {
    if (req.method === "GET") {
      const q = getQuery(req);
      const includeAll = q.get("all") === "1";
      let isAdmin = false;
      if (includeAll) {
        const ctx = await resolveAuthContext(req);
        isAdmin = Boolean(ctx?.isAdmin);
      }

      const db = isAdmin ? getAdminSupabase() : getPublicSupabase();
      let query = db
        .from("categories")
        .select("id, slug, name, department_code, description, image_url, sort_order, is_active, created_at")
        .order("sort_order", { ascending: true })
        .order("name", { ascending: true });
      if (!isAdmin) query = query.eq("is_active", true);

      const { data, error } = await query;
      if (error) return fail(res, 400, error.message);
      return ok(res, { categories: data || [] });
    }

    if (!["POST", "PATCH", "DELETE"].includes(req.method)) {
      return methodNotAllowed(res, ["GET", "POST", "PATCH", "DELETE"]);
    }

    if (!checkRateLimit(req, res, { key: "admin-categories", max: 60, windowMs: 60_000 })) return;
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    const db = getAdminSupabase();

    if (req.method === "POST") {
      const body = await readJson(req);
      const parsed = parseBody(categorySchema, body);
      if (!parsed.ok) return fail(res, 400, parsed.message, parsed.issues);

      const d = parsed.data;
      const { data, error } = await db
        .from("categories")
        .insert({
          slug: d.slug.toLowerCase(),
          name: d.name,
          department_code: d.departmentCode,
          description: d.description,
          image_url: d.imageUrl,
          sort_order: d.sortOrder,
          is_active: d.isActive
        })
        .select("*")
        .single();
      if (error) return fail(res, 400, error.message);
      return ok(res, { category: data }, 201);
    }

    const q = getQuery(req);
    const id = q.get("id");
    if (!id) return fail(res, 400, "Category id query parameter is required.");

    if (req.method === "PATCH") {
      const body = await readJson(req);
      const parsed = parseBody(categorySchema.partial(), body);
      if (!parsed.ok) return fail(res, 400, parsed.message, parsed.issues);

      const patch = {};
      const d = parsed.data;
      if (d.slug !== undefined) patch.slug = d.slug.toLowerCase();
      if (d.name !== undefined) patch.name = d.name;
      if (d.departmentCode !== undefined) patch.department_code = d.departmentCode;
      if (d.description !== undefined) patch.description = d.description;
      if (d.imageUrl !== undefined) patch.image_url = d.imageUrl;
      if (d.sortOrder !== undefined) patch.sort_order = d.sortOrder;
      if (d.isActive !== undefined) patch.is_active = d.isActive;

      const { data, error } = await db.from("categories").update(patch).eq("id", id).select("*").single();
      if (error) return fail(res, 400, error.message);
      return ok(res, { category: data });
    }

    if (req.method === "DELETE") {
      const { error } = await db.from("categories").delete().eq("id", id);
      if (error) return fail(res, 400, error.message);
      return ok(res, { deleted: true, id });
    }
  } catch (err) {
    return fail(res, err.statusCode || 500, err.message || "Category request failed");
  }
}
