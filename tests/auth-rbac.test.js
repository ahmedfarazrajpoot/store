import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import adminOrdersHandler from "../api/admin/orders.js";
import adminReportsHandler from "../api/admin/reports.js";
import adminUploadHandler from "../api/admin/upload.js";
import authHandler from "../api/auth.js";
import categoriesHandler from "../api/categories.js";
import healthHandler from "../api/health.js";
import productsHandler from "../api/products.js";
import { resetRateLimitsForTest } from "../lib/rate-limit.js";
import { loadStorefrontCatalogData } from "../scripts/seed-supabase.js";
import { clearTestEnv, createMockDatabase, installTestEnv, invokeHandler } from "./helpers/mock-env.js";

describe("Auth, Profile, Admin RBAC & Rate Limiting", () => {
  let db;
  let customer;
  let admin;

  beforeEach(() => {
    resetRateLimitsForTest();
    db = createMockDatabase();
    customer = db.seedUser({ email: "customer@example.com", password: "Password123!", role: "customer", fullName: "Ali Khan" });
    admin = db.seedUser({ email: "admin@example.com", password: "AdminPass123!", role: "admin", fullName: "Store Owner" });
    installTestEnv(db);
  });

  afterEach(() => {
    clearTestEnv();
  });

  it("reports live feature status via /api/health", async () => {
    const res = await invokeHandler(healthHandler, { method: "GET", url: "/api/health" });
    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
    assert.equal(res.json.features.supabaseConfigured, true);
    assert.equal(res.json.features.stripeConfigured, true);
    assert.equal(res.json.features.stripePublishableKey, "pk_test_mock_pub");
  });

  it("registers a new customer, logs in, verifies profile and updates profile", async () => {
    const signup = await invokeHandler(authHandler, {
      method: "POST",
      url: "/api/auth?action=signup",
      body: {
        email: "newbuyer@example.com",
        password: "StrongPassword1!",
        fullName: "Bilal Ahmed",
        phone: "+923001234567",
        city: "Karachi",
        address: "Block 6 PECHS Karachi"
      }
    });
    assert.equal(signup.status, 201);
    assert.equal(signup.json.user.email, "newbuyer@example.com");
    assert.equal(signup.json.user.isAdmin, false);

    const login = await invokeHandler(authHandler, {
      method: "POST",
      url: "/api/auth?action=login",
      body: { email: "newbuyer@example.com", password: "StrongPassword1!" }
    });
    assert.equal(login.status, 200);
    assert.ok(login.json.accessToken);

    const me = await invokeHandler(authHandler, {
      method: "GET",
      url: "/api/auth",
      headers: { authorization: `Bearer ${login.json.accessToken}` }
    });
    assert.equal(me.status, 200);
    assert.equal(me.json.authenticated, true);
    assert.equal(me.json.user.phone, "03001234567");

    const patch = await invokeHandler(authHandler, {
      method: "PATCH",
      url: "/api/auth",
      headers: { authorization: `Bearer ${login.json.accessToken}` },
      body: { fullName: "Bilal Updated", phone: "0321-7654321", city: "Lahore", address: "DHA Phase 5 Lahore" }
    });
    assert.equal(patch.status, 200);
    assert.equal(patch.json.user.fullName, "Bilal Updated");
    assert.equal(patch.json.user.phone, "03217654321");
  });

  it("rejects invalid login credentials and triggers password recovery", async () => {
    const badLogin = await invokeHandler(authHandler, {
      method: "POST",
      url: "/api/auth?action=login",
      body: { email: "customer@example.com", password: "wrong-password" }
    });
    assert.equal(badLogin.status, 401);

    const recover = await invokeHandler(authHandler, {
      method: "POST",
      url: "/api/auth?action=recover",
      body: { email: "customer@example.com" }
    });
    assert.equal(recover.status, 200);
    assert.match(recover.json.message, /recovery link/i);
  });

  it("enforces admin role RBAC across protected endpoints (401 guest, 403 customer, 200/201 admin)", async () => {
    const endpoints = [
      { h: categoriesHandler, method: "POST", url: "/api/categories", body: { slug: "test", name: "Test" } },
      { h: productsHandler, method: "POST", url: "/api/products", body: {} },
      { h: adminOrdersHandler, method: "GET", url: "/api/admin/orders" },
      { h: adminReportsHandler, method: "GET", url: "/api/admin/reports" },
      { h: adminUploadHandler, method: "POST", url: "/api/admin/upload", body: {} }
    ];

    for (const ep of endpoints) {
      const guestRes = await invokeHandler(ep.h, { method: ep.method, url: ep.url, body: ep.body });
      assert.equal(guestRes.status, 401, `${ep.url} must reject guest with 401`);

      const custRes = await invokeHandler(ep.h, {
        method: ep.method,
        url: ep.url,
        headers: { authorization: `Bearer ${customer.token}` },
        body: ep.body
      });
      assert.equal(custRes.status, 403, `${ep.url} must reject customer with 403`);
    }

    const adminReport = await invokeHandler(adminReportsHandler, {
      method: "GET",
      url: "/api/admin/reports",
      headers: { authorization: `Bearer ${admin.token}` }
    });
    assert.equal(adminReport.status, 200);
    assert.equal(adminReport.json.ok, true);
  });

  it("allows admin image upload with strict MIME validation", async () => {
    const badMime = await invokeHandler(adminUploadHandler, {
      method: "POST",
      url: "/api/admin/upload",
      headers: { authorization: `Bearer ${admin.token}` },
      body: { fileName: "script.svg", contentType: "image/svg+xml", base64Data: "PHN2Zz48L3N2Zz4=" }
    });
    assert.equal(badMime.status, 400);

    const validUpload = await invokeHandler(adminUploadHandler, {
      method: "POST",
      url: "/api/admin/upload",
      headers: { authorization: `Bearer ${admin.token}` },
      body: {
        fileName: "shure-mv7.jpg",
        contentType: "image/jpeg",
        base64Data: Buffer.from("fake-jpeg-bytes-12345").toString("base64")
      }
    });
    assert.equal(validUpload.status, 201);
    assert.match(validUpload.json.url, /^https:\/\/mock\.supabase\.co\/storage/);
    assert.equal(db.uploads.length, 1);
  });

  it("enforces sliding-window rate limiting (429) on repeated auth attempts", async () => {
    let blocked = false;
    for (let i = 0; i < 30; i++) {
      const res = await invokeHandler(authHandler, {
        method: "POST",
        url: "/api/auth?action=login",
        body: { email: "customer@example.com", password: "wrong" }
      });
      if (res.status === 429) {
        blocked = true;
        assert.ok(res.headers["Retry-After"]);
        break;
      }
    }
    assert.equal(blocked, true);
  });

  it("extracts existing storefront catalog cleanly for Supabase seeding", () => {
    const data = loadStorefrontCatalogData();
    assert.equal(data.DEPARTMENTS.length, 20);
    assert.ok(data.TYPES.length > 100);
    assert.equal(data.CATALOG.length, 20);
    assert.ok(data.priceFor("D08", "Studio & Creator Lights", "Ring light", "Mid-range") > 0);
  });
});
