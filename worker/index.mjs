import { catalog, execute, usageHeaders, dailyLimit } from "./rest.mjs";
import { mcp, version } from "./mcp.mjs";
import { exchange } from "./auth.mjs";
import { openapi } from "./openapi.mjs";
import { failure, meter } from "./meter.mjs";

async function read(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type") ?? ""))
    throw failure(415, "Expected application/json");
  let text = "";
  const decoder = new TextDecoder();
  if (request.body) {
    const reader = request.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      text += decoder.decode(value, { stream: !done });
      if (text.length > 250000) {
        void reader.cancel();
        throw failure(413, "Maximum 250000 characters");
      }
      if (done) break;
    }
  }
  return JSON.parse(text);
}

async function route(request, env, path, fetcher) {
  const get = request.method === "GET";
  const readable = ["/health", "/openapi.json", "/v1/tools"].includes(path);
  if (!readable && path !== "/mcp" && path !== "/v1/auth/exchange" &&
      !catalog.some(t => path === "/v1/tools/" + t.name)) throw failure(404, "Unknown route");
  if (request.method === "HEAD" && path === "/health") return new Response(null);
  if (request.method === "OPTIONS") return new Response(null, { status: 204 });
  if (get && path === "/health") return Response.json({ ok: true, service: "beyibo-growth-api", version,
    mode: env.POLAR_ORGANIZATION_ID && env.POLAR_API_BENEFIT_ID ? "polar" : "free" });
  if (get && path === "/openapi.json") return Response.json(openapi());
  if (get && path === "/v1/tools") return Response.json(catalog);
  if (readable || request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: readable ? (path === "/health" ? "GET, HEAD, OPTIONS" : "GET, OPTIONS") : "POST, OPTIONS" } });
  const body = await read(request);
  if (path === "/mcp") return mcp(request, env, body, fetcher);
  if (path === "/v1/auth/exchange") {
    await dailyLimit(request, env, "exchange");
    return Response.json(await exchange(body, env, fetcher));
  }
  const out = await execute(request, env, path.slice(10), body, false, fetcher);
  return Response.json(out.data, { headers: usageHeaders(out) });
}

export async function handle(request, env = {}, fetcher = fetch) {
  const url = new URL(request.url);
  const origin = request.headers.get("Origin");
  const allowed = (env.ALLOWED_ORIGINS ?? "https://beyibo.com").split(",").map(s => s.trim());
  if (origin !== null && origin !== url.origin && !allowed.includes(origin))
    return Response.json({ error: "Origin denied" }, { status: 403 });
  let res;
  try {
    res = await route(request, env, url.pathname, fetcher);
  } catch (err) {
    if (!err.status && !(err instanceof SyntaxError)) console.error("Hosted request failed");
    if (err instanceof SyntaxError && url.pathname === "/mcp")
      res = Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 });
    else res = Response.json(err.payload ?? { error: err instanceof SyntaxError ? "Invalid JSON" : "Internal error" },
      { headers: err.headers, status: err.status ?? (err instanceof SyntaxError ? 400 : 500) });
  }
  res.headers.set("Cache-Control", "no-store");
  res.headers.set("Vary", "Origin");
  if (origin) res.headers.set("Access-Control-Allow-Origin", origin);
  res.headers.set("Access-Control-Allow-Methods", "GET, HEAD, POST, OPTIONS");
  res.headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization, Idempotency-Key, MCP-Protocol-Version");
  res.headers.set("Access-Control-Expose-Headers", "X-Beyibo-Tier, X-Beyibo-Credits-Remaining, Retry-After");
  return res;
}
export async function scheduled(event, env, ctx) {
  await meter(env.DB).purge(event.scheduledTime ?? Date.now());
}
export default { scheduled, fetch: (request, env) => handle(request, env) };
