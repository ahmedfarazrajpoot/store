import fs from "node:fs";
import path from "node:path";

let envLoaded = false;

/**
 * Loads .env and .env.local into process.env when running locally (no-op if already set).
 */
export function loadLocalEnv(rootDir = process.cwd()) {
  if (envLoaded) return;
  envLoaded = true;
  for (const name of [".env", ".env.local"]) {
    const file = path.join(rootDir, name);
    if (!fs.existsSync(file)) continue;
    const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) process.env[key] = val;
    }
  }
}

/**
 * Returns validated runtime configuration without throwing at import time.
 */
export function getEnv() {
  loadLocalEnv();
  const appUrl = (process.env.APP_URL || "http://localhost:3000").replace(/\/+$/, "");
  const adminEmails = String(process.env.ADMIN_EMAILS || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  return {
    supabaseUrl: (process.env.SUPABASE_URL || "").trim(),
    supabaseAnonKey: (process.env.SUPABASE_ANON_KEY || "").trim(),
    supabaseServiceRoleKey: (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim(),
    storageBucket: (process.env.SUPABASE_STORAGE_BUCKET || "product-images").trim(),
    stripePublishableKey: (process.env.STRIPE_PUBLISHABLE_KEY || "").trim(),
    stripeSecretKey: (process.env.STRIPE_SECRET_KEY || "").trim(),
    stripeWebhookSecret: (process.env.STRIPE_WEBHOOK_SECRET || "").trim(),
    appUrl,
    adminEmails,
    isProd: process.env.NODE_ENV === "production"
  };
}

export function isSupabaseConfigured() {
  const e = getEnv();
  return Boolean(
    e.supabaseUrl &&
    e.supabaseAnonKey &&
    !e.supabaseUrl.includes("your-project-ref")
  );
}

export function isSupabaseAdminConfigured() {
  const e = getEnv();
  return Boolean(isSupabaseConfigured() && e.supabaseServiceRoleKey && !e.supabaseServiceRoleKey.includes("your-supabase"));
}

export function isStripeConfigured() {
  const e = getEnv();
  return Boolean(e.stripeSecretKey && !e.stripeSecretKey.includes("replace_me"));
}
