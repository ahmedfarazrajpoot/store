import { requireAdmin, resolveAuthContext } from "../lib/auth.js";
import { fail, getQuery, methodNotAllowed, ok, readJson } from "../lib/http.js";
import { checkRateLimit } from "../lib/rate-limit.js";
import { getAdminSupabase, getPublicSupabase } from "../lib/supabase.js";
import { parseBody, productPatchSchema, productSchema } from "../lib/validate.js";

function mapProductRow(row) {
  const images = (row.product_images || []).slice().sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  const primary = images.find((im) => im.is_primary) || images[0];
  const inv = Array.isArray(row.inventory) ? row.inventory[0] : row.inventory;
  return {
    id: row.id,
    categoryId: row.category_id,
    category: row.categories || null,
    sku: row.sku,
    slug: row.slug,
    brand: row.brand,
    model: row.model,
    name: row.name,
    description: row.description,
    pricePkr: row.price_pkr,
    compareAtPricePkr: row.compare_at_price_pkr,
    isFeatured: row.is_featured,
    isActive: row.is_active,
    metadata: row.metadata || {},
    imageUrl: primary?.url || "",
    images,
    variants: (row.product_variants || []).map((v) => ({
      id: v.id,
      name: v.name,
      sku: v.sku,
      pricePkr: v.price_pkr,
      imageUrl: v.image_url,
      stockQty: v.stock_qty
    })),
    stockQty: inv ? inv.stock_qty : 0,
    lowStockThreshold: inv ? inv.low_stock_threshold : 5,
    createdAt: row.created_at
  };
}

