import { failure } from "../worker/meter.mjs";
import { clientNetwork } from "../worker/rest.mjs";

// Bound memory even when callers rotate addresses or send random well-formed keys.
function cache(capacity) {
  const entries = new Map();
  return {
    get: key => entries.get(key),
    put(key, value) {
      entries.delete(key);
      entries.set(key, value);
      if (entries.size > capacity) entries.delete(entries.keys().next().value);
    }
  };
}

export function createD1Guard(clock = Date.now) {
  const bursts = cache(4096), exhausted = cache(4096), misses = cache(1024);
  return {
    clock,
    // One token per second, with room for five calls including MCP batch items.
    admit(request, network = clientNetwork(request.headers.get("CF-Connecting-IP") || "local")) {
      const now = clock();
      const previous = bursts.get(network);
      const tokens = previous ? Math.min(5, previous.tokens + Math.max(0, now - previous.at) / 1000) : 5;
      if (tokens < 1) {
        const err = failure(429, "Too many requests");
        err.headers = { "Retry-After": "1" };
        throw err;
      }
      bursts.put(network, { at: now, tokens: tokens - 1 });
    },
    // The daily bucket already includes the UTC date, scope and salted IP prefix.
    exhausted: bucket => exhausted.get(bucket) === true,
    markExhausted: bucket => exhausted.put(bucket, true),
    unknown: keyHash => misses.get(keyHash) > clock(),
    markUnknown: keyHash => misses.put(keyHash, clock() + 60000)
  };
}
