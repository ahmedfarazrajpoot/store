import { createClient } from "@supabase/supabase-js";
import { getEnv, isSupabaseAdminConfigured, isSupabaseConfigured } from "./env.js";

let publicClient = null;
let adminClient = null;
let testClients = null;

/**
 * Allows automated tests to inject mock Supabase clients without network calls.
 */
export function setSupabaseClientsForTest(clients) {
  testClients = clients;
  if (!clients) {
    publicClient = null;
    adminClient = null;
  }
}

export function getPublicSupabase() {
  if (testClients?.public) return testClients.public;
  if (!isSupabaseConfigured()) {
    const err = new Error("Supabase is not configured. Set SUPABASE_URL and SUPABASE_ANON_KEY.");
    err.statusCode = 503;
    throw err;
  }
  if (!publicClient) {
    const { supabaseUrl, supabaseAnonKey } = getEnv();
    publicClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
  }
  return publicClient;
}

export function getAdminSupabase() {
  if (testClients?.admin) return testClients.admin;
  if (!isSupabaseAdminConfigured()) {
    const err = new Error("Supabase service role key is not configured.");
    err.statusCode = 503;
    throw err;
  }
  if (!adminClient) {
    const { supabaseUrl, supabaseServiceRoleKey } = getEnv();
    adminClient = createClient(supabaseUrl, supabaseServiceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
  }
  return adminClient;
}

/**
 * Creates a request-scoped client running under the caller's JWT (respects RLS).
 */
export function getUserSupabase(accessToken) {
  if (testClients?.user) return testClients.user(accessToken);
  if (!isSupabaseConfigured()) {
    const err = new Error("Supabase is not configured.");
    err.statusCode = 503;
    throw err;
  }
  const { supabaseUrl, supabaseAnonKey } = getEnv();
  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {}
    }
  });
}