export default async function handler(req, res) {
  try {
    if (req.method === "GET") {
      const q = getQuery(req);
      const id = q.get("id");
      const slug = q.get("slug");
      const includeAll = q.get("all") === "1";

      let isAdmin = false;
      if (includeAll) {
        const ctx = await resolveAuthContext(req);
        isAdmin = Boolean(ctx?.isAdmin);
      }

      const db = isAdmin ? getAdminSupabase() : getPublicSupabase();
      const selectClause =
        "*, categories(id, slug, name, department_code), product_images(id, url, alt_text, is_primary, sort_order), product_variants(id, name, sku, price_pkr, image_url, stock_qty), inventory(stock_qty, reserved_qty, low_stock_threshold)";

      if (id || slug) {
        let singleQuery = db.from("products").select(selectClause);
        singleQuery = id ? singleQuery.eq("id", id) : singleQuery.eq("slug", slug);
        if (!isAdmin) singleQuery = singleQuery.eq("is_active", true);
        const { data, error } = await singleQuery.maybeSingle();
        if (error) return fail(res, 400, error.message);
        if (!data) return fail(res, 404, "Product not found.");
        return ok(res, { product: mapProductRow(data) });
      }

      const search = (q.get("q") || "").trim();
      const categoryId = q.get("categoryId") || "";
      const dept = q.get("dept") || "";
      const brand = (q.get("brand") || "").trim();
      const featured = q.get("featured") === "1";
      const inStock = q.get("inStock") === "1";
      const minPrice = q.get("minPrice") ? Number(q.get("minPrice")) : null;
      const maxPrice = q.get("maxPrice") ? Number(q.get("maxPrice")) : null;
      const sort = q.get("sort") || "featured";
      const page = Math.max(1, parseInt(q.get("page") || "1", 10));
      const limit = Math.min(100, Math.max(1, parseInt(q.get("limit") || "24", 10)));
      const from = (page - 1) * limit;
      const to = from + limit - 1;

      let query = db.from("products").select(selectClause, { count: "exact" });
      if (!isAdmin) query = query.eq("is_active", true);
      if (categoryId) query = query.eq("category_id", categoryId);
      if (dept) query = query.eq("metadata->>dept", dept);
      if (brand) query = query.ilike("brand", `%${brand}%`);
      if (featured) query = query.eq("is_featured", true);
      if (Number.isFinite(minPrice)) query = query.gte("price_pkr", minPrice);
      if (Number.isFinite(maxPrice)) query = query.lte("price_pkr", maxPrice);
      if (search) {
        const safe = search.replace(/[%_,()]/g, " ").trim();
        if (safe) {
          query = query.or(`name.ilike.%${safe}%,brand.ilike.%${safe}%,model.ilike.%${safe}%,sku.ilike.%${safe}%`);
        }
      }

      if (sort === "price_asc") query = query.order("price_pkr", { ascending: true });
      else if (sort === "price_desc") query = query.order("price_pkr", { ascending: false });
      else if (sort === "az") query = query.order("name", { ascending: true });
      else if (sort === "za") query = query.order("name", { ascending: false });
      else query = query.order("is_featured", { ascending: false }).order("created_at", { ascending: false });

      const { data, count, error } = await query.range(from, to);
      if (error) return fail(res, 400, error.message);

      let products = (data || []).map(mapProductRow);
      if (inStock) products = products.filter((p) => p.stockQty > 0);

      return ok(res, {
        products,
        pagination: { page, limit, total: count || products.length }
      });
    }

    if (!["POST", "PATCH", "DELETE"].includes(req.method)) {
      return methodNotAllowed(res, ["GET", "POST", "PATCH", "DELETE"]);
    }

    if (!checkRateLimit(req, res, { key: "admin-products", max: 60, windowMs: 60_000 })) return;
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    const db = getAdminSupabase();

    if (req.method === "POST") {
      const body = await readJson(req);
      const parsed = parseBody(productSchema, body);
      if (!parsed.ok) return fail(res, 400, parsed.message, parsed.issues);

      const d = parsed.data;
      const { data: prod, error } = await db
        .from("products")
        .insert({
          category_id: d.categoryId,
          sku: d.sku,
          slug: d.slug.toLowerCase(),
          brand: d.brand,
          model: d.model,
          name: d.name,
          description: d.description,
          price_pkr: d.pricePkr,
          compare_at_price_pkr: d.compareAtPricePkr ?? null,
          is_featured: d.isFeatured,
          is_active: d.isActive
        })
        .select("*")
        .single();
      if (error) return fail(res, 400, error.message);

      await db.from("inventory").upsert({
        product_id: prod.id,
        stock_qty: d.stockQty,
        reserved_qty: 0,
        low_stock_threshold: d.lowStockThreshold
      });

      if (d.imageUrl) {
        await db.from("product_images").insert({
          product_id: prod.id,
          url: d.imageUrl,
          alt_text: d.name,
          is_primary: true,
          sort_order: 0
        });
      }

      if (d.variants.length) {
        const varRows = d.variants.map((v) => ({
          product_id: prod.id,
          name: v.name,
          sku: v.sku,
          price_pkr: v.pricePkr,
          image_url: v.imageUrl || d.imageUrl || "",
          stock_qty: v.stockQty
        }));
        await db.from("product_variants").insert(varRows);
      }

      const { data: full } = await db
        .from("products")
        .select("*, categories(id, slug, name, department_code), product_images(*), product_variants(*), inventory(*)")
        .eq("id", prod.id)
        .single();
      return ok(res, { product: mapProductRow(full || prod) }, 201);
    }

    const q = getQuery(req);
    const id = q.get("id");
    if (!id) return fail(res, 400, "Product id query parameter is required.");

    if (req.method === "PATCH") {
      const body = await readJson(req);
      const parsed = parseBody(productPatchSchema, body);
      if (!parsed.ok) return fail(res, 400, parsed.message, parsed.issues);

      const d = parsed.data;
      const patch = {};
      if (d.categoryId !== undefined) patch.category_id = d.categoryId;
      if (d.sku !== undefined) patch.sku = d.sku;
      if (d.slug !== undefined) patch.slug = d.slug.toLowerCase();
      if (d.brand !== undefined) patch.brand = d.brand;
      if (d.model !== undefined) patch.model = d.model;
      if (d.name !== undefined) patch.name = d.name;
      if (d.description !== undefined) patch.description = d.description;
      if (d.pricePkr !== undefined) patch.price_pkr = d.pricePkr;
      if (d.compareAtPricePkr !== undefined) patch.compare_at_price_pkr = d.compareAtPricePkr;
      if (d.isFeatured !== undefined) patch.is_featured = d.isFeatured;
      if (d.isActive !== undefined) patch.is_active = d.isActive;

      if (Object.keys(patch).length) {
        const { error } = await db.from("products").update(patch).eq("id", id);
        if (error) return fail(res, 400, error.message);
      }

      if (d.stockQty !== undefined || d.lowStockThreshold !== undefined) {
        const invPatch = { product_id: id };
        if (d.stockQty !== undefined) invPatch.stock_qty = d.stockQty;
        if (d.lowStockThreshold !== undefined) invPatch.low_stock_threshold = d.lowStockThreshold;
        await db.from("inventory").upsert(invPatch, { onConflict: "product_id" });
      }

      if (d.imageUrl !== undefined) {
        await db.from("product_images").delete().eq("product_id", id).eq("is_primary", true);
        if (d.imageUrl) {
          await db.from("product_images").insert({
            product_id: id,
            url: d.imageUrl,
            alt_text: d.name || "Product image",
            is_primary: true,
            sort_order: 0
          });
        }
      }

      if (d.variants !== undefined) {
        await db.from("product_variants").delete().eq("product_id", id);
        if (d.variants.length) {
          await db.from("product_variants").insert(
            d.variants.map((v) => ({
              product_id: id,
              name: v.name,
              sku: v.sku,
              price_pkr: v.pricePkr,
              image_url: v.imageUrl || d.imageUrl || "",
              stock_qty: v.stockQty
            }))
          );
        }
      }

      const { data: full, error: fetchErr } = await db
        .from("products")
        .select("*, categories(id, slug, name, department_code), product_images(*), product_variants(*), inventory(*)")
        .eq("id", id)
        .single();
      if (fetchErr) return fail(res, 404, "Product not found.");
      return ok(res, { product: mapProductRow(full) });
    }

    if (req.method === "DELETE") {
      const { error } = await db.from("products").delete().eq("id", id);
      if (error) {
        // Fallback soft-deactivate if referenced by order_items
        await db.from("products").update({ is_active: false }).eq("id", id);
        return ok(res, { deleted: false, deactivated: true, id });
      }
      return ok(res, { deleted: true, id });
    }
  } catch (err) {
    return fail(res, err.statusCode || 500, err.message || "Product request failed");
  }
}
