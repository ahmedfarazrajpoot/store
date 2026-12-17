import { resolveAuthContext } from "../lib/auth.js";
import { getEnv } from "../lib/env.js";
import { fail, getQuery, methodNotAllowed, ok, readJson, resolveRequestOrigin } from "../lib/http.js";
import { adjustInventoryForItems, createPersistedOrder, resolveAndValidateOrderItems } from "../lib/order-service.js";
import { checkRateLimit } from "../lib/rate-limit.js";
import { getStripe, toStripePkrPaisas } from "../lib/stripe.js";
import { getAdminSupabase } from "../lib/supabase.js";
import { createOrderSchema, parseBody } from "../lib/validate.js";

const MIN_STRIPE_PKR = 150;

export async function finalizePaidStripeSession(db, session) {
  const sessionId = session.id;
  const orderId = session.metadata?.order_id;
  const intentId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id || null;

  const { data: payment } = await db
    .from("payments")
    .select("*")
    .or(orderId ? `stripe_session_id.eq.${sessionId},order_id.eq.${orderId}` : `stripe_session_id.eq.${sessionId}`)
    .maybeSingle();

  if (!payment) return null;

  const alreadyPaid = payment.status === "paid";
  if (!alreadyPaid) {
    await db
      .from("payments")
      .update({
        status: "paid",
        stripe_session_id: sessionId,
        stripe_payment_intent_id: intentId,
        raw_event: session
      })
      .eq("id", payment.id);

    const { data: order } = await db
      .from("orders")
      .update({ payment_status: "paid", order_status: "confirmed" })
      .eq("id", payment.order_id)
      .select("*, order_items(*)")
      .single();

    if (order?.order_items?.length) {
      await adjustInventoryForItems(
        db,
        order.order_items.map((it) => ({
          productId: it.product_id,
          variantId: it.variant_id,
          quantity: it.quantity
        })),
        -1
      );
    }

    if (order?.user_id) {
      const { data: cart } = await db.from("carts").select("id").eq("user_id", order.user_id).maybeSingle();
      if (cart?.id) await db.from("cart_items").delete().eq("cart_id", cart.id);
    }

    return order;
  }

  const { data: existingOrder } = await db
    .from("orders")
    .select("*, order_items(*)")
    .eq("id", payment.order_id)
    .single();
  return existingOrder;
}

export default async function handler(req, res) {
  try {
    if (req.method === "GET") {
      const q = getQuery(req);
      const sessionId = q.get("session_id");
      if (!sessionId) return fail(res, 400, "session_id query parameter is required.");

      const stripe = getStripe();
      const db = getAdminSupabase();
      const session = await stripe.checkout.sessions.retrieve(sessionId);

      if (session.payment_status === "paid") {
        const order = await finalizePaidStripeSession(db, session);
        return ok(res, {
          verified: true,
          paymentStatus: "paid",
          order
        });
      }

      return ok(res, {
        verified: false,
        paymentStatus: session.payment_status || "unpaid",
        orderNumber: session.metadata?.order_number || null
      });
    }

    if (req.method !== "POST") return methodNotAllowed(res, ["GET", "POST"]);
    if (!checkRateLimit(req, res, { key: "stripe-checkout", max: 15, windowMs: 60_000 })) return;

    const body = await readJson(req);
    const parsed = parseBody(createOrderSchema, { ...body, paymentMethod: "stripe" });
    if (!parsed.ok) return fail(res, 400, parsed.message, parsed.issues);

    const ctx = await resolveAuthContext(req);
    const db = getAdminSupabase();
    const stripe = getStripe();

    const pricing = await resolveAndValidateOrderItems(db, parsed.data.items);
    if (pricing.totalPkr < MIN_STRIPE_PKR) {
      return fail(res, 400, `Stripe online card payments require a minimum order total of Rs ${MIN_STRIPE_PKR}.`);
    }

    const { order, payment } = await createPersistedOrder(db, {
      userId: ctx?.user?.id || null,
      orderInput: parsed.data,
      pricing,
      paymentOverrides: { paymentStatus: "pending", orderStatus: "pending" }
    });

    const origin = resolveRequestOrigin(req, getEnv().appUrl);
    const lineItems = pricing.items.map((it) => ({
      price_data: {
        currency: "pkr",
        product_data: {
          name: it.variantName ? `${it.name} — ${it.variantName}` : it.name,
          metadata: { sku: it.sku || "" }
        },
        unit_amount: toStripePkrPaisas(it.unitPricePkr)
      },
      quantity: it.quantity
    }));

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      payment_method_types: ["card"],
      customer_email: parsed.data.customerEmail || ctx?.user?.email || undefined,
      line_items: lineItems,
      success_url: `${origin}/#/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/#/checkout/cancel?order=${encodeURIComponent(order.order_number)}`,
      metadata: {
        order_id: order.id,
        order_number: order.order_number,
        user_id: ctx?.user?.id || ""
      }
    });

    await db
      .from("payments")
      .update({ stripe_session_id: session.id })
      .eq("id", payment.id);

    return ok(
      res,
      {
        sessionId: session.id,
        url: session.url,
        order
      },
      201
    );
  } catch (err) {
    return fail(res, err.statusCode || 500, err.message || "Stripe checkout failed");
  }
}
