import { requireAuth, resolveAuthContext } from "../lib/auth.js";
import { fail, methodNotAllowed, ok, readJson } from "../lib/http.js";
import { createPersistedOrder, resolveAndValidateOrderItems } from "../lib/order-service.js";
import { checkRateLimit } from "../lib/rate-limit.js";
import { getAdminSupabase } from "../lib/supabase.js";
import { createOrderSchema, parseBody } from "../lib/validate.js";

export default async function handler(req, res) {
  try {
    if (req.method === "GET") {
      const ctx = await requireAuth(req, res);
      if (!ctx) return;

      const db = getAdminSupabase();
      const { data, error } = await db
        .from("orders")
        .select("*, order_items(*), payments(id, provider, status, amount_pkr, refunded_amount_pkr, stripe_session_id)")
        .eq("user_id", ctx.user.id)
        .order("created_at", { ascending: false });

      if (error) return fail(res, 400, error.message);
      return ok(res, { orders: data || [] });
    }

    if (req.method !== "POST") return methodNotAllowed(res, ["GET", "POST"]);
    if (!checkRateLimit(req, res, { key: "orders", max: 20, windowMs: 60_000 })) return;

    const body = await readJson(req);
    const parsed = parseBody(createOrderSchema, body);
    if (!parsed.ok) return fail(res, 400, parsed.message, parsed.issues);

    if (parsed.data.paymentMethod === "stripe") {
      return fail(res, 400, "Use /api/checkout-stripe for Stripe card payments.");
    }

    const ctx = await resolveAuthContext(req);
    const db = getAdminSupabase();
    const pricing = await resolveAndValidateOrderItems(db, parsed.data.items);
    const created = await createPersistedOrder(db, {
      userId: ctx?.user?.id || null,
      orderInput: parsed.data,
      pricing
    });

    // Clear authenticated user's saved cart once order succeeds
    if (ctx?.user?.id) {
      const { data: cart } = await db.from("carts").select("id").eq("user_id", ctx.user.id).maybeSingle();
      if (cart?.id) await db.from("cart_items").delete().eq("cart_id", cart.id);
    }

    return ok(
      res,
      {
        order: created.order,
        items: created.items,
        payment: created.payment
      },
      201
    );
  } catch (err) {
    return fail(res, err.statusCode || 500, err.message || "Order request failed");
  }
}
