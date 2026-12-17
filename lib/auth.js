import { getEnv, isSupabaseAdminConfigured, isSupabaseConfigured } from "./env.js";
import { fail } from "./http.js";
import { getAdminSupabase, getPublicSupabase, getUserSupabase } from "./supabase.js";

/**
 * Extracts Bearer JWT from Authorization header or auth cookie.
 */
export function extractAccessToken(req) {
  const authHeader = req.headers?.authorization || req.headers?.Authorization;
  if (typeof authHeader === "string" && authHeader.toLowerCase().startsWith("bearer ")) {
    return authHeader.slice(7).trim();
  }
  const cookieHeader = req.headers?.cookie;
  if (typeof cookieHeader === "string") {
    for (const part of cookieHeader.split(";")) {
      const [k, ...rest] = part.trim().split("=");
      if (k === "pg_access_token") return decodeURIComponent(rest.join("="));
    }
  }
  return "";
}

/**
 * Resolves the authenticated Supabase user and their profile row (with admin role check).
 * Returns null if unauthenticated.
 */
export async function resolveAuthContext(req) {
  const token = extractAccessToken(req);
  if (!token || !isSupabaseConfigured()) return null;

  const pub = getPublicSupabase();
  const { data, error } = await pub.auth.getUser(token);
  if (error || !data?.user) return null;

  const user = data.user;
  const db = isSupabaseAdminConfigured() ? getAdminSupabase() : getUserSupabase(token);
  const { data: profile } = await db
    .from("profiles")
    .select("id, email, full_name, phone, city, address, role, created_at")
    .eq("id", user.id)
    .maybeSingle();

  const { adminEmails } = getEnv();
  const emailLower = (user.email || "").toLowerCase();
  const isAdmin = profile?.role === "admin" || (emailLower && adminEmails.includes(emailLower));

  return {
    token,
    user,
    profile: profile || {
      id: user.id,
      email: user.email,
      full_name: user.user_metadata?.full_name || "",
      phone: user.user_metadata?.phone || "",
      city: user.user_metadata?.city || "",
      address: user.user_metadata?.address || "",
      role: isAdmin ? "admin" : "customer"
    },
    isAdmin
  };
}

/**
 * Middleware-style guard for authenticated customer endpoints.
 */
export async function requireAuth(req, res) {
  const ctx = await resolveAuthContext(req);
  if (!ctx) {
    fail(res, 401, "Authentication required. Please log in.");
    return null;
  }
  return ctx;
}

/**
 * Middleware-style guard for admin-only endpoints (RBAC).
 */
export async function requireAdmin(req, res) {
  const ctx = await requireAuth(req, res);
  if (!ctx) return null;
  if (!ctx.isAdmin) {
    fail(res, 403, "Forbidden. Administrator access is required.");
    return null;
  }
  return ctx;
}
