import assert from "node:assert/strict";
import crypto from "node:crypto";
import { afterEach, beforeEach, describe, it } from "node:test";
import adminOrdersHandler from "../api/admin/orders.js";
import adminReportsHandler from "../api/admin/reports.js";
import checkoutStripeHandler from "../api/checkout-stripe.js";
import ordersHandler from "../api/orders.js";
import stripeWebhookHandler from "../api/stripe-webhook.js";
import { resetRateLimitsForTest } from "../lib/rate-limit.js";
import { clearTestEnv, createMockDatabase, installTestEnv, invokeHandler } from "./helpers/mock-env.js";

describe("Orders, Server-Side Price Verification, Stripe Checkout, Webhooks & Refunds", () => {
  let db;
  let customer;
  let admin;
  let productId;
  let mockStripe;

  beforeEach(() => {
    resetRateLimitsForTest();
    const catId = crypto.randomUUID();
    productId = crypto.randomUUID();

    db = createMockDatabase({
      categories: [{ id: catId, slug: "lights", name: "Studio Lights", department_code: "D08", is_active: true }],
      products: [{
        id: productId,
        category_id: catId,
        sku: "PG-RING-18",
        slug: "ring-light-18",
        brand: "Godox",
        model: "LR150",
        name: "Godox LR150 Ring Light",
        price_pkr: 4800,
        is_active: true
      }],
      inventory: [{ product_id: productId, stock_qty: 10, reserved_qty: 0, low_stock_threshold: 3 }]
    });

    customer = db.seedUser({ email: "ali@example.com", password: "Password123!", role: "customer", fullName: "Ali Raza" });
    admin = db.seedUser({ email: "admin@example.com", password: "AdminPass123!", role: "admin", fullName: "Admin" });

    mockStripe = {
      lastCreatedSession: null,
      retrievedSession: null,
      webhookEventToReturn: null,
      checkout: {
        sessions: {
          async create(params) {
            mockStripe.lastCreatedSession = params;
            return {
              id: "cs_test_123",
              url: "https://checkout.stripe.com/c/pay/cs_test_123",
              payment_status: "unpaid",
              metadata: params.metadata
            };
          },
          async retrieve(sessionId) {
            return mockStripe.retrievedSession || {
              id: sessionId,
              payment_status: "paid",
              payment_intent: "pi_test_999",
              metadata: { order_id: db.tables.orders[0]?.id }
            };
          }
        }
      },
      refunds: {
        async create({ payment_intent, amount }) {
          return { id: "re_test_777", payment_intent, amount, status: "succeeded" };
        }
      },
      webhooks: {
        constructEvent(_raw, sig, _secret) {
          if (sig !== "valid_sig") {
            const e = new Error("Invalid Stripe signature");
            e.statusCode = 400;
            throw e;
          }
          return mockStripe.webhookEventToReturn;
        }
      }
    };

    installTestEnv(db, mockStripe);
  });

  afterEach(() => {
    clearTestEnv();
  });

  it("ignores tampered client prices, validates Pakistani phone, creates COD order, and deducts stock", async () => {
    const badPhone = await invokeHandler(ordersHandler, {
      method: "POST",
      url: "/api/orders",
      body: {
        customerName: "Ali Raza",
        customerPhone: "12345",
        city: "Lahore",
        address: "House 12 Street 4 DHA",
        paymentMethod: "cod",
        items: [{ productId, name: "Godox LR150 Ring Light", quantity: 2, unitPricePkr: 1 }]
      }
    });
    assert.equal(badPhone.status, 400);

    const res = await invokeHandler(ordersHandler, {
      method: "POST",
      url: "/api/orders",
      headers: { authorization: `Bearer ${customer.token}` },
      body: {
        customerName: "Ali Raza",
        customerPhone: "+92 300 1234567",
        city: "Lahore",
        address: "House 12 Street 4 DHA Lahore",
        paymentMethod: "cod",
        items: [{ productId, name: "Godox LR150 Ring Light", quantity: 2, unitPricePkr: 1 }]
      }
    });
    assert.equal(res.status, 201);
    // Authoritative DB price (4800 * 2 = 9600), never client-tampered 1 PKR!
    assert.equal(res.json.order.total_pkr, 9600);
    assert.equal(res.json.order.customer_phone, "03001234567");
    assert.equal(db.tables.inventory[0].stock_qty, 8);

    // Customer sees order in order history
    const history = await invokeHandler(ordersHandler, {
      method: "GET",
      url: "/api/orders",
      headers: { authorization: `Bearer ${customer.token}` }
    });
    assert.equal(history.status, 200);
    assert.equal(history.json.orders.length, 1);
  });

  it("rejects out-of-stock orders with 409 Conflict", async () => {
    const res = await invokeHandler(ordersHandler, {
      method: "POST",
      url: "/api/orders",
      body: {
        customerName: "Ali Raza",
        customerPhone: "03001234567",
        city: "Lahore",
        address: "House 12 Street 4 DHA Lahore",
        paymentMethod: "cod",
        items: [{ productId, name: "Godox LR150 Ring Light", quantity: 25, unitPricePkr: 4800 }]
      }
    });
    assert.equal(res.status, 409);
  });

  it("creates Stripe Checkout Session in paisas, handles webhook completion idempotently, and processes refund", async () => {
    // 1. Create Stripe Checkout Session
    const createSession = await invokeHandler(checkoutStripeHandler, {
      method: "POST",
      url: "/api/checkout-stripe",
      headers: { authorization: `Bearer ${customer.token}` },
      body: {
        customerName: "Ali Raza",
        customerEmail: "ali@example.com",
        customerPhone: "0300-1234567",
        city: "Islamabad",
        address: "Sector F-10 Markaz Islamabad",
        paymentMethod: "stripe",
        items: [{ productId, name: "Godox LR150 Ring Light", quantity: 2, unitPricePkr: 100 }]
      }
    });
    assert.equal(createSession.status, 201);
    assert.equal(createSession.json.sessionId, "cs_test_123");
    assert.equal(mockStripe.lastCreatedSession.line_items[0].price_data.currency, "pkr");
    // 4800 PKR * 100 paisas = 480000
    assert.equal(mockStripe.lastCreatedSession.line_items[0].price_data.unit_amount, 480000);
    // Stock not deducted until paid
    assert.equal(db.tables.inventory[0].stock_qty, 10);

    // 2. Webhook rejects bad signature
    const badSig = await invokeHandler(stripeWebhookHandler, {
      method: "POST",
      url: "/api/stripe-webhook",
      headers: { "stripe-signature": "bad_sig" },
      rawBody: Buffer.from("{}")
    });
    assert.equal(badSig.status, 400);

    // 3. Valid checkout.session.completed webhook updates order, payment & inventory once
    const orderId = createSession.json.order.id;
    mockStripe.webhookEventToReturn = {
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_test_123",
          payment_status: "paid",
          payment_intent: "pi_test_999",
          metadata: { order_id: orderId }
        }
      }
    };
    const wh1 = await invokeHandler(stripeWebhookHandler, {
      method: "POST",
      url: "/api/stripe-webhook",
      headers: { "stripe-signature": "valid_sig" },
      rawBody: Buffer.from('{"id":"evt_1"}')
    });
    assert.equal(wh1.status, 200);
    assert.equal(db.tables.orders[0].payment_status, "paid");
    assert.equal(db.tables.orders[0].order_status, "confirmed");
    assert.equal(db.tables.inventory[0].stock_qty, 8);

    // Duplicate webhook must NOT double-deduct stock
    await invokeHandler(stripeWebhookHandler, {
      method: "POST",
      url: "/api/stripe-webhook",
      headers: { "stripe-signature": "valid_sig" },
      rawBody: Buffer.from('{"id":"evt_1"}')
    });
    assert.equal(db.tables.inventory[0].stock_qty, 8);

    // 4. Admin issues full Stripe refund -> marks refunded and restores inventory
    const refundRes = await invokeHandler(adminOrdersHandler, {
      method: "POST",
      url: "/api/admin/orders",
      headers: { authorization: `Bearer ${admin.token}` },
      body: { orderId }
    });
    assert.equal(refundRes.status, 200);
    assert.equal(refundRes.json.refundedPkr, 9600);
    assert.equal(refundRes.json.order.payment_status, "refunded");
    assert.equal(refundRes.json.order.order_status, "refunded");
    assert.equal(db.tables.inventory[0].stock_qty, 10);

    // 5. Sales report reflects refunded total accurately
    const rep = await invokeHandler(adminReportsHandler, {
      method: "GET",
      url: "/api/admin/reports",
      headers: { authorization: `Bearer ${admin.token}` }
    });
    assert.equal(rep.status, 200);
    assert.equal(rep.json.summary.refundedPkr, 9600);
  });

  it("marks failed Stripe payments properly via payment_intent.payment_failed webhook", async () => {
    const createSession = await invokeHandler(checkoutStripeHandler, {
      method: "POST",
      url: "/api/checkout-stripe",
      body: {
        customerName: "Tariq Mehmood",
        customerPhone: "03129876543",
        city: "Multan",
        address: "Model Town Block B Multan",
        paymentMethod: "stripe",
        items: [{ productId, name: "Godox LR150 Ring Light", quantity: 1, unitPricePkr: 4800 }]
      }
    });
    assert.equal(createSession.status, 201);
    db.tables.payments[0].stripe_payment_intent_id = "pi_fail_1";

    mockStripe.webhookEventToReturn = {
      type: "payment_intent.payment_failed",
      data: { object: { id: "pi_fail_1" } }
    };
    const whFail = await invokeHandler(stripeWebhookHandler, {
      method: "POST",
      url: "/api/stripe-webhook",
      headers: { "stripe-signature": "valid_sig" },
      rawBody: Buffer.from('{"id":"evt_fail"}')
    });
    assert.equal(whFail.status, 200);
    assert.equal(db.tables.payments[0].status, "failed");
    assert.equal(db.tables.orders[0].payment_status, "failed");
  });
});
