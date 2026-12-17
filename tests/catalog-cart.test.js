import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import cartHandler from "../api/cart.js";
import categoriesHandler from "../api/categories.js";
import productsHandler from "../api/products.js";
import { resetRateLimitsForTest } from "../lib/rate-limit.js";
import { clearTestEnv, createMockDatabase, installTestEnv, invokeHandler } from "./helpers/mock-env.js";

describe("Category CRUD, Product CRUD, Filtering & Persistent Cart", () => {
  let db;
  let customer;
  let admin;

  beforeEach(() => {
    resetRateLimitsForTest();
    db = createMockDatabase();
    customer = db.seedUser({ email: "buyer@example.com", password: "Password123!", role: "customer" });
    admin = db.seedUser({ email: "owner@example.com", password: "AdminPass123!", role: "admin" });
    installTestEnv(db);
  });

  afterEach(() => {
    clearTestEnv();
  });

  it("performs full Category & Product CRUD with variants, stock, filtering, and deletion", async () => {
    // 1. Create Category
    const catRes = await invokeHandler(categoriesHandler, {
      method: "POST",
      url: "/api/categories",
      headers: { authorization: `Bearer ${admin.token}` },
      body: { slug: "microphones", name: "Microphones", departmentCode: "D09", sortOrder: 1 }
    });
    assert.equal(catRes.status, 201);
    const categoryId = catRes.json.category.id;

    // 2. Create Products
    const prod1Res = await invokeHandler(productsHandler, {
      method: "POST",
      url: "/api/products",
      headers: { authorization: `Bearer ${admin.token}` },
      body: {
        categoryId,
        sku: "PG-SHURE-MV7",
        slug: "shure-mv7",
        brand: "Shure",
        model: "MV7",
        name: "Shure MV7 Podcast Microphone",
        pricePkr: 64900,
        compareAtPricePkr: 66000,
        stockQty: 8,
        imageUrl: "assets/exact-shure-mv7.jpg",
        isFeatured: true,
        variants: [
          { name: "USB+XLR Black", sku: "PG-MV7-BLK", pricePkr: 64900, stockQty: 5 },
          { name: "USB+XLR Silver", sku: "PG-MV7-SLV", pricePkr: 65900, stockQty: 3 }
        ]
      }
    });
    assert.equal(prod1Res.status, 201);
    const productId = prod1Res.json.product.id;
    assert.equal(prod1Res.json.product.variants.length, 2);

    const prod2Res = await invokeHandler(productsHandler, {
      method: "POST",
      url: "/api/products",
      headers: { authorization: `Bearer ${admin.token}` },
      body: {
        categoryId,
        sku: "PG-BOYA-M1",
        slug: "boya-by-m1",
        brand: "Boya",
        model: "BY-M1",
        name: "Boya BY-M1 Lavalier Mic",
        pricePkr: 1850,
        stockQty: 0,
        imageUrl: "assets/exact-boya-by-m1.jpg"
      }
    });
    assert.equal(prod2Res.status, 201);

    // 3. Filter products by price range & inStock
    const filtered = await invokeHandler(productsHandler, {
      method: "GET",
      url: "/api/products?minPrice=2000&maxPrice=70000&inStock=1"
    });
    assert.equal(filtered.status, 200);
    assert.equal(filtered.json.products.length, 1);
    assert.equal(filtered.json.products[0].sku, "PG-SHURE-MV7");

    // 4. Update product price & stock
    const updated = await invokeHandler(productsHandler, {
      method: "PATCH",
      url: `/api/products?id=${productId}`,
      headers: { authorization: `Bearer ${admin.token}` },
      body: { pricePkr: 62500, stockQty: 12 }
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.json.product.pricePkr, 62500);
    assert.equal(updated.json.product.stockQty, 12);

    // 5. Delete second product
    const del = await invokeHandler(productsHandler, {
      method: "DELETE",
      url: `/api/products?id=${prod2Res.json.product.id}`,
      headers: { authorization: `Bearer ${admin.token}` }
    });
    assert.equal(del.status, 200);
    assert.equal(del.json.deleted, true);
  });

  it("persists and merges shopping cart across authenticated requests", async () => {
    const unauth = await invokeHandler(cartHandler, { method: "GET", url: "/api/cart" });
    assert.equal(unauth.status, 401);

    // Add single item
    const add = await invokeHandler(cartHandler, {
      method: "POST",
      url: "/api/cart",
      headers: { authorization: `Bearer ${customer.token}` },
      body: {
        itemKey: "model:D09/0/0/0/0|USB",
        name: "Shure MV7 — USB",
        unitPricePkr: 2800,
        quantity: 1
      }
    });
    assert.equal(add.status, 201);
    assert.equal(add.json.items.length, 1);

    // Merge guest cart items
    const merge = await invokeHandler(cartHandler, {
      method: "POST",
      url: "/api/cart",
      headers: { authorization: `Bearer ${customer.token}` },
      body: {
        items: [
          { itemKey: "model:D09/0/0/0/0|USB", name: "Shure MV7 — USB", unitPricePkr: 2800, quantity: 2 },
          { itemKey: "demo:t69", name: "LED Fill Light", unitPricePkr: 2700, quantity: 1 }
        ]
      }
    });
    assert.equal(merge.status, 200);
    assert.equal(merge.json.items.length, 2);
    const mv7 = merge.json.items.find((x) => x.key === "model:D09/0/0/0/0|USB");
    assert.equal(mv7.qty, 3);

    // Update quantity
    const qtyPatch = await invokeHandler(cartHandler, {
      method: "PATCH",
      url: "/api/cart",
      headers: { authorization: `Bearer ${customer.token}` },
      body: { itemKey: "demo:t69", quantity: 4 }
    });
    assert.equal(qtyPatch.status, 200);
    assert.equal(qtyPatch.json.items.find((x) => x.key === "demo:t69").qty, 4);

    // Remove one item & clear remaining
    const delItem = await invokeHandler(cartHandler, {
      method: "DELETE",
      url: "/api/cart?itemKey=demo:t69",
      headers: { authorization: `Bearer ${customer.token}` }
    });
    assert.equal(delItem.status, 200);
    assert.equal(delItem.json.items.length, 1);

    const clear = await invokeHandler(cartHandler, {
      method: "DELETE",
      url: "/api/cart?clear=1",
      headers: { authorization: `Bearer ${customer.token}` }
    });
    assert.equal(clear.status, 200);
    assert.equal(clear.json.items.length, 0);
  });
});
