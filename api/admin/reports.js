import { requireAdmin } from "../../lib/auth.js";
import { fail, methodNotAllowed, ok } from "../../lib/http.js";
import { checkRateLimit } from "../../lib/rate-limit.js";
import { getAdminSupabase } from "../../lib/supabase.js";

export default async function handler(req, res) {
  if (req.method !== "GET") return methodNotAllowed(res, ["GET"]);
  if (!checkRateLimit(req, res, { key: "admin-reports", max: 60, windowMs: 60_000 })) return;

  try {
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    const db = getAdminSupabase();

    const [ordersRes, invRes, productsCountRes] = await Promise.all([
      db.from("orders").select("id, order_status, payment_status, payment_method, total_pkr, created_at, order_items(product_name, quantity, line_total_pkr), payments(refunded_amount_pkr)"),
      db.from("inventory").select("product_id, stock_qty, low_stock_threshold, products(id, sku, name, price_pkr)").order("stock_qty", { ascending: true }).limit(25),
      db.from("products").select("id", { count: "exact", head: true })
    ]);

    if (ordersRes.error) return fail(res, 400, ordersRes.error.message);

    const orders = ordersRes.data || [];
    const byStatus = {};
    const byPaymentMethod = {};
    const productSales = new Map();

    let grossRevenuePkr = 0;
    let paidRevenuePkr = 0;
    let refundedPkr = 0;

    for (const o of orders) {
      byStatus[o.order_status] = (byStatus[o.order_status] || 0) + 1;
      byPaymentMethod[o.payment_method] = (byPaymentMethod[o.payment_method] || 0) + Number(o.total_pkr || 0);

      if (o.order_status !== "cancelled" && o.order_status !== "refunded") {
        grossRevenuePkr += Number(o.total_pkr || 0);
      }
      if (o.payment_status === "paid" || o.payment_status === "partially_refunded") {
        paidRevenuePkr += Number(o.total_pkr || 0);
      }
      for (const p of o.payments || []) {
        refundedPkr += Number(p.refunded_amount_pkr || 0);
      }
      if (o.order_status !== "cancelled" && o.order_status !== "refunded") {
        for (const it of o.order_items || []) {
          const prev = productSales.get(it.product_name) || { name: it.product_name, qty: 0, revenuePkr: 0 };
          prev.qty += Number(it.quantity || 0);
          prev.revenuePkr += Number(it.line_total_pkr || 0);
          productSales.set(it.product_name, prev);
        }
      }
    }

    const lowStock = (invRes.data || [])
      .filter((row) => Number(row.stock_qty) <= Number(row.low_stock_threshold || 5))
      .map((row) => ({
        productId: row.product_id,
        sku: row.products?.sku || "",
        name: row.products?.name || "Unknown",
        pricePkr: row.products?.price_pkr || 0,
        stockQty: row.stock_qty,
        threshold: row.low_stock_threshold
      }));

    const topProducts = [...productSales.values()]
      .sort((a, b) => b.revenuePkr - a.revenuePkr)
      .slice(0, 8);

    return ok(res, {
      summary: {
        totalProducts: productsCountRes.count || 0,
        totalOrders: orders.length,
        grossRevenuePkr,
        paidRevenuePkr,
        refundedPkr,
        netRevenuePkr: Math.max(0, grossRevenuePkr - refundedPkr)
      },
      byStatus,
      byPaymentMethod,
      lowStock,
      topProducts
    });
  } catch (err) {
    return fail(res, err.statusCode || 500, err.message || "Failed to load reports");
  }
}
