import { requireAuth } from "../lib/auth.js";
import { isSupabaseAdminConfigured } from "../lib/env.js";
import { fail, getQuery, methodNotAllowed, ok, readJson } from "../lib/http.js";
import { checkRateLimit } from "../lib/rate-limit.js";
import { getAdminSupabase, getUserSupabase } from "../lib/supabase.js";
import { cartBulkSyncSchema, cartMutationSchema, parseBody } from "../lib/validate.js";

async function getOrCreateCartId(db, userId) {
  const { data: existing } = await db.from("carts").select("id").eq("user_id", userId).maybeSingle();
  if (existing?.id) return existing.id;
  const { data: created, error } = await db.from("carts").insert({ user_id: userId }).select("id").single();
  if (error) throw error;
  return created.id;
}

async function fetchCartItems(db, cartId) {
  const { data, error } = await db
    .from("cart_items")
    .select("*")
    .eq("cart_id", cartId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data || []).map((row) => ({
    key: row.item_key,
    productId: row.product_id,
    variantId: row.variant_id,
    name: row.name,
    variantName: row.variant_name,
    dept: row.dept,
    sub: row.sub,
    detail: row.detail,
    photo: row.photo,
    price: row.unit_price_pkr,
    qty: row.quantity
  }));
}

export default async function handler(req, res) {
  try {
    if (!["GET", "POST", "PATCH", "DELETE"].includes(req.method)) {
      return methodNotAllowed(res, ["GET", "POST", "PATCH", "DELETE"]);
    }
    if (!checkRateLimit(req, res, { key: "cart", max: 120, windowMs: 60_000 })) return;

    const ctx = await requireAuth(req, res);
    if (!ctx) return;

    const db = isSupabaseAdminConfigured() ? getAdminSupabase() : getUserSupabase(ctx.token);
    const cartId = await getOrCreateCartId(db, ctx.user.id);

    if (req.method === "GET") {
      const items = await fetchCartItems(db, cartId);
      return ok(res, { items });
    }

    if (req.method === "POST") {
      const body = await readJson(req);
      if (Array.isArray(body.items)) {
        const parsed = parseBody(cartBulkSyncSchema, body);
        if (!parsed.ok) return fail(res, 400, parsed.message, parsed.issues);

        for (const it of parsed.data.items) {
          const { data: ex } = await db
            .from("cart_items")
            .select("id, quantity")
            .eq("cart_id", cartId)
            .eq("item_key", it.itemKey)
            .maybeSingle();

          const nextQty = Math.min(99, (ex?.quantity || 0) + it.quantity);
          await db.from("cart_items").upsert(
            {
              cart_id: cartId,
              item_key: it.itemKey,
              product_id: it.productId || null,
              variant_id: it.variantId || null,
              name: it.name,
              variant_name: it.variantName || "",
              dept: it.dept || "D02",
              sub: it.sub || "",
              detail: it.detail || "",
              photo: it.photo || "",
              unit_price_pkr: it.unitPricePkr,
              quantity: nextQty
            },
            { onConflict: "cart_id,item_key" }
          );
        }
        const items = await fetchCartItems(db, cartId);
        return ok(res, { items });
      }

      const parsed = parseBody(cartMutationSchema, body);
      if (!parsed.ok) return fail(res, 400, parsed.message, parsed.issues);
      const it = parsed.data;

      const { data: ex } = await db
        .from("cart_items")
        .select("id, quantity")
        .eq("cart_id", cartId)
        .eq("item_key", it.itemKey)
        .maybeSingle();

      const nextQty = Math.min(99, (ex?.quantity || 0) + it.quantity);
      const { error } = await db.from("cart_items").upsert(
        {
          cart_id: cartId,
          item_key: it.itemKey,
          product_id: it.productId || null,
          variant_id: it.variantId || null,
          name: it.name,
          variant_name: it.variantName || "",
          dept: it.dept || "D02",
          sub: it.sub || "",
          detail: it.detail || "",
          photo: it.photo || "",
          unit_price_pkr: it.unitPricePkr,
          quantity: nextQty
        },
        { onConflict: "cart_id,item_key" }
      );
      if (error) return fail(res, 400, error.message);
      const items = await fetchCartItems(db, cartId);
      return ok(res, { items }, 201);
    }

    if (req.method === "PATCH") {
      const body = await readJson(req);
      const itemKey = String(body.itemKey || "");
      const quantity = parseInt(body.quantity, 10);
      if (!itemKey || !Number.isFinite(quantity)) {
        return fail(res, 400, "itemKey and numeric quantity are required.");
      }

      if (quantity <= 0) {
        await db.from("cart_items").delete().eq("cart_id", cartId).eq("item_key", itemKey);
      } else {
        const clamped = Math.min(99, Math.max(1, quantity));
        const { error } = await db
          .from("cart_items")
          .update({ quantity: clamped })
          .eq("cart_id", cartId)
          .eq("item_key", itemKey);
        if (error) return fail(res, 400, error.message);
      }

      const items = await fetchCartItems(db, cartId);
      return ok(res, { items });
    }

    if (req.method === "DELETE") {
      const q = getQuery(req);
      const clearAll = q.get("clear") === "1";
      const itemKey = q.get("itemKey");

      if (clearAll) {
        await db.from("cart_items").delete().eq("cart_id", cartId);
      } else if (itemKey) {
        await db.from("cart_items").delete().eq("cart_id", cartId).eq("item_key", itemKey);
      } else {
        return fail(res, 400, "Provide itemKey or clear=1.");
      }

      const items = await fetchCartItems(db, cartId);
      return ok(res, { items });
    }
  } catch (err) {
    return fail(res, err.statusCode || 500, err.message || "Cart operation failed");
  }
}
