(function () {
  "use strict";

  const SESSION_KEY = "pg_auth_session_v1";
  const CART_STORAGE_KEY = "pg_cart_v1";

  const state = {
    health: {
      checked: false,
      apiAvailable: false,
      supabaseConfigured: false,
      databaseConnected: false,
      stripeConfigured: false,
      stripePublishableKey: null
    },
    session: loadStoredSession(),
    user: null,
    adminTab: "overview",
    adminData: {
      reports: null,
      products: [],
      categories: [],
      orders: [],
      loadedFor: null,
      editingProduct: null,
      editingCategory: null
    },
    liveCatalog: {
      products: [],
      total: 0,
      loaded: false,
      loading: false
    },
    orders: [],
    ordersLoaded: false
  };

  function loadStoredSession() {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function saveSession(next) {
    state.session = next;
    try {
      if (next && next.accessToken) localStorage.setItem(SESSION_KEY, JSON.stringify(next));
      else localStorage.removeItem(SESSION_KEY);
    } catch {}
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    }[c]));
  }

  function fmtRs(n) {
    return "Rs " + Number(n || 0).toLocaleString("en-PK");
  }

  async function apiFetch(url, options = {}) {
    const headers = new Headers(options.headers || {});
    if (options.body && !(options.body instanceof FormData) && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    if (state.session?.accessToken && !headers.has("Authorization")) {
      headers.set("Authorization", "Bearer " + state.session.accessToken);
    }

    let res = await fetch(url, { ...options, headers });
    if (res.status === 401 && state.session?.refreshToken && !options._retried) {
      const refreshed = await refreshAuthSession();
      if (refreshed) {
        headers.set("Authorization", "Bearer " + state.session.accessToken);
        res = await fetch(url, { ...options, headers, _retried: true });
      }
    }

    let data = {};
    try {
      data = await res.json();
    } catch {}
    if (!res.ok || data.ok === false) {
      const err = new Error(data.error || "Request failed (" + res.status + ")");
      err.status = res.status;
      err.details = data.details;
      throw err;
    }
    return data;
  }

  async function refreshAuthSession() {
    if (!state.session?.refreshToken) return false;
    try {
      const res = await fetch("/api/auth?action=refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: state.session.refreshToken })
      });
      const data = await res.json();
      if (!res.ok || !data.accessToken) {
        saveSession(null);
        state.user = null;
        updateHeaderAuthUI();
        return false;
      }
      saveSession({
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
        expiresAt: data.expiresAt
      });
      state.user = data.user;
      updateHeaderAuthUI();
      return true;
    } catch {
      return false;
    }
  }

  function updateHeaderAuthUI() {
    const btn = document.getElementById("header-auth-btn");
    const lbl = document.getElementById("header-auth-label");
    if (!btn || !lbl) return;
    if (state.user) {
      const first = (state.user.fullName || state.user.email || "Account").split(/\s+/)[0].slice(0, 14);
      lbl.textContent = state.user.isAdmin ? first + " (Admin)" : first;
      btn.setAttribute("href", "#/account");
    } else {
      lbl.textContent = "Login";
      btn.setAttribute("href", "#/login");
    }
  }

  function readGuestCartFromStorage() {
    try {
      const raw = localStorage.getItem(CART_STORAGE_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }

  function writeGuestCartToStorage(cartMap) {
    try {
      const items = [];
      cartMap.forEach((it, key) => items.push({ key, ...it }));
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(items));
    } catch {}
  }

  function hydrateLocalCart(cartMap, syncFn) {
    const stored = readGuestCartFromStorage();
    if (!stored.length) return;
    for (const it of stored) {
      if (!it.key) continue;
      cartMap.set(it.key, {
        productId: it.productId || null,
        variantId: it.variantId || null,
        name: it.name,
        variantName: it.variantName || "",
        dept: it.dept || "D02",
        sub: it.sub || "",
        detail: it.detail || "",
        photo: it.photo || "",
        example: it.example || null,
        price: Number(it.price || 0),
        qty: Math.max(1, parseInt(it.qty, 10) || 1)
      });
    }
    if (typeof syncFn === "function") syncFn();
  }

  function replaceCartMap(cartMap, serverItems, syncFn) {
    cartMap.clear();
    for (const it of serverItems || []) {
      cartMap.set(it.key, {
        productId: it.productId || null,
        variantId: it.variantId || null,
        name: it.name,
        variantName: it.variantName || "",
        dept: it.dept || "D02",
        sub: it.sub || "",
        detail: it.detail || "",
        photo: it.photo || "",
        price: Number(it.price || 0),
        qty: Math.max(1, parseInt(it.qty, 10) || 1)
      });
    }
    writeGuestCartToStorage(cartMap);
    if (typeof syncFn === "function") syncFn();
  }

  async function syncCartWithServerOnLogin(cartMap, syncFn) {
    if (!state.user || !state.health.supabaseConfigured) return;
    try {
      const localItems = [];
      cartMap.forEach((it, key) => {
        localItems.push({
          itemKey: key,
          productId: it.productId || undefined,
          variantId: it.variantId || undefined,
          variantName: it.variantName || "",
          name: it.name,
          dept: it.dept || "D02",
          sub: it.sub || "",
          detail: it.detail || "",
          photo: it.photo || "",
          unitPricePkr: Number(it.price || 0),
          quantity: Math.max(1, parseInt(it.qty, 10) || 1)
        });
      });
      const res = localItems.length
        ? await apiFetch("/api/cart", { method: "POST", body: JSON.stringify({ items: localItems }) })
        : await apiFetch("/api/cart");
      replaceCartMap(cartMap, res.items, syncFn);
    } catch {}
  }

  async function onCartMutated(action, payload, cartMap) {
    writeGuestCartToStorage(cartMap);
    if (!state.user || !state.health.supabaseConfigured) return;
    try {
      if (action === "add") {
        await apiFetch("/api/cart", {
          method: "POST",
          body: JSON.stringify({
            itemKey: payload.key,
            productId: payload.item.productId || undefined,
            variantId: payload.item.variantId || undefined,
            variantName: payload.item.variantName || "",
            name: payload.item.name,
            dept: payload.item.dept || "D02",
            sub: payload.item.sub || "",
            detail: payload.item.detail || "",
            photo: payload.item.photo || "",
            unitPricePkr: Number(payload.item.price || 0),
            quantity: Math.max(1, parseInt(payload.item.qty, 10) || 1)
          })
        });
      } else if (action === "qty") {
        await apiFetch("/api/cart", {
          method: "PATCH",
          body: JSON.stringify({ itemKey: payload.key, quantity: payload.qty })
        });
      } else if (action === "remove") {
        await apiFetch("/api/cart?itemKey=" + encodeURIComponent(payload.key), { method: "DELETE" });
      } else if (action === "clear") {
        await apiFetch("/api/cart?clear=1", { method: "DELETE" });
      }
    } catch {}
  }

  async function bootstrap(cartMap, syncFn, onReady) {
    hydrateLocalCart(cartMap, syncFn);

    // Handle Supabase recovery tokens if user clicked email recovery link (#/reset-password#access_token=...)
    if (location.hash.includes("access_token=")) {
      const fragment = location.hash.split("access_token=")[1];
      const hp = new URLSearchParams("access_token=" + fragment);
      const accessToken = hp.get("access_token");
      const refreshToken = hp.get("refresh_token");
      if (accessToken) {
        saveSession({ accessToken, refreshToken: refreshToken || "", expiresAt: null });
        if (hp.get("type") === "recovery") {
          location.hash = "#/reset-password";
        } else {
          location.hash = "#/account?verified=1";
        }
      }
    }

    try {
      const res = await fetch("/api/health");
      if (res.ok) {
        const h = await res.json();
        state.health = {
          checked: true,
          apiAvailable: true,
          supabaseConfigured: Boolean(h.features?.supabaseConfigured),
          databaseConnected: Boolean(h.features?.databaseConnected),
          stripeConfigured: Boolean(h.features?.stripeConfigured),
          stripePublishableKey: h.features?.stripePublishableKey || null
        };
      }
    } catch {
      state.health.checked = true;
    }

    if (state.health.supabaseConfigured && state.session?.accessToken) {
      try {
        const me = await apiFetch("/api/auth");
        if (me.authenticated && me.user) {
          state.user = me.user;
          await syncCartWithServerOnLogin(cartMap, syncFn);
        } else {
          saveSession(null);
          state.user = null;
        }
      } catch {
        saveSession(null);
        state.user = null;
      }
    }
    updateHeaderAuthUI();
    if (typeof onReady === "function") onReady();
  }

  function viewAuthPage(params, headFn) {
    if (state.user) return viewAccountPage(params, headFn);
    const tab = params.get("tab") || "login";
    const notice = !state.health.supabaseConfigured
      ? '<div class="method-panel"><h3>Backend Setup Pending</h3><p>Supabase environment variables are not configured yet on this deployment. Customer accounts and live database sync become active as soon as <code>SUPABASE_URL</code> and <code>SUPABASE_ANON_KEY</code> are set. See <code>DEPLOYMENT.md</code>.</p></div>'
      : "";

    return headFn("#/", "Back to Home", '<a href="#/">Home</a> / Account', "Customer Account",
      "Sign in to save your cart across devices, track orders, and check out faster.")
      + '<div class="wrap" style="max-width:560px">'
      + notice
      + '<div class="chips" role="tablist">'
      + '<button type="button" class="chip' + (tab === "login" ? " on" : "") + '" data-auth-tab="login">Sign In</button>'
      + '<button type="button" class="chip' + (tab === "signup" ? " on" : "") + '" data-auth-tab="signup">Create Account</button>'
      + '<button type="button" class="chip' + (tab === "recover" ? " on" : "") + '" data-auth-tab="recover">Forgot Password</button>'
      + '</div>'
      + (tab === "login"
        ? '<form class="simple panel" id="auth-login-form">'
          + '<h2 style="margin:0">Sign In</h2>'
          + '<label>Email<input id="login-email" type="email" autocomplete="email" required placeholder="you@example.com"></label>'
          + '<label>Password<input id="login-pass" type="password" autocomplete="current-password" required placeholder="Your password"></label>'
          + '<button type="submit" class="btn btn-blue btn-big" id="login-submit">Sign In</button>'
          + '<p id="auth-msg" class="sel-note" aria-live="polite"></p></form>'
        : tab === "signup"
        ? '<form class="simple panel" id="auth-signup-form">'
          + '<h2 style="margin:0">Create Customer Account</h2>'
          + '<label>Full name<input id="reg-name" required placeholder="Your full name"></label>'
          + '<label>Email<input id="reg-email" type="email" required placeholder="you@example.com"></label>'
          + '<label>Password (min 8 chars)<input id="reg-pass" type="password" minlength="8" required placeholder="At least 8 characters"></label>'
          + '<label>Pakistani mobile (optional)<input id="reg-phone" type="tel" placeholder="03XX-XXXXXXX"></label>'
          + '<label>City (optional)<input id="reg-city" placeholder="e.g. Lahore"></label>'
          + '<label>Delivery address (optional)<input id="reg-address" placeholder="House / street / area"></label>'
          + '<button type="submit" class="btn btn-blue btn-big" id="signup-submit">Create Account</button>'
          + '<p id="auth-msg" class="sel-note" aria-live="polite"></p></form>'
        : '<form class="simple panel" id="auth-recover-form">'
          + '<h2 style="margin:0">Password Recovery</h2>'
          + '<p class="sel-note">Enter your account email and we will send a password reset link.</p>'
          + '<label>Email<input id="rec-email" type="email" required placeholder="you@example.com"></label>'
          + '<button type="submit" class="btn btn-blue btn-big" id="recover-submit">Send Reset Link</button>'
          + '<p id="auth-msg" class="sel-note" aria-live="polite"></p></form>')
      + '</div>';
  }

  function viewResetPasswordPage(headFn) {
    return headFn("#/login", "Back to Sign In", '<a href="#/">Home</a> / Reset Password', "Set New Password",
      "Enter a new password for your ProjectGenesis account.")
      + '<div class="wrap" style="max-width:520px">'
      + '<form class="simple panel" id="auth-reset-form">'
      + '<label>New password (min 8 chars)<input id="reset-pass" type="password" minlength="8" required></label>'
      + '<button type="submit" class="btn btn-blue btn-big">Update Password</button>'
      + '<p id="auth-msg" class="sel-note" aria-live="polite"></p></form></div>';
  }

  function viewAccountPage(params, headFn) {
    if (!state.user) return viewAuthPage(params, headFn);
    const u = state.user;
    const verifiedBanner = params.get("verified") === "1"
      ? '<div class="success" style="margin-bottom:14px"><b>Email verified!</b> Your account is active.</div>'
      : "";

    const ordersHtml = !state.ordersLoaded
      ? '<p class="sel-note">Loading your orders…</p>'
      : !state.orders.length
      ? '<p class="sel-note">You have not placed any saved orders yet. <a href="#/shop">Start shopping →</a></p>'
      : state.orders.map((o) => {
          const itemsList = (o.order_items || [])
            .map((it) => "<li>" + esc(it.product_name) + (it.variant_name ? " (" + esc(it.variant_name) + ")" : "") + " × " + it.quantity + " — " + fmtRs(it.line_total_pkr) + "</li>")
            .join("");
          return '<div class="panel" style="margin:10px 0">'
            + '<div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px">'
            + '<b>Order ' + esc(o.order_number) + '</b>'
            + '<span class="card-cat">' + esc(new Date(o.created_at).toLocaleString()) + '</span></div>'
            + '<p style="margin:6px 0"><b>Total:</b> ' + fmtRs(o.total_pkr)
            + ' · <b>Payment:</b> ' + esc(String(o.payment_method || "").toUpperCase()) + ' (' + esc(o.payment_status) + ')'
            + ' · <b>Status:</b> ' + esc(o.order_status) + '</p>'
            + '<ul style="margin:6px 0;padding-left:18px">' + itemsList + '</ul></div>';
        }).join("");

    return headFn("#/", "Back to Home", '<a href="#/">Home</a> / My Account', "My Account", esc(u.email))
      + '<div class="wrap" style="max-width:860px">'
      + verifiedBanner
      + '<div style="display:flex;flex-wrap:wrap;gap:10px;margin-bottom:14px">'
      + (u.isAdmin ? '<a class="btn btn-blue" href="#/admin">Open Admin Dashboard →</a>' : "")
      + '<a class="btn btn-ghost" href="#/shop">Shop Accessories</a>'
      + '<button type="button" class="btn btn-ghost" id="account-logout">Sign Out</button></div>'
      + '<form class="simple panel" id="profile-form"><h2 style="margin:0">Profile &amp; Default Delivery Address</h2>'
      + '<label>Full name<input id="prof-name" required value="' + esc(u.fullName) + '"></label>'
      + '<label>Pakistani mobile<input id="prof-phone" type="tel" value="' + esc(u.phone) + '" placeholder="03XX-XXXXXXX"></label>'
      + '<label>City<input id="prof-city" value="' + esc(u.city) + '"></label>'
      + '<label>Delivery address<input id="prof-address" value="' + esc(u.address) + '"></label>'
      + '<button type="submit" class="btn btn-blue">Save Profile</button>'
      + '<p id="profile-msg" class="sel-note" aria-live="polite"></p></form>'
      + '<div class="panel"><h2>Order History</h2><div id="account-orders">' + ordersHtml + '</div></div>'
      + '</div>';
  }

  function viewCheckoutSuccessPage(params, headFn) {
    const sessionId = params.get("session_id") || "";
    return headFn("#/shop", "Continue Shopping", '<a href="#/">Home</a> / Checkout / Payment Status',
      "Verifying Payment", "Confirming your Stripe test payment securely on the server…")
      + '<div class="wrap" style="max-width:720px"><div class="panel" id="stripe-verify-box" data-session-id="' + esc(sessionId) + '">'
      + '<p>Checking payment confirmation with Stripe…</p></div></div>';
  }

  function viewCheckoutCancelPage(params, headFn) {
    const ord = params.get("order") || "";
    return headFn("#/checkout", "Back to Checkout", '<a href="#/">Home</a> / Checkout / Cancelled',
      "Payment Cancelled", "No charge was made to your card.")
      + '<div class="wrap" style="max-width:720px"><div class="panel">'
      + '<h2>Card payment was cancelled</h2>'
      + (ord ? '<p>Order reference <b>' + esc(ord) + '</b> is waiting as unpaid.</p>' : "")
      + '<p>Your cart items are still saved. You can retry Stripe card payment, switch to Cash on Delivery / JazzCash / Easypaisa / Raast, or confirm on WhatsApp.</p>'
      + '<div style="display:grid;gap:10px;margin-top:14px">'
      + '<a class="btn btn-blue btn-big" href="#/checkout">Return to Checkout</a>'
      + '<a class="btn btn-ghost" href="#/cart">Review Cart</a></div></div></div>';
  }

  function viewAdminDashboard(headFn) {
    if (!state.user || !state.user.isAdmin) {
      return headFn("#/", "Back to Home", '<a href="#/">Home</a> / Admin', "Admin Dashboard",
        "Protected administrator area. Sign in with an admin account to manage products, categories, inventory, orders, and reports.")
        + '<div class="wrap" style="max-width:520px">'
        + (state.user
          ? '<div class="panel"><h2>Access Denied</h2><p>Signed in as <b>' + esc(state.user.email) + '</b> (role: <code>' + esc(state.user.role) + '</code>). Administrator permissions are required.</p><a class="btn btn-ghost" href="#/account">Back to Account</a></div>'
          : '<form class="simple panel" id="admin-login-form"><h2 style="margin:0">Administrator Sign In</h2>'
            + '<label>Admin Email<input id="admin-email" type="email" required placeholder="admin@example.com"></label>'
            + '<label>Password<input id="admin-pass" type="password" required></label>'
            + '<button type="submit" class="btn btn-blue btn-big">Sign In as Admin</button>'
            + '<p id="admin-login-msg" class="sel-note" aria-live="polite"></p></form>')
        + '</div>';
    }

    const tab = state.adminTab;
    const d = state.adminData;
    const tabBtn = (id, label) => '<button type="button" class="chip' + (tab === id ? " on" : "") + '" data-admin-tab="' + id + '">' + label + '</button>';

    let body = "";
    if (!d.loadedFor) {
      body = '<div class="panel"><p>Loading live dashboard data from Supabase…</p></div>';
    } else if (tab === "overview") {
      const s = d.reports?.summary || { totalProducts: 0, totalOrders: 0, grossRevenuePkr: 0, paidRevenuePkr: 0, refundedPkr: 0, netRevenuePkr: 0 };
      const low = d.reports?.lowStock || [];
      const top = d.reports?.topProducts || [];
      const statusRows = Object.entries(d.reports?.byStatus || {}).map(([k, v]) => "<li><b>" + esc(k) + ":</b> " + v + "</li>").join("") || "<li>No orders yet</li>";
      const payRows = Object.entries(d.reports?.byPaymentMethod || {}).map(([k, v]) => "<li><b>" + esc(k.toUpperCase()) + ":</b> " + fmtRs(v) + "</li>").join("") || "<li>No revenue yet</li>";

      body = '<div class="kpi-grid">'
        + '<div class="kpi"><b>' + s.totalProducts + '</b>Catalog Products</div>'
        + '<div class="kpi"><b>' + s.totalOrders + '</b>Total Orders</div>'
        + '<div class="kpi"><b>' + fmtRs(s.paidRevenuePkr) + '</b>Paid Revenue</div>'
        + '<div class="kpi"><b>' + fmtRs(s.netRevenuePkr) + '</b>Net Revenue</div></div>'
        + '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px;margin-top:14px">'
        + '<div class="panel"><h3>Orders by Status</h3><ul>' + statusRows + '</ul></div>'
        + '<div class="panel"><h3>Revenue by Payment Method</h3><ul>' + payRows + '</ul><p class="sel-note">Refunded total: ' + fmtRs(s.refundedPkr) + '</p></div></div>'
        + '<div class="panel"><h3>Low Stock Alerts</h3>'
        + (low.length
          ? '<ul>' + low.map((x) => "<li><b>" + esc(x.name) + "</b> (" + esc(x.sku) + ") — Stock: <b>" + x.stockQty + "</b> (threshold " + x.threshold + ")</li>").join("") + '</ul>'
          : '<p class="sel-note">All tracked items are above low-stock thresholds.</p>')
        + '</div>'
        + '<div class="panel"><h3>Top Selling Products</h3>'
        + (top.length
          ? '<ul>' + top.map((x) => "<li><b>" + esc(x.name) + "</b> — " + x.qty + " sold · " + fmtRs(x.revenuePkr) + "</li>").join("") + '</ul>'
          : '<p class="sel-note">Sales data will populate once orders are placed.</p>')
        + '</div>';
    } else if (tab === "products") {
      const catOpts = (d.categories || []).map((c) => '<option value="' + esc(c.id) + '">' + esc(c.name) + '</option>').join("");
      const ep = d.editingProduct;
      body = '<form class="simple panel" id="admin-prod-form">'
        + '<h2 style="margin:0">' + (ep ? "Edit Product: " + esc(ep.name) : "Add New Product") + '</h2>'
        + '<input type="hidden" id="ap-id" value="' + esc(ep?.id || "") + '">'
        + '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px">'
        + '<label>Category<select id="ap-cat" required>' + catOpts + '</select></label>'
        + '<label>SKU<input id="ap-sku" required value="' + esc(ep?.sku || "") + '" placeholder="PG-MIC-001"></label>'
        + '<label>Slug<input id="ap-slug" required value="' + esc(ep?.slug || "") + '" placeholder="boya-by-m1-mic"></label>'
        + '<label>Brand<input id="ap-brand" required value="' + esc(ep?.brand || "") + '" placeholder="Boya"></label>'
        + '<label>Model<input id="ap-model" required value="' + esc(ep?.model || "") + '" placeholder="BY-M1"></label>'
        + '<label>Product Name<input id="ap-name" required value="' + esc(ep?.name || "") + '" placeholder="Boya BY-M1 Lavalier Mic"></label>'
        + '<label>Price (PKR)<input id="ap-price" type="number" min="0" required value="' + esc(ep?.pricePkr ?? 1850) + '"></label>'
        + '<label>Compare-At (PKR)<input id="ap-compare" type="number" min="0" value="' + esc(ep?.compareAtPricePkr ?? "") + '"></label>'
        + '<label>Stock Qty<input id="ap-stock" type="number" min="0" required value="' + esc(ep?.stockQty ?? 20) + '"></label>'
        + '<label>Image URL<input id="ap-img" value="' + esc(ep?.imageUrl || "") + '" placeholder="https://... or upload below"></label></div>'
        + '<label>Upload Product Image (Supabase Storage)<input id="ap-file" type="file" accept="image/jpeg,image/png,image/webp"></label>'
        + '<label>Description<textarea id="ap-desc" rows="2">' + esc(ep?.description || "") + '</textarea></label>'
        + '<div style="display:flex;flex-wrap:wrap;gap:14px">'
        + '<label style="display:flex;align-items:center;gap:8px"><input style="width:auto" type="checkbox" id="ap-featured"' + (ep?.isFeatured ? " checked" : "") + '> Featured</label>'
        + '<label style="display:flex;align-items:center;gap:8px"><input style="width:auto" type="checkbox" id="ap-active"' + (ep ? (ep.isActive ? " checked" : "") : " checked") + '> Active</label></div>'
        + '<div style="display:flex;gap:10px;flex-wrap:wrap">'
        + '<button type="submit" class="btn btn-blue">' + (ep ? "Save Changes" : "Create Product") + '</button>'
        + (ep ? '<button type="button" class="btn btn-ghost" id="ap-cancel-edit">Cancel Edit</button>' : "") + '</div></form>'
        + '<div class="panel"><h3>Catalog Products (' + d.products.length + ')</h3>'
        + '<div style="display:grid;gap:10px">'
        + d.products.map((p) => '<div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;border:1px solid var(--line);border-radius:12px;padding:10px">'
          + '<div style="min-width:200px"><b>' + esc(p.name) + '</b> <span class="card-cat">(' + esc(p.sku) + ')</span><br>'
          + '<span class="card-cat">' + fmtRs(p.pricePkr) + ' · Stock: ' + p.stockQty + ' · ' + (p.isActive ? "Active" : "Hidden") + '</span></div>'
          + '<div style="display:flex;gap:8px">'
          + '<button type="button" class="btn btn-ghost" data-ap-edit="' + esc(p.id) + '">Edit</button>'
          + '<button type="button" class="remove-btn" data-ap-del="' + esc(p.id) + '">Delete</button></div></div>').join("")
        + '</div></div>';
    } else if (tab === "categories") {
      const ec = d.editingCategory;
      body = '<form class="simple panel" id="admin-cat-form">'
        + '<h2 style="margin:0">' + (ec ? "Edit Category" : "Add Category") + '</h2>'
        + '<input type="hidden" id="ac-id" value="' + esc(ec?.id || "") + '">'
        + '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px">'
        + '<label>Name<input id="ac-name" required value="' + esc(ec?.name || "") + '" placeholder="Microphones"></label>'
        + '<label>Slug<input id="ac-slug" required value="' + esc(ec?.slug || "") + '" placeholder="microphones"></label>'
        + '<label>Dept Code<input id="ac-dept" value="' + esc(ec?.department_code || "D09") + '"></label>'
        + '<label>Sort Order<input id="ac-sort" type="number" min="0" value="' + esc(ec?.sort_order ?? 10) + '"></label></div>'
        + '<label>Description<input id="ac-desc" value="' + esc(ec?.description || "") + '"></label>'
        + '<div style="display:flex;gap:10px"><button type="submit" class="btn btn-blue">' + (ec ? "Update Category" : "Create Category") + '</button>'
        + (ec ? '<button type="button" class="btn btn-ghost" id="ac-cancel">Cancel</button>' : "") + '</div></form>'
        + '<div class="panel"><h3>Categories (' + d.categories.length + ')</h3><div style="display:grid;gap:8px">'
        + d.categories.map((c) => '<div style="display:flex;justify-content:space-between;align-items:center;border:1px solid var(--line);border-radius:12px;padding:10px">'
          + '<div><b>' + esc(c.name) + '</b> <span class="card-cat">/' + esc(c.slug) + ' · ' + esc(c.department_code) + '</span></div>'
          + '<div style="display:flex;gap:8px"><button type="button" class="btn btn-ghost" data-ac-edit="' + esc(c.id) + '">Edit</button>'
          + '<button type="button" class="remove-btn" data-ac-del="' + esc(c.id) + '">Delete</button></div></div>').join("")
        + '</div></div>';
    } else if (tab === "orders") {
      body = '<div class="panel"><h3>Customer Orders (' + d.orders.length + ')</h3>'
        + (!d.orders.length ? '<p class="sel-note">No orders yet.</p>' : d.orders.map((o) => {
          const pay = (o.payments || [])[0];
          const canRefund = pay && pay.provider === "stripe" && (pay.status === "paid" || pay.status === "partially_refunded");
          const statuses = ["pending", "confirmed", "processing", "shipped", "delivered", "cancelled", "refunded"];
          return '<div style="border:1px solid var(--line);border-radius:14px;padding:12px;margin:10px 0">'
            + '<div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px">'
            + '<b>' + esc(o.order_number) + ' — ' + esc(o.customer_name) + ' (' + esc(o.customer_phone) + ')</b>'
            + '<b>' + fmtRs(o.total_pkr) + '</b></div>'
            + '<p class="card-cat" style="margin:4px 0">' + esc(o.city) + ' · ' + esc(o.address) + ' · ' + esc(String(o.payment_method).toUpperCase()) + ' (' + esc(o.payment_status) + ')</p>'
            + '<ul style="margin:4px 0 8px;padding-left:18px">' + (o.order_items || []).map((it) => '<li>' + esc(it.product_name) + ' × ' + it.quantity + '</li>').join("") + '</ul>'
            + '<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center">'
            + '<select data-ord-status="' + esc(o.id) + '" style="padding:8px;border-radius:10px;border:1.5px solid var(--line)">'
            + statuses.map((st) => '<option value="' + st + '"' + (o.order_status === st ? " selected" : "") + '>' + st + '</option>').join("")
            + '</select>'
            + (canRefund ? '<button type="button" class="remove-btn" data-ord-refund="' + esc(o.id) + '">Issue Stripe Refund</button>' : "")
            + '</div></div>';
        }).join(""))
        + '</div>';
    }

    return headFn("#/", "Back to Store", '<a href="#/">Home</a> / Admin', "Admin Dashboard",
      "Signed in as " + esc(state.user.email) + " (Admin)")
      + '<div class="wrap">'
      + '<div class="chips" style="margin-bottom:14px">'
      + tabBtn("overview", "Overview & Reports")
      + tabBtn("products", "Products & Stock")
      + tabBtn("categories", "Categories")
      + tabBtn("orders", "Orders & Refunds")
      + '<button type="button" class="chip" id="admin-refresh">↻ Refresh</button></div>'
      + body + '</div>';
  }

  async function loadAdminData(force = false) {
    if (!state.user?.isAdmin) return;
    if (state.adminData.loadedFor === state.user.id && !force) return;
    try {
      const [rep, prods, cats, ords] = await Promise.all([
        apiFetch("/api/admin/reports"),
        apiFetch("/api/products?all=1&limit=100"),
        apiFetch("/api/categories?all=1"),
        apiFetch("/api/admin/orders")
      ]);
      state.adminData.reports = rep;
      state.adminData.products = prods.products || [];
      state.adminData.categories = cats.categories || [];
      state.adminData.orders = ords.orders || [];
      state.adminData.loadedFor = state.user.id;
    } catch (err) {
      if (window.toast) window.toast(err.message);
    }
  }

  async function loadAccountOrders(force = false) {
    if (!state.user || !state.health.supabaseConfigured) return;
    if (state.ordersLoaded && !force) return;
    try {
      const res = await apiFetch("/api/orders");
      state.orders = res.orders || [];
      state.ordersLoaded = true;
    } catch {
      state.orders = [];
      state.ordersLoaded = true;
    }
  }

  async function verifyStripeSessionOnView(cartMap, syncFn) {
    const box = document.getElementById("stripe-verify-box");
    if (!box) return;
    const sessionId = box.dataset.sessionId;
    if (!sessionId) {
      box.innerHTML = '<h2>Missing Session ID</h2><p>Unable to verify Stripe payment without a session ID.</p><a class="btn btn-blue" href="#/shop">Continue Shopping</a>';
      return;
    }
    try {
      const data = await apiFetch("/api/checkout-stripe?session_id=" + encodeURIComponent(sessionId));
      if (data.verified && data.order) {
        cartMap.clear();
        writeGuestCartToStorage(cartMap);
        if (typeof syncFn === "function") syncFn();
        const o = data.order;
        const lines = (o.order_items || []).map((it) => "- " + it.product_name + " x" + it.quantity + " (" + fmtRs(it.line_total_pkr) + ")");
        const waMsg = "Hello! I paid online via Stripe for order " + o.order_number + ".\nName: " + o.customer_name + "\nPhone: " + o.customer_phone + "\nItems:\n" + lines.join("\n") + "\nTotal Paid: " + fmtRs(o.total_pkr);
        box.innerHTML = '<div class="success"><h2 style="margin:0 0 6px">Payment Confirmed ✓</h2>'
          + '<p style="margin:0"><b>Order: ' + esc(o.order_number) + '</b> · Total Paid: <b>' + fmtRs(o.total_pkr) + '</b><br>'
          + 'Status: ' + esc(o.order_status) + ' (' + esc(o.payment_status) + ')</p></div>'
          + '<h3 style="margin-top:14px">Order Summary</h3><ul>' + (o.order_items || []).map((it) => '<li>' + esc(it.product_name) + ' × ' + it.quantity + ' — ' + fmtRs(it.line_total_pkr) + '</li>').join("") + '</ul>'
          + '<div style="display:grid;gap:10px;margin-top:14px">'
          + '<button type="button" class="btn btn-wa btn-big" id="stripe-wa-confirm">Message Us on WhatsApp</button>'
          + '<a class="btn btn-blue btn-big" href="#/account">View Order History</a></div>';
        document.getElementById("stripe-wa-confirm")?.addEventListener("click", () => window.openWhatsApp?.(waMsg));
      } else {
        box.innerHTML = '<h2>Payment Pending</h2><p>Stripe status: <b>' + esc(data.paymentStatus) + '</b>. Please check back in a moment or message us on WhatsApp.</p><a class="btn btn-blue" href="#/checkout">Back to Checkout</a>';
      }
    } catch (err) {
      box.innerHTML = '<h2>Verification Error</h2><p>' + esc(err.message) + '</p><a class="btn btn-blue" href="#/checkout">Return to Checkout</a>';
    }
  }

  function bindDynamicView({ cartMap, syncFn, renderFn, toastFn, openWaFn }) {
    // Account / Auth forms
    document.querySelectorAll("[data-auth-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        location.hash = "#/login?tab=" + btn.dataset.authTab;
      });
    });

    document.getElementById("auth-login-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = document.getElementById("auth-msg");
      const btn = document.getElementById("login-submit");
      try {
        btn.disabled = true;
        const data = await apiFetch("/api/auth?action=login", {
          method: "POST",
          body: JSON.stringify({
            email: document.getElementById("login-email").value.trim(),
            password: document.getElementById("login-pass").value
          })
        });
        saveSession({ accessToken: data.accessToken, refreshToken: data.refreshToken, expiresAt: data.expiresAt });
        state.user = data.user;
        state.ordersLoaded = false;
        updateHeaderAuthUI();
        await syncCartWithServerOnLogin(cartMap, syncFn);
        toastFn("Welcome back, " + (data.user.fullName || data.user.email));
        location.hash = data.user.isAdmin ? "#/admin" : "#/account";
      } catch (err) {
        if (msg) msg.textContent = err.message;
        btn.disabled = false;
      }
    });

    document.getElementById("auth-signup-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = document.getElementById("auth-msg");
      const btn = document.getElementById("signup-submit");
      try {
        btn.disabled = true;
        const data = await apiFetch("/api/auth?action=signup", {
          method: "POST",
          body: JSON.stringify({
            fullName: document.getElementById("reg-name").value.trim(),
            email: document.getElementById("reg-email").value.trim(),
            password: document.getElementById("reg-pass").value,
            phone: document.getElementById("reg-phone").value.trim(),
            city: document.getElementById("reg-city").value.trim(),
            address: document.getElementById("reg-address").value.trim()
          })
        });
        if (data.accessToken) {
          saveSession({ accessToken: data.accessToken, refreshToken: data.refreshToken, expiresAt: data.expiresAt });
          state.user = data.user;
          updateHeaderAuthUI();
          await syncCartWithServerOnLogin(cartMap, syncFn);
          toastFn("Account created!");
          location.hash = "#/account";
        } else {
          if (msg) msg.textContent = data.message || "Check your email to verify your account.";
          btn.disabled = false;
        }
      } catch (err) {
        if (msg) msg.textContent = err.message;
        btn.disabled = false;
      }
    });

    document.getElementById("auth-recover-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = document.getElementById("auth-msg");
      try {
        const data = await apiFetch("/api/auth?action=recover", {
          method: "POST",
          body: JSON.stringify({ email: document.getElementById("rec-email").value.trim() })
        });
        if (msg) msg.textContent = data.message;
      } catch (err) {
        if (msg) msg.textContent = err.message;
      }
    });

    document.getElementById("auth-reset-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = document.getElementById("auth-msg");
      try {
        const data = await apiFetch("/api/auth?action=update-password", {
          method: "POST",
          body: JSON.stringify({ password: document.getElementById("reset-pass").value })
        });
        if (msg) msg.textContent = data.message;
        toastFn("Password updated!");
        setTimeout(() => { location.hash = "#/account"; }, 800);
      } catch (err) {
        if (msg) msg.textContent = err.message;
      }
    });

    document.getElementById("account-logout")?.addEventListener("click", async () => {
      try { await apiFetch("/api/auth?action=logout", { method: "POST" }); } catch {}
      saveSession(null);
      state.user = null;
      state.orders = [];
      state.ordersLoaded = false;
      state.adminData.loadedFor = null;
      updateHeaderAuthUI();
      toastFn("Signed out");
      location.hash = "#/";
    });

    document.getElementById("profile-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = document.getElementById("profile-msg");
      try {
        const data = await apiFetch("/api/auth", {
          method: "PATCH",
          body: JSON.stringify({
            fullName: document.getElementById("prof-name").value.trim(),
            phone: document.getElementById("prof-phone").value.trim(),
            city: document.getElementById("prof-city").value.trim(),
            address: document.getElementById("prof-address").value.trim()
          })
        });
        state.user = data.user;
        updateHeaderAuthUI();
        if (msg) msg.textContent = "Profile saved.";
        toastFn("Profile updated");
      } catch (err) {
        if (msg) msg.textContent = err.message;
      }
    });

    if (document.getElementById("account-orders") && !state.ordersLoaded && state.user && state.health.supabaseConfigured) {
      loadAccountOrders().then(() => renderFn());
    }

    if (document.getElementById("stripe-verify-box")) {
      verifyStripeSessionOnView(cartMap, syncFn);
    }

    // Admin login & actions
    document.getElementById("admin-login-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = document.getElementById("admin-login-msg");
      try {
        const data = await apiFetch("/api/auth?action=login", {
          method: "POST",
          body: JSON.stringify({
            email: document.getElementById("admin-email").value.trim(),
            password: document.getElementById("admin-pass").value
          })
        });
        saveSession({ accessToken: data.accessToken, refreshToken: data.refreshToken, expiresAt: data.expiresAt });
        state.user = data.user;
        updateHeaderAuthUI();
        if (!data.user.isAdmin) {
          if (msg) msg.textContent = "This account does not have administrator privileges.";
          return;
        }
        await loadAdminData(true);
        renderFn();
      } catch (err) {
        if (msg) msg.textContent = err.message;
      }
    });

    if (location.hash.startsWith("#/admin") && state.user?.isAdmin && !state.adminData.loadedFor) {
      loadAdminData(true).then(() => renderFn());
    }

    document.querySelectorAll("[data-admin-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.adminTab = btn.dataset.adminTab;
        renderFn();
      });
    });

    document.getElementById("admin-refresh")?.addEventListener("click", async () => {
      await loadAdminData(true);
      renderFn();
      toastFn("Dashboard refreshed");
    });

    // Admin file upload -> Supabase Storage
    document.getElementById("ap-file")?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (file.size > 4.5 * 1024 * 1024) {
        toastFn("Image must be under 4.5 MB");
        return;
      }
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          toastFn("Uploading image…");
          const res = await apiFetch("/api/admin/upload", {
            method: "POST",
            body: JSON.stringify({
              fileName: file.name,
              contentType: file.type,
              base64Data: String(reader.result)
            })
          });
          const imgInput = document.getElementById("ap-img");
          if (imgInput) imgInput.value = res.url;
          toastFn("Image uploaded!");
        } catch (err) {
          toastFn(err.message);
        }
      };
      reader.readAsDataURL(file);
    });

    document.getElementById("admin-prod-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const id = document.getElementById("ap-id").value;
      const cmp = document.getElementById("ap-compare").value;
      const payload = {
        categoryId: document.getElementById("ap-cat").value,
        sku: document.getElementById("ap-sku").value.trim(),
        slug: document.getElementById("ap-slug").value.trim(),
        brand: document.getElementById("ap-brand").value.trim(),
        model: document.getElementById("ap-model").value.trim(),
        name: document.getElementById("ap-name").value.trim(),
        pricePkr: Number(document.getElementById("ap-price").value),
        compareAtPricePkr: cmp ? Number(cmp) : null,
        stockQty: Number(document.getElementById("ap-stock").value),
        imageUrl: document.getElementById("ap-img").value.trim(),
        description: document.getElementById("ap-desc").value.trim(),
        isFeatured: document.getElementById("ap-featured").checked,
        isActive: document.getElementById("ap-active").checked
      };
      try {
        if (id) {
          await apiFetch("/api/products?id=" + encodeURIComponent(id), { method: "PATCH", body: JSON.stringify(payload) });
          toastFn("Product updated");
        } else {
          await apiFetch("/api/products", { method: "POST", body: JSON.stringify(payload) });
          toastFn("Product created");
        }
        state.adminData.editingProduct = null;
        await loadAdminData(true);
        renderFn();
      } catch (err) {
        toastFn(err.message);
      }
    });

    document.getElementById("ap-cancel-edit")?.addEventListener("click", () => {
      state.adminData.editingProduct = null;
      renderFn();
    });

    document.querySelectorAll("[data-ap-edit]").forEach((b) => {
      b.addEventListener("click", () => {
        state.adminData.editingProduct = state.adminData.products.find((p) => p.id === b.dataset.apEdit) || null;
        renderFn();
      });
    });

    document.querySelectorAll("[data-ap-del]").forEach((b) => {
      b.addEventListener("click", async () => {
        try {
          await apiFetch("/api/products?id=" + encodeURIComponent(b.dataset.apDel), { method: "DELETE" });
          await loadAdminData(true);
          renderFn();
          toastFn("Product removed");
        } catch (err) {
          toastFn(err.message);
        }
      });
    });

    document.getElementById("admin-cat-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const id = document.getElementById("ac-id").value;
      const payload = {
        name: document.getElementById("ac-name").value.trim(),
        slug: document.getElementById("ac-slug").value.trim(),
        departmentCode: document.getElementById("ac-dept").value.trim() || "D02",
        sortOrder: Number(document.getElementById("ac-sort").value || 0),
        description: document.getElementById("ac-desc").value.trim()
      };
      try {
        if (id) await apiFetch("/api/categories?id=" + encodeURIComponent(id), { method: "PATCH", body: JSON.stringify(payload) });
        else await apiFetch("/api/categories", { method: "POST", body: JSON.stringify(payload) });
        state.adminData.editingCategory = null;
        await loadAdminData(true);
        renderFn();
        toastFn("Category saved");
      } catch (err) {
        toastFn(err.message);
      }
    });

    document.getElementById("ac-cancel")?.addEventListener("click", () => {
      state.adminData.editingCategory = null;
      renderFn();
    });

    document.querySelectorAll("[data-ac-edit]").forEach((b) => {
      b.addEventListener("click", () => {
        state.adminData.editingCategory = state.adminData.categories.find((c) => c.id === b.dataset.acEdit) || null;
        renderFn();
      });
    });

    document.querySelectorAll("[data-ac-del]").forEach((b) => {
      b.addEventListener("click", async () => {
        try {
          await apiFetch("/api/categories?id=" + encodeURIComponent(b.dataset.acDel), { method: "DELETE" });
          await loadAdminData(true);
          renderFn();
          toastFn("Category deleted");
        } catch (err) {
          toastFn(err.message);
        }
      });
    });

    document.querySelectorAll("[data-ord-status]").forEach((selEl) => {
      selEl.addEventListener("change", async () => {
        try {
          await apiFetch("/api/admin/orders?id=" + encodeURIComponent(selEl.dataset.ordStatus), {
            method: "PATCH",
            body: JSON.stringify({ orderStatus: selEl.value })
          });
          await loadAdminData(true);
          toastFn("Order status updated");
        } catch (err) {
          toastFn(err.message);
        }
      });
    });

    document.querySelectorAll("[data-ord-refund]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          btn.disabled = true;
          await apiFetch("/api/admin/orders", {
            method: "POST",
            body: JSON.stringify({ orderId: btn.dataset.ordRefund })
          });
          await loadAdminData(true);
          renderFn();
          toastFn("Stripe refund issued");
        } catch (err) {
          toastFn(err.message);
          btn.disabled = false;
        }
      });
    });

    // Live Checkout submission handler (upgrades demo checkout when API is active)
    const co = document.getElementById("checkout-form");
    if (co) {
      const stripeInput = co.querySelector('input[name="pay"][value="Card (Stripe Test)"]');
      if (stripeInput && state.health.checked && !state.health.stripeConfigured) {
        stripeInput.disabled = true;
        if (stripeInput.checked) {
          const cod = co.querySelector('input[name="pay"][value="Cash on Delivery"]');
          if (cod) cod.checked = true;
        }
        const opt = stripeInput.closest(".pay-opt");
        if (opt && !opt.querySelector(".stripe-note")) {
          opt.style.opacity = "0.62";
          opt.style.cursor = "not-allowed";
          const note = document.createElement("small");
          note.className = "stripe-note";
          note.style.cssText = "display:block;font-weight:600;color:var(--muted);margin-left:auto";
          note.textContent = "Unavailable (keys not set)";
          opt.appendChild(note);
        }
      }
      const submitBtn = document.getElementById("place-order");
      if (submitBtn && state.health.checked) {
        submitBtn.textContent = state.health.databaseConnected
          ? "Place Order"
          : "Place Order (WhatsApp / Demo)";
      }
    }
    if (co && state.user) {
      const n = document.getElementById("co-name");
      const em = document.getElementById("co-email");
      const ph = document.getElementById("co-phone");
      const ct = document.getElementById("co-city");
      const ad = document.getElementById("co-address");
      if (n && !n.value && state.user.fullName) n.value = state.user.fullName;
      if (em && !em.value && state.user.email) em.value = state.user.email;
      if (ph && !ph.value && state.user.phone) ph.value = state.user.phone;
      if (ct && !ct.value && state.user.city) ct.value = state.user.city;
      if (ad && !ad.value && state.user.address) ad.value = state.user.address;
    }

    // Live Shop DB search/price filter enhancement
    const liveShopForm = document.getElementById("live-shop-filter");
    if (liveShopForm) {
      liveShopForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const box = document.getElementById("live-shop-results");
        if (!box) return;
        const fd = new FormData(liveShopForm);
        const qs = new URLSearchParams();
        for (const [k, v] of fd.entries()) {
          if (String(v).trim()) qs.set(k, String(v).trim());
        }
        try {
          box.innerHTML = '<p class="sel-note">Searching live store inventory…</p>';
          const data = await apiFetch("/api/products?" + qs.toString());
          const prods = data.products || [];
          box.innerHTML = prods.length
            ? '<div class="prod-grid">' + prods.map((p) =>
                '<article class="card"><div class="card-img" style="background:#0e1b2e"><img class="catalog-photo" src="' + esc(p.imageUrl || "assets/art-cover.jpg") + '" alt=""></div>'
                + '<div class="card-body"><span class="card-cat">' + esc(p.brand) + ' · Stock: ' + p.stockQty + '</span>'
                + '<b class="card-name2">' + esc(p.name) + '</b>'
                + '<span class="price">' + fmtRs(p.pricePkr) + '</span>'
                + '<div class="card-actions"><button type="button" class="btn btn-blue" data-db-add="' + esc(p.id) + '" data-db-name="' + esc(p.name) + '" data-db-price="' + p.pricePkr + '" data-db-img="' + esc(p.imageUrl || "") + '" data-db-sku="' + esc(p.sku) + '">Add to Cart</button></div></div></article>'
              ).join("") + '</div>'
            : '<p class="sel-note">No database products matched those filters.</p>';
        } catch (err) {
          box.innerHTML = '<p class="sel-note">' + esc(err.message) + '</p>';
        }
      });
    }
  }

  async function submitCheckoutOrder({ cartMap, syncFn, name, email, phone, city, address, pay, toastFn, openWaFn, payInstructionsFn }) {
    const methodMap = {
      "Cash on Delivery": "cod",
      "JazzCash": "jazzcash",
      "Easypaisa": "easypaisa",
      "Raast": "raast",
      "Card (Stripe Test)": "stripe"
    };
    const paymentMethod = methodMap[pay] || "cod";
    const items = [];
    cartMap.forEach((it) => {
      items.push({
        productId: it.productId || null,
        variantId: it.variantId || null,
        sku: it.sku || "",
        name: it.name,
        variantName: it.variantName || it.detail || "",
        dept: it.dept || "D02",
        sub: it.sub || "",
        photo: it.photo || "",
        quantity: Number(it.qty || 1),
        unitPricePkr: Number(it.price || 0)
      });
    });

    if (paymentMethod === "stripe") {
      if (!state.health.stripeConfigured) {
        throw new Error("Stripe Test Mode is not configured yet on the server. Add STRIPE_SECRET_KEY in .env or select Cash on Delivery / JazzCash / Easypaisa / Raast.");
      }
      const data = await apiFetch("/api/checkout-stripe", {
        method: "POST",
        body: JSON.stringify({
          customerName: name,
          customerEmail: email || undefined,
          customerPhone: phone,
          city,
          address,
          paymentMethod: "stripe",
          items
        })
      });
      if (data.url) {
        window.location.assign(data.url);
        return { redirected: true };
      }
      throw new Error("Stripe Checkout URL was not returned.");
    }

    if (state.health.databaseConnected) {
      const data = await apiFetch("/api/orders", {
        method: "POST",
        body: JSON.stringify({
          customerName: name,
          customerEmail: email || undefined,
          customerPhone: phone,
          city,
          address,
          paymentMethod,
          items
        })
      });
      cartMap.clear();
      writeGuestCartToStorage(cartMap);
      if (typeof syncFn === "function") syncFn();
      state.ordersLoaded = false;

      const ord = data.order;
      const lines = (data.items || []).map((it) => "- " + it.product_name + " x" + it.quantity + " (" + fmtRs(it.line_total_pkr) + ")");
      const waText = "Hello! I placed order " + ord.order_number + ".\nName: " + name + "\nPhone: " + phone
        + "\nCity: " + city + "\nAddress: " + address + "\nPayment: " + pay
        + "\nItems:\n" + lines.join("\n") + "\nTotal: " + fmtRs(ord.total_pkr);

      const co = document.getElementById("checkout-form");
      if (co) {
        co.outerHTML = '<div class="panel" id="order-done"><div class="steps" style="margin-top:0"><b>1. Cart</b> → <b>2. Details &amp; Payment</b> → <b class="on">3. Done ✓</b></div>'
          + '<div class="success"><h2 style="margin:0 0 6px">Order Saved! ✓</h2>'
          + '<p style="margin:0"><b>Order: ' + esc(ord.order_number) + '</b> · Payment: ' + esc(pay) + ' · Total: <b>' + fmtRs(ord.total_pkr) + '</b><br>'
          + esc(name) + ' · ' + esc(city) + ' · ' + esc(phone) + '</p></div>'
          + '<h3>Your items</h3><ul>' + lines.map((l) => '<li>' + esc(l.replace(/^- /, "")) + '</li>').join("") + '</ul>'
          + payInstructionsFn(pay)
          + '<div style="display:grid;gap:10px;margin-top:14px">'
          + '<button type="button" class="btn btn-wa btn-big" id="order-wa">Confirm This Order on WhatsApp</button>'
          + (state.user ? '<a class="btn btn-ghost" href="#/account">View Order History</a>' : "")
          + '<a class="btn btn-blue btn-big" href="#/shop">Continue Shopping</a></div></div>';
        document.getElementById("order-wa")?.addEventListener("click", () => openWaFn(waText));
        document.getElementById("order-done")?.scrollIntoView({ behavior: "smooth", block: "start" });
      }
      toastFn("Order saved: " + ord.order_number);
      return { persisted: true, order: ord };
    }

    return { persisted: false };
  }

  window.StorePlatform = {
    state,
    bootstrap,
    onCartMutated,
    viewAuthPage,
    viewAccountPage,
    viewResetPasswordPage,
    viewCheckoutSuccessPage,
    viewCheckoutCancelPage,
    viewAdminDashboard,
    bindDynamicView,
    submitCheckoutOrder
  };
})();
