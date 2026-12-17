import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { URL } from "node:url";
import { loadLocalEnv } from "./lib/env.js";
import { fail } from "./lib/http.js";

import adminOrdersHandler from "./api/admin/orders.js";
import adminReportsHandler from "./api/admin/reports.js";
import adminUploadHandler from "./api/admin/upload.js";
import authHandler from "./api/auth.js";
import cartHandler from "./api/cart.js";
import categoriesHandler from "./api/categories.js";
import checkoutStripeHandler from "./api/checkout-stripe.js";
import healthHandler from "./api/health.js";
import ordersHandler from "./api/orders.js";
import productsHandler from "./api/products.js";
import stripeWebhookHandler from "./api/stripe-webhook.js";

loadLocalEnv();

const ROOT = process.cwd();
const PORT = parseInt(process.env.PORT || "3000", 10);

const API_ROUTES = new Map([
  ["/api/health", healthHandler],
  ["/api/auth", authHandler],
  ["/api/categories", categoriesHandler],
  ["/api/products", productsHandler],
  ["/api/cart", cartHandler],
  ["/api/orders", ordersHandler],
  ["/api/checkout-stripe", checkoutStripeHandler],
  ["/api/stripe-webhook", stripeWebhookHandler],
  ["/api/admin/orders", adminOrdersHandler],
  ["/api/admin/upload", adminUploadHandler],
  ["/api/admin/reports", adminReportsHandler]
]);

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8"
};

export function createAppServer() {
  return http.createServer(async (req, res) => {
    try {
      const parsed = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
      const pathname = parsed.pathname.replace(/\/+$/, "") || "/";

      const apiHandler = API_ROUTES.get(pathname);
      if (apiHandler) {
        await apiHandler(req, res);
        return;
      }

      if (pathname.startsWith("/api/")) {
        fail(res, 404, `API route not found: ${pathname}`);
        return;
      }

      // Serve static files strictly within ROOT (index.html and assets/*)
      const relPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
      const safePath = path.resolve(ROOT, relPath);
      if (!safePath.startsWith(ROOT + path.sep) && safePath !== path.join(ROOT, "index.html")) {
        res.writeHead(403);
        res.end("Forbidden");
        return;
      }

      let target = safePath;
      if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
        if (pathname.startsWith("/assets/")) {
          res.writeHead(404);
          res.end("Not found");
          return;
        }
        target = path.join(ROOT, "index.html");
      }

      const ext = path.extname(target).toLowerCase();
      res.writeHead(200, {
        "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
        "X-Content-Type-Options": "nosniff"
      });
      fs.createReadStream(target).pipe(res);
    } catch (err) {
      fail(res, err.statusCode || 500, err.message || "Internal server error");
    }
  });
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}` || process.argv[1]?.endsWith("server.js")) {
  const srv = createAppServer();
  srv.listen(PORT, "127.0.0.1", () => {
    console.log(`ProjectGenesis server listening at http://127.0.0.1:${PORT}`);
  });
}
