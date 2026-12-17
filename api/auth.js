import { resolveAuthContext } from "../lib/auth.js";
import { getEnv, isSupabaseAdminConfigured } from "../lib/env.js";
import { fail, getQuery, methodNotAllowed, ok, readJson, resolveRequestOrigin } from "../lib/http.js";
import { checkRateLimit } from "../lib/rate-limit.js";
import { getAdminSupabase, getPublicSupabase } from "../lib/supabase.js";
import { loginSchema, parseBody, profileUpdateSchema, recoverSchema, signupSchema } from "../lib/validate.js";

function serializeAuthPayload(session, user, profile, isAdmin) {
  return {
    accessToken: session?.access_token || null,
    refreshToken: session?.refresh_token || null,
    expiresAt: session?.expires_at || null,
    user: user
      ? {
          id: user.id,
          email: user.email,
          emailConfirmed: Boolean(user.email_confirmed_at),
          fullName: profile?.full_name || user.user_metadata?.full_name || "",
          phone: profile?.phone || user.user_metadata?.phone || "",
          city: profile?.city || user.user_metadata?.city || "",
          address: profile?.address || user.user_metadata?.address || "",
          role: isAdmin ? "admin" : profile?.role || "customer",
          isAdmin: Boolean(isAdmin)
        }
      : null
  };
}

export default async function handler(req, res) {
  try {
    if (req.method === "GET") {
      const ctx = await resolveAuthContext(req);
      if (!ctx) return ok(res, { authenticated: false, user: null });
      return ok(res, {
        authenticated: true,
        ...serializeAuthPayload(null, ctx.user, ctx.profile, ctx.isAdmin)
      });
    }

    if (req.method === "PATCH") {
      const ctx = await resolveAuthContext(req);
      if (!ctx) return fail(res, 401, "Authentication required.");
      const body = await readJson(req);
      const parsed = parseBody(profileUpdateSchema, body);
      if (!parsed.ok) return fail(res, 400, parsed.message, parsed.issues);

      const db = isSupabaseAdminConfigured() ? getAdminSupabase() : getPublicSupabase();
      const { data: updated, error } = await db
        .from("profiles")
        .update({
          full_name: parsed.data.fullName,
          phone: parsed.data.phone || "",
          city: parsed.data.city || "",
          address: parsed.data.address || ""
        })
        .eq("id", ctx.user.id)
        .select("*")
        .single();
      if (error) return fail(res, 400, error.message);

      return ok(res, serializeAuthPayload(null, ctx.user, updated, ctx.isAdmin));
    }

    if (req.method !== "POST") return methodNotAllowed(res, ["GET", "POST", "PATCH"]);

    if (!checkRateLimit(req, res, { key: "auth", max: 25, windowMs: 60_000 })) return;

    const q = getQuery(req);
    const body = await readJson(req);
    const action = String(q.get("action") || body.action || "").toLowerCase();
    const pub = getPublicSupabase();
    const origin = resolveRequestOrigin(req, getEnv().appUrl);

    if (action === "signup") {
      const parsed = parseBody(signupSchema, body);
      if (!parsed.ok) return fail(res, 400, parsed.message, parsed.issues);
      const { email, password, fullName, phone, city, address } = parsed.data;

      const { data, error } = await pub.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: `${origin}/#/account?verified=1`,
          data: { full_name: fullName, phone: phone || "", city: city || "", address: address || "" }
        }
      });
      if (error) return fail(res, 400, error.message);

      // Sync profile fields cleanly if service role is active
      if (data.user && isSupabaseAdminConfigured()) {
        const adminDb = getAdminSupabase();
        const isBootstrapAdmin = getEnv().adminEmails.includes(email.toLowerCase());
        await adminDb.from("profiles").upsert(
          {
            id: data.user.id,
            email,
            full_name: fullName,
            phone: phone || "",
            city: city || "",
            address: address || "",
            role: isBootstrapAdmin ? "admin" : "customer"
          },
          { onConflict: "id" }
        );
      }

      return ok(
        res,
        {
          needsEmailVerification: !data.session,
          message: data.session
            ? "Account created and signed in."
            : "Account created. Please check your email to verify your address before logging in.",
          ...serializeAuthPayload(
            data.session,
            data.user,
            { full_name: fullName, phone: phone || "", city: city || "", address: address || "", role: "customer" },
            false
          )
        },
        201
      );
    }

    if (action === "login") {
      const parsed = parseBody(loginSchema, body);
      if (!parsed.ok) return fail(res, 400, parsed.message, parsed.issues);

      const { data, error } = await pub.auth.signInWithPassword({
        email: parsed.data.email,
        password: parsed.data.password
      });
      if (error) return fail(res, 401, error.message);

      let profile = null;
      const db = isSupabaseAdminConfigured() ? getAdminSupabase() : pub;
      if (data.user) {
        const resProf = await db.from("profiles").select("*").eq("id", data.user.id).maybeSingle();
        profile = resProf.data;
      }
      const isAdmin =
        profile?.role === "admin" ||
        getEnv().adminEmails.includes((data.user?.email || "").toLowerCase());

      return ok(res, {
        message: "Logged in successfully.",
        ...serializeAuthPayload(data.session, data.user, profile, isAdmin)
      });
    }

    if (action === "refresh") {
      const refreshToken = String(body.refreshToken || "");
      if (!refreshToken) return fail(res, 400, "refreshToken is required.");
      const { data, error } = await pub.auth.refreshSession({ refresh_token: refreshToken });
      if (error || !data.session) return fail(res, 401, error?.message || "Session expired.");
      const isAdmin = getEnv().adminEmails.includes((data.user?.email || "").toLowerCase());
      return ok(res, serializeAuthPayload(data.session, data.user, null, isAdmin));
    }

    if (action === "recover") {
      const parsed = parseBody(recoverSchema, body);
      if (!parsed.ok) return fail(res, 400, parsed.message, parsed.issues);

      const { error } = await pub.auth.resetPasswordForEmail(parsed.data.email, {
        redirectTo: `${origin}/#/reset-password`
      });
      if (error) return fail(res, 400, error.message);

      return ok(res, {
        message: "If an account exists for that email, a password recovery link has been sent."
      });
    }

    if (action === "update-password") {
      const ctx = await resolveAuthContext(req);
      if (!ctx) return fail(res, 401, "Valid recovery or login session required.");
      const newPassword = String(body.password || "");
      if (newPassword.length < 8) return fail(res, 400, "Password must be at least 8 characters.");
      if (!isSupabaseAdminConfigured()) return fail(res, 503, "Admin service key required for password update.");

      const { error } = await getAdminSupabase().auth.admin.updateUserById(ctx.user.id, {
        password: newPassword
      });
      if (error) return fail(res, 400, error.message);
      return ok(res, { message: "Password updated successfully." });
    }

    if (action === "logout") {
      return ok(res, { message: "Logged out." });
    }

    return fail(res, 400, "Unknown auth action.");
  } catch (err) {
    return fail(res, err.statusCode || 500, err.message || "Authentication error");
  }
}
