import { requireAdmin } from "../../lib/auth.js";
import { fail, getQuery, methodNotAllowed, ok, readJson } from "../../lib/http.js";
import { adjustInventoryForItems } from "../../lib/order-service.js";
import { checkRateLimit } from "../../lib/rate-limit.js";
import { getStripe, toStripePkrPaisas } from "../../lib/stripe.js";
import { getAdminSupabase } from "../../lib/supabase.js";
import { orderStatusPatchSchema, parseBody, refundRequestSchema } from "../../lib/validate.js";

export default async function handler(req, res) {
  try {
    if (!["GET", "PATCH", "POST"].includes(req.method)) {
      return methodNotAllowed(res, ["GET", "PATCH", "POST"]);
    }
    if (!checkRateLimit(req, res, { key: "admin-orders", max: 80, windowMs: 60_000 })) return;

    const admin = await requireAdmin(req, res);
    if (!admin) return;
    const db = getAdminSupabase();

    if (req.method === "GET") {
      const q = getQuery(req);
      const status = q.get("status") || "";
      const paymentMethod = q.get("paymentMethod") || "";
      const search = (q.get("q") || "").trim();

      let query = db
        .from("orders")
        .select("*, order_items(*), payments(*)")
        .order("created_at", { ascending: false })
        .limit(100);

      if (status) query = query.eq("order_status", status);
      if (paymentMethod) query = query.eq("payment_method", paymentMethod);
      if (search) {
        const safe = search.replace(/[%_,()]/g, " ").trim();
        if (safe) {
          query = query.or(`order_number.ilike.%${safe}%,customer_name.ilike.%${safe}%,customer_phone.ilike.%${safe}%,city.ilike.%${safe}%`);
        }
      }

      const { data, error } = await query;
      if (error) return fail(res, 400, error.message);
      return ok(res, { orders: data || [] });
    }

    if (req.method === "PATCH") {
      const q = getQuery(req);
      const id = q.get("id");
      if (!id) return fail(res, 400, "Order id query parameter is required.");

      const body = await readJson(req);
      const parsed = parseBody(orderStatusPatchSchema, body);
      if (!parsed.ok) return fail(res, 400, parsed.message, parsed.issues);

      const { data: existing, error: findErr } = await db
        .from("orders")
        .select("*, order_items(*)")
        .eq("id", id)
        .single();
      if (findErr || !existing) return fail(res, 404, "Order not found.");

      const patch = {};
      if (parsed.data.orderStatus !== undefined) patch.order_status = parsed.data.orderStatus;
      if (parsed.data.paymentStatus !== undefined) patch.payment_status = parsed.data.paymentStatus;
      if (parsed.data.notes !== undefined) patch.notes = parsed.data.notes;

      const { data: updated, error } = await db
        .from("orders")
        .update(patch)
        .eq("id", id)
        .select("*, order_items(*), payments(*)")
        .single();
      if (error) return fail(res, 400, error.message);

      if (parsed.data.paymentStatus !== undefined) {
        await db.from("payments").update({ status: parsed.data.paymentStatus }).eq("order_id", id);
      }

      // Restore inventory if moving an active non-Stripe-pending order into cancelled
      if (
        existing.order_status !== "cancelled" &&
        parsed.data.orderStatus === "cancelled" &&
        (existing.payment_method !== "stripe" || existing.payment_status === "paid")
      ) {
        await adjustInventoryForItems(
          db,
          (existing.order_items || []).map((it) => ({
            productId: it.product_id,
            variantId: it.variant_id,
            quantity: it.quantity
          })),
          +1
        );
      }

      return ok(res, { order: updated });
    }

    if (req.method === "POST") {
      const body = await readJson(req);
      const parsed = parseBody(refundRequestSchema, body);
      if (!parsed.ok) return fail(res, 400, parsed.message, parsed.issues);

      const { orderId, amountPkr, reason } = parsed.data;
      const { data: order, error: ordErr } = await db
        .from("orders")
        .select("*, order_items(*), payments(*)")
        .eq("id", orderId)
        .single();
      if (ordErr || !order) return fail(res, 404, "Order not found.");

      const payment = (order.payments || [])[0];
      if (!payment || payment.provider !== "stripe" || !payment.stripe_payment_intent_id) {
        return fail(res, 400, "Refunds via API are only supported for Stripe-paid orders.");
      }
      if (payment.status !== "paid" && payment.status !== "partially_refunded") {
        return fail(res, 400, `Cannot refund a payment with status "${payment.status}".`);
      }

      const remainingPkr = Math.max(0, Number(payment.amount_pkr) - Number(payment.refunded_amount_pkr || 0));
      const refundPkr = amountPkr ? Math.min(amountPkr, remainingPkr) : remainingPkr;
      if (refundPkr <= 0) return fail(res, 400, "Order has already been fully refunded.");

      const stripe = getStripe();
      const refund = await stripe.refunds.create({
        payment_intent: payment.stripe_payment_intent_id,
        amount: toStripePkrPaisas(refundPkr),
        reason
      });

      const totalRefundedPkr = Number(payment.refunded_amount_pkr || 0) + refundPkr;
      const isFullRefund = totalRefundedPkr >= Number(payment.amount_pkr);
      const nextPayStatus = isFullRefund ? "refunded" : "partially_refunded";

      await db
        .from("payments")
        .update({
          status: nextPayStatus,
          refunded_amount_pkr: totalRefundedPkr,
          raw_event: refund
        })
        .eq("id", payment.id);

      const { data: updatedOrder } = await db
        .from("orders")
        .update({
          payment_status: nextPayStatus,
          ...(isFullRefund ? { order_status: "refunded" } : {})
        })
        .eq("id", order.id)
        .select("*, order_items(*), payments(*)")
        .single();

      if (isFullRefund && order.order_items?.length) {
        await adjustInventoryForItems(
          db,
          order.order_items.map((it) => ({
            productId: it.product_id,
            variantId: it.variant_id,
            quantity: it.quantity
          })),
          +1
        );
      }

      return ok(res, { refundId: refund.id, refundedPkr: refundPkr, order: updatedOrder });
    }
  } catch (err) {
    return fail(res, err.statusCode || 500, err.message || "Admin orders action failed");
  }
}
