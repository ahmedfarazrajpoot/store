import crypto from "node:crypto";

/**
 * Generates a unique human-readable order number (e.g. PG-20261218-A4F9).
 */
export function generateOrderNumber() {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  const rand = crypto.randomBytes(2).toString("hex").toUpperCase();
  return `PG-${y}${m}${d}-${rand}`;
}

/**
 * Resolves authoritative item prices & stock from Supabase DB whenever productId/variantId
 * are present. Never trusts client-submitted prices for DB-backed products.
 */
export async function resolveAndValidateOrderItems(db, rawItems) {
  const productIds = [...new Set(rawItems.map((it) => it.productId).filter(Boolean))];
  const variantIds = [...new Set(rawItems.map((it) => it.variantId).filter(Boolean))];

  const productsMap = new Map();
  const variantsMap = new Map();
  const inventoryMap = new Map();

  if (productIds.length) {
    const { data: prods, error: prodErr } = await db
      .from("products")
      .select("id, sku, name, price_pkr, is_active, brand, model")
      .in("id", productIds);
    if (prodErr) throw prodErr;
    for (const p of prods || []) productsMap.set(p.id, p);

    const { data: invs, error: invErr } = await db
      .from("inventory")
      .select("product_id, stock_qty, reserved_qty")
      .in("product_id", productIds);
    if (invErr) throw invErr;
    for (const inv of invs || []) inventoryMap.set(inv.product_id, inv);
  }

  if (variantIds.length) {
    const { data: vars, error: varErr } = await db
      .from("product_variants")
      .select("id, product_id, name, sku, price_pkr, stock_qty, image_url")
      .in("id", variantIds);
    if (varErr) throw varErr;
    for (const v of vars || []) variantsMap.set(v.id, v);
  }

  const resolved = [];
  let subtotalPkr = 0;

  for (const item of rawItems) {
    let unitPricePkr = Number(item.unitPricePkr || 0);
    let name = item.name;
    let sku = item.sku || "";
    let variantName = item.variantName || "";

    if (item.productId) {
      const prod = productsMap.get(item.productId);
      if (!prod || !prod.is_active) {
        const err = new Error(`Product "${item.name}" is no longer available.`);
        err.statusCode = 400;
        throw err;
      }
      name = prod.name;
      sku = prod.sku;
      unitPricePkr = Number(prod.price_pkr || 0);

      if (item.variantId) {
        const variant = variantsMap.get(item.variantId);
        if (!variant || variant.product_id !== prod.id) {
          const err = new Error(`Selected variant for "${prod.name}" is invalid.`);
          err.statusCode = 400;
          throw err;
        }
        variantName = variant.name;
        sku = variant.sku || sku;
        unitPricePkr = Number(variant.price_pkr ?? unitPricePkr);

        if (variant.stock_qty < item.quantity) {
          const err = new Error(`Insufficient stock for ${prod.name} (${variant.name}). Available: ${variant.stock_qty}`);
          err.statusCode = 409;
          throw err;
        }
      } else {
        const inv = inventoryMap.get(prod.id);
        const available = inv ? Math.max(0, Number(inv.stock_qty) - Number(inv.reserved_qty || 0)) : 0;
        if (inv && available < item.quantity) {
          const err = new Error(`Insufficient stock for ${prod.name}. Available: ${available}`);
          err.statusCode = 409;
          throw err;
        }
      }
    }

    if (unitPricePkr < 0 || !Number.isFinite(unitPricePkr)) {
      const err = new Error(`Invalid price for "${name}".`);
      err.statusCode = 400;
      throw err;
    }

    const lineTotalPkr = Math.round(unitPricePkr) * item.quantity;
    subtotalPkr += lineTotalPkr;
    resolved.push({
      productId: item.productId || null,
      variantId: item.variantId || null,
      sku,
      name,
      variantName,
      dept: item.dept || "D02",
      sub: item.sub || "",
      photo: item.photo || "",
      quantity: item.quantity,
      unitPricePkr: Math.round(unitPricePkr),
      lineTotalPkr
    });
  }

  return {
    items: resolved,
    subtotalPkr,
    shippingPkr: 0, // Shipping confirmed / updated by owner rules
    totalPkr: subtotalPkr
  };
}

/**
 * Persists order, order_items, payment record, and decrements inventory cleanly.
 */
export async function createPersistedOrder(db, { userId, orderInput, pricing, paymentOverrides = {} }) {
  const orderNumber = generateOrderNumber();
  const isStripe = orderInput.paymentMethod === "stripe";
  const paymentStatus = paymentOverrides.paymentStatus || (isStripe ? "pending" : "unpaid");
  const orderStatus = paymentOverrides.orderStatus || "pending";

  const { data: order, error: orderErr } = await db
    .from("orders")
    .insert({
      order_number: orderNumber,
      user_id: userId || null,
      customer_name: orderInput.customerName,
      customer_email: orderInput.customerEmail || null,
      customer_phone: orderInput.customerPhone,
      city: orderInput.city,
      address: orderInput.address,
      notes: orderInput.notes || "",
      payment_method: orderInput.paymentMethod,
      payment_status: paymentStatus,
      order_status: orderStatus,
      subtotal_pkr: pricing.subtotalPkr,
      shipping_pkr: pricing.shippingPkr,
      total_pkr: pricing.totalPkr
    })
    .select("*")
    .single();

  if (orderErr) throw orderErr;

  const itemRows = pricing.items.map((it) => ({
    order_id: order.id,
    product_id: it.productId,
    variant_id: it.variantId,
    sku: it.sku,
    product_name: it.name,
    variant_name: it.variantName,
    quantity: it.quantity,
    unit_price_pkr: it.unitPricePkr,
    line_total_pkr: it.lineTotalPkr
  }));

  const { error: itemsErr } = await db.from("order_items").insert(itemRows);
  if (itemsErr) throw itemsErr;

  const { data: payment, error: payErr } = await db
    .from("payments")
    .insert({
      order_id: order.id,
      provider: isStripe ? "stripe" : orderInput.paymentMethod,
      amount_pkr: pricing.totalPkr,
      currency: "pkr",
      status: paymentStatus
    })
    .select("*")
    .single();

  if (payErr) throw payErr;

  // For non-Stripe orders (immediate placement), reserve/deduct stock now;
  // for Stripe, stock is deducted when checkout.session.completed arrives (or reserved).
  if (!isStripe) {
    await adjustInventoryForItems(db, pricing.items, -1);
  }

  return { order, items: itemRows, payment };
}

/**
 * Adjusts inventory stock by multiplier * quantity (e.g. -1 on sale, +1 on cancel/refund).
 */
export async function adjustInventoryForItems(db, items, direction = -1) {
  for (const it of items) {
    if (it.variantId) {
      const { data: v } = await db
        .from("product_variants")
        .select("id, stock_qty")
        .eq("id", it.variantId)
        .maybeSingle();
      if (v) {
        const next = Math.max(0, Number(v.stock_qty) + direction * Number(it.quantity));
        await db.from("product_variants").update({ stock_qty: next }).eq("id", v.id);
      }
    }
    if (it.productId) {
      const { data: inv } = await db
        .from("inventory")
        .select("product_id, stock_qty")
        .eq("product_id", it.productId)
        .maybeSingle();
      if (inv) {
        const next = Math.max(0, Number(inv.stock_qty) + direction * Number(it.quantity));
        await db.from("inventory").update({ stock_qty: next }).eq("product_id", inv.product_id);
      }
    }
  }
}
