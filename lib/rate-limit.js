import { fail, getClientIp } from "./http.js";

const buckets = new Map();

/**
 * Sliding-window in-memory rate limiter for API protection.
 * Note: In multi-instance serverless environments, this acts as a per-instance guard
 * alongside edge/WAF limits.
 */
export function checkRateLimit(req, res, { key = "default", max = 60, windowMs = 60_000 } = {}) {
  const now = Date.now();
  const ip = getClientIp(req);
  const bucketKey = `${key}:${ip}`;
  const cutoff = now - windowMs;

  let timestamps = buckets.get(bucketKey);
  if (!timestamps) {
    timestamps = [];
    buckets.set(bucketKey, timestamps);
  }

  while (timestamps.length && timestamps[0] <= cutoff) {
    timestamps.shift();
  }

  if (timestamps.length >= max) {
    const retrySec = Math.max(1, Math.ceil((timestamps[0] + windowMs - now) / 1000));
    fail(res, 429, "Too many requests. Please wait a moment and try again.", undefined, {
      "Retry-After": String(retrySec),
      "X-RateLimit-Limit": String(max),
      "X-RateLimit-Remaining": "0"
    });
    return false;
  }

  timestamps.push(now);
  if (buckets.size > 5000) {
    // Prune stale buckets periodically to keep memory bounded.
    for (const [k, arr] of buckets.entries()) {
      if (!arr.length || arr[arr.length - 1] <= cutoff) buckets.delete(k);
    }
  }
  return true;
}

export function resetRateLimitsForTest() {
  buckets.clear();
}
