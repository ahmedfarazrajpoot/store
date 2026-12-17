import Stripe from "stripe";
import { getEnv, isStripeConfigured } from "./env.js";

let stripeInstance = null;
let testStripeOverride = null;

export function setStripeForTest(mockStripe) {
  testStripeOverride = mockStripe;
  if (!mockStripe) stripeInstance = null;
}

export function getStripe() {
  if (testStripeOverride) return testStripeOverride;
  if (!isStripeConfigured()) {
    const err = new Error("Stripe is not configured. Set STRIPE_SECRET_KEY in environment variables.");
    err.statusCode = 503;
    throw err;
  }
  if (!stripeInstance) {
    const { stripeSecretKey } = getEnv();
    stripeInstance = new Stripe(stripeSecretKey, {
      apiVersion: "2025-02-24.acacia"
    });
  }
  return stripeInstance;
}

/**
 * Converts integer PKR amount to Stripe zero-decimal-safe smallest unit (paisas).
 * Stripe expects PKR amounts in paisas (1 PKR = 100 paisas).
 */
export function toStripePkrPaisas(amountPkr) {
  return Math.max(0, Math.round(Number(amountPkr || 0) * 100));
}

export function constructStripeWebhookEvent(rawBody, signatureHeader) {
  const stripe = getStripe();
  const { stripeWebhookSecret } = getEnv();
  if (!stripeWebhookSecret || stripeWebhookSecret.includes("replace_me")) {
    const err = new Error("STRIPE_WEBHOOK_SECRET is not configured.");
    err.statusCode = 503;
    throw err;
  }
  if (!signatureHeader) {
    const err = new Error("Missing stripe-signature header.");
    err.statusCode = 400;
    throw err;
  }
  return stripe.webhooks.constructEvent(rawBody, signatureHeader, stripeWebhookSecret);
}
