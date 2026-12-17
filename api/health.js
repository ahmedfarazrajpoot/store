import { getEnv, isStripeConfigured, isSupabaseAdminConfigured, isSupabaseConfigured } from "../lib/env.js";
import { methodNotAllowed, ok } from "../lib/http.js";
import { getPublicSupabase } from "../lib/supabase.js";

export default async function handler(req, res) {
  if (req.method !== "GET") return methodNotAllowed(res, ["GET"]);

  const env = getEnv();
  const supabaseReady = isSupabaseConfigured();
  const supabaseAdminReady = isSupabaseAdminConfigured();
  const stripeReady = isStripeConfigured();

  let dbConnected = false;
  if (supabaseReady) {
    try {
      const sb = getPublicSupabase();
      const { error } = await sb.from("categories").select("id").limit(1);
      dbConnected = !error;
    } catch {
      dbConnected = false;
    }
  }

  return ok(res, {
    service: "project-genesis-api",
    features: {
      supabaseConfigured: supabaseReady,
      supabaseAdminConfigured: supabaseAdminReady,
      databaseConnected: dbConnected,
      stripeConfigured: stripeReady,
      stripePublishableKey: stripeReady ? env.stripePublishableKey : null
    }
  });
}
