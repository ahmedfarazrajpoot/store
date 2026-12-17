import { fail, methodNotAllowed, ok, readRawBody } from "../lib/http.js";
import { adjustInventoryForItems } from "../lib/order-service.js";
import { constructStripeWebhookEvent } from "../lib/stripe.js";
import { getAdminSupabase } from "../lib/supabase.js";
import { finalizePaidStripeSession } from "./checkout-stripe.js";

export const config = {
  api: {
    bodyParser: false
  }
};

export default async function handler(req, res) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);

  try {
    const rawBody = await readRawBody(req);
    const signature = req.headers["stripe-signature"];
    const event = constructStripeWebhookEvent(rawBody, signature);
    const db = getAdminSupabase();

    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object;
        if (session.payment_status === "paid") {
          await finalizePaidStripeSession(db, session);
        }
        break;
      }

      case "checkout.session.expired": {
        const session = event.data.object;
        const { data: payment } = await db
          .from("payments")
          .select("*")
          .eq("stripe_session_id", session.id)
          .maybeSingle();
        if (payment && payment.status === "pending") {
          await db.from("payments").update({ status: "failed", raw_event: event }).eq("id", payment.id);
          await db
            .from("orders")
            .update({ payment_status: "failed", order_status: "cancelled" })
            .eq("id", payment.order_id);
        }
        break;
      }

      case "payment_intent.payment_failed": {
        const intent = event.data.object;
        const { data: payment } = await db
          .from("payments")
          .select("*")
          .eq("stripe_payment_intent_id", intent.id)
          .maybeSingle();
        if (payment && payment.status !== "paid") {
          await db.from("payments").update({ status: "failed", raw_event: event }).eq("id", payment.id);
          await db.from("orders").update({ payment_status: "failed" }).eq("id", payment.order_id);
        }
        break;
      }

      case "charge.refunded": {
        const charge = event.data.object;
        const intentId = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id;
        if (!intentId) break;

        const { data: payment } = await db
          .from("payments")
          .select("*")
          .eq("stripe_payment_intent_id", intentId)
          .maybeSingle();
        if (!payment) break;

        const refundedPkr = Math.round(Number(charge.amount_refunded || 0) / 100);
        const fullRefund = refundedPkr >= Number(payment.amount_pkr || 0);
        const nextPayStatus = fullRefund ? "refunded" : "partially_refunded";

        const wasRefunded = payment.status === "refunded";
        await db
          .from("payments")
          .update({ status: nextPayStatus, refunded_amount_pkr: refundedPkr, raw_event: event })
          .eq("id", payment.id);

        await db
          .from("orders")
          .update({
            payment_status: nextPayStatus,
            ...(fullRefund ? { order_status: "refunded" } : {})
          })
          .eq("id", payment.order_id);

        if (fullRefund && !wasRefunded) {
          const { data: items } = await db
            .from("order_items")
            .select("product_id, variant_id, quantity")
            .eq("order_id", payment.order_id);
          if (items?.length) {
            await adjustInventoryForItems(
              db,
              items.map((it) => ({
                productId: it.product_id,
                variantId: it.variant_id,
                quantity: it.quantity
              })),
              +1
            );
          }
        }
        break;
      }

      default:
        break;
    }

    return ok(res, { received: true, type: event.type });
  } catch (err) {
    return fail(res, err.statusCode || 400, err.message || "Webhook verification failed");
  }
}
