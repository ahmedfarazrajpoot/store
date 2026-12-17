import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { setStripeForTest } from "../../lib/stripe.js";
import { setSupabaseClientsForTest } from "../../lib/supabase.js";

/**
 * Creates a minimal in-memory Supabase query builder & auth/storage stub
 * for deterministic automated API testing without requiring network credentials.
 */
export function createMockDatabase(initial = {}) {
  const tables = {
    profiles: [],
    categories: [],
    products: [],
    product_variants: [],
    product_images: [],
    inventory: [],
    carts: [],
    cart_items: [],
    orders: [],
    order_items: [],
    payments: [],
    ...initial
  };
  const users = new Map();
  const uploads = [];

  function clone(v) {
    return JSON.parse(JSON.stringify(v));
  }

  function hydrateRelations(tableName, row) {
    const out = clone(row);
    if (tableName === "products") {
      out.categories = tables.categories.find((c) => c.id === row.category_id) || null;
      out.product_images = tables.product_images.filter((im) => im.product_id === row.id);
      out.product_variants = tables.product_variants.filter((v) => v.product_id === row.id);
      out.inventory = tables.inventory.filter((inv) => inv.product_id === row.id);
    }
    if (tableName === "inventory") {
      out.products = tables.products.find((p) => p.id === row.product_id) || null;
    }
    if (tableName === "orders") {
      out.order_items = tables.order_items.filter((oi) => oi.order_id === row.id);
      out.payments = tables.payments.filter((p) => p.order_id === row.id);
    }
    return out;
  }

  function queryBuilder(tableName) {
    const state = {
      op: "select",
      filters: [],
      orExpr: null,
      orderBy: [],
      rangeBounds: null,
      limitCount: null,
      payload: null,
      upsertConflict: null,
      head: false,
      wantCount: false,
      singleMode: null
    };

    const builder = {
      select(_cols, opts) {
        if (opts?.head) state.head = true;
        if (opts?.count) state.wantCount = true;
        return builder;
      },
      insert(rows) {
        state.op = "insert";
        state.payload = Array.isArray(rows) ? rows : [rows];
        return builder;
      },
      update(patch) {
        state.op = "update";
        state.payload = patch;
        return builder;
      },
      upsert(rows, opts) {
        state.op = "upsert";
        state.payload = Array.isArray(rows) ? rows : [rows];
        state.upsertConflict = opts?.onConflict || "id";
        return builder;
      },
      delete() {
        state.op = "delete";
        return builder;
      },
      eq(col, val) {
        state.filters.push((r) => r[col] === val);
        return builder;
      },
      in(col, vals) {
        const set = new Set(vals);
        state.filters.push((r) => set.has(r[col]));
        return builder;
      },
      gte(col, val) {
        state.filters.push((r) => Number(r[col]) >= Number(val));
        return builder;
      },
      lte(col, val) {
        state.filters.push((r) => Number(r[col]) <= Number(val));
        return builder;
      },
      ilike(col, pat) {
        const needle = String(pat).replace(/%/g, "").toLowerCase();
        state.filters.push((r) => String(r[col] || "").toLowerCase().includes(needle));
        return builder;
      },
      or(expr) {
        state.orExpr = expr;
        return builder;
      },
      order(col, opts) {
        state.orderBy.push({ col, asc: opts?.ascending !== false });
        return builder;
      },
      limit(n) {
        state.limitCount = n;
        return builder;
      },
      range(from, to) {
        state.rangeBounds = [from, to];
        return builder;
      },
      single() {
        state.singleMode = "single";
        return builder;
      },
      maybeSingle() {
        state.singleMode = "maybe";
        return builder;
      },
      then(resolve, reject) {
        try {
          resolve(execute());
        } catch (err) {
          reject(err);
        }
      }
    };

    function matchesRow(r) {
      for (const f of state.filters) {
        if (!f(r)) return false;
      }
      if (state.orExpr) {
        const parts = state.orExpr.split(",");
        const anyOk = parts.some((p) => {
          const m = p.match(/^([a-z0-9_]+)\.(eq|ilike)\.(.+)$/i);
          if (!m) return false;
          const [, col, op, raw] = m;
          if (op === "eq") return String(r[col] || "") === raw;
          const needle = raw.replace(/%/g, "").toLowerCase();
          return String(r[col] || "").toLowerCase().includes(needle);
        });
        if (!anyOk) return false;
      }
      return true;
    }

    function execute() {
      const list = tables[tableName] || (tables[tableName] = []);
      const now = new Date().toISOString();

      if (state.op === "insert") {
        const inserted = state.payload.map((item) => {
          const row = {
            id: item.id || crypto.randomUUID(),
            created_at: now,
            updated_at: now,
            ...clone(item)
          };
          list.push(row);
          return hydrateRelations(tableName, row);
        });
        if (state.singleMode) return { data: inserted[0] || null, error: null };
        return { data: inserted, error: null };
      }

      if (state.op === "upsert") {
        const conflictCols = String(state.upsertConflict || "id").split(",");
        const out = [];
        for (const item of state.payload) {
          const existing = list.find((r) => conflictCols.every((c) => r[c] === item[c]));
          if (existing) {
            Object.assign(existing, clone(item), { updated_at: now });
            out.push(hydrateRelations(tableName, existing));
          } else {
            const row = {
              id: item.id || crypto.randomUUID(),
              created_at: now,
              updated_at: now,
              ...clone(item)
            };
            list.push(row);
            out.push(hydrateRelations(tableName, row));
          }
        }
        if (state.singleMode) return { data: out[0] || null, error: null };
        return { data: out, error: null };
      }

      if (state.op === "update") {
        const matched = list.filter(matchesRow);
        for (const r of matched) Object.assign(r, clone(state.payload), { updated_at: now });
        const hydrated = matched.map((r) => hydrateRelations(tableName, r));
        if (state.singleMode === "single" && !hydrated.length) {
          return { data: null, error: { message: "Row not found" } };
        }
        if (state.singleMode) return { data: hydrated[0] || null, error: null };
        return { data: hydrated, error: null };
      }

      if (state.op === "delete") {
        const remaining = [];
        const deleted = [];
        for (const r of list) {
          if (matchesRow(r)) deleted.push(r);
          else remaining.push(r);
        }
        tables[tableName] = remaining;
        return { data: deleted, error: null };
      }

      // Select
      let rows = list.filter(matchesRow).map((r) => hydrateRelations(tableName, r));
      if (state.orderBy.length) {
        rows.sort((a, b) => {
          for (const { col, asc } of state.orderBy) {
            if (a[col] === b[col]) continue;
            return (a[col] > b[col] ? 1 : -1) * (asc ? 1 : -1);
          }
          return 0;
        });
      }
      const total = rows.length;
      if (state.rangeBounds) rows = rows.slice(state.rangeBounds[0], state.rangeBounds[1] + 1);
      if (state.limitCount != null) rows = rows.slice(0, state.limitCount);

      if (state.head) return { data: null, count: total, error: null };
      if (state.singleMode === "single") {
        if (!rows.length) return { data: null, error: { message: "Not found" } };
        return { data: rows[0], error: null };
      }
      if (state.singleMode === "maybe") {
        return { data: rows[0] || null, error: null };
      }
      return { data: rows, count: state.wantCount ? total : undefined, error: null };
    }

    return builder;
  }

  const client = {
    from: queryBuilder,
    auth: {
      async signUp({ email, password, options }) {
        if (users.has(email)) return { data: { user: null, session: null }, error: { message: "User already registered" } };
        const id = crypto.randomUUID();
        const user = {
          id,
          email,
          password,
          email_confirmed_at: new Date().toISOString(),
          user_metadata: options?.data || {}
        };
        users.set(email, user);
        users.set(`token:${id}`, user);
        tables.profiles.push({
          id,
          email,
          full_name: options?.data?.full_name || "",
          phone: options?.data?.phone || "",
          city: options?.data?.city || "",
          address: options?.data?.address || "",
          role: "customer"
        });
        return {
          data: {
            user,
            session: { access_token: `tok_${id}`, refresh_token: `ref_${id}`, expires_at: 9999999999 }
          },
          error: null
        };
      },
      async signInWithPassword({ email, password }) {
        const user = users.get(email);
        if (!user || user.password !== password) {
          return { data: { user: null, session: null }, error: { message: "Invalid login credentials" } };
        }
        return {
          data: {
            user,
            session: { access_token: `tok_${user.id}`, refresh_token: `ref_${user.id}`, expires_at: 9999999999 }
          },
          error: null
        };
      },
      async getUser(token) {
        const id = String(token || "").replace(/^tok_/, "");
        const user = users.get(`token:${id}`);
        if (!user) return { data: { user: null }, error: { message: "Invalid JWT" } };
        return { data: { user }, error: null };
      },
      async refreshSession({ refresh_token }) {
        const id = String(refresh_token || "").replace(/^ref_/, "");
        const user = users.get(`token:${id}`);
        if (!user) return { data: { session: null, user: null }, error: { message: "Invalid refresh token" } };
        return {
          data: {
            user,
            session: { access_token: `tok_${user.id}`, refresh_token: `ref_${user.id}`, expires_at: 9999999999 }
          },
          error: null
        };
      },
      async resetPasswordForEmail() {
        return { data: {}, error: null };
      },
      admin: {
        async updateUserById(id, { password }) {
          const u = users.get(`token:${id}`);
          if (u) u.password = password;
          return { data: { user: u }, error: null };
        }
      }
    },
    storage: {
      from(bucket) {
        return {
          async upload(pathKey, buf, opts) {
            uploads.push({ bucket, path: pathKey, size: buf.length, contentType: opts?.contentType });
            return { data: { path: pathKey }, error: null };
          },
          getPublicUrl(pathKey) {
            return { data: { publicUrl: `https://mock.supabase.co/storage/v1/object/public/${bucket}/${pathKey}` } };
          }
        };
      }
    }
  };

  function seedUser({ email, password, role = "customer", fullName = "Test User" }) {
    const id = crypto.randomUUID();
    const user = { id, email, password, email_confirmed_at: new Date().toISOString(), user_metadata: { full_name: fullName } };
    users.set(email, user);
    users.set(`token:${id}`, user);
    tables.profiles.push({ id, email, full_name: fullName, phone: "03001234567", city: "Lahore", address: "Gulberg III Lahore", role });
    return { user, token: `tok_${id}` };
  }

  return { tables, uploads, client, seedUser };
}

export function installTestEnv(mockDb, mockStripe = null) {
  process.env.SUPABASE_URL = "https://mock.supabase.co";
  process.env.SUPABASE_ANON_KEY = "mock-anon-key";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role-key";
  process.env.STRIPE_SECRET_KEY = "sk_test_mock_secret";
  process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_mock_pub";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_mock_secret";

  setSupabaseClientsForTest({
    public: mockDb.client,
    admin: mockDb.client,
    user: () => mockDb.client
  });
  setStripeForTest(mockStripe);
}

export function clearTestEnv() {
  setSupabaseClientsForTest(null);
  setStripeForTest(null);
}

/**
 * Invokes any Vercel-style `(req, res)` handler with a real mock request/response pair.
 */
export async function invokeHandler(handler, { method = "GET", url = "/", headers = {}, body = undefined, rawBody = undefined } = {}) {
  const req = new EventEmitter();
  req.method = method;
  req.url = url;
  req.headers = { host: "localhost:3000", ...headers };
  req.socket = { remoteAddress: "127.0.0.1" };
  if (rawBody !== undefined) req.rawBody = rawBody;
  if (body !== undefined) req.body = body;

  let statusCode = 200;
  let responseHeaders = {};
  let rawOut = "";

  const res = {
    writableEnded: false,
    writeHead(code, hdrs = {}) {
      statusCode = code;
      responseHeaders = { ...responseHeaders, ...hdrs };
    },
    end(chunk = "") {
      rawOut += chunk;
      res.writableEnded = true;
    }
  };

  await handler(req, res);
  let json = null;
  try {
    json = JSON.parse(rawOut);
  } catch {}
  return { status: statusCode, headers: responseHeaders, text: rawOut, json };
}
