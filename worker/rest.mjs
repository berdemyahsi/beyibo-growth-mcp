import { detectLayout, splitDelimited } from "../src/engines/bids.mjs";
import { detectDelimiter, parseDelimited } from "../src/engines/terms.mjs";
import { tools, callTool, validate, restrictSample } from "../src/dispatch.mjs";
import { authenticate } from "./auth.mjs";
import { failure, hash, meter, paid } from "./meter.mjs";

export const catalog = tools.map(({ inputSchema, ...tool }) => {
  const schema = structuredClone(inputSchema);
  const p = schema.properties;
  if (p.csvText) Object.assign(p.csvText, { maxLength: 250000, description: "CSV with header and up to 500 data rows." });
  if (p.reviews) p.reviews.maxItems = 200;
  if (p.ads) p.ads.maxItems = 100;
  if (tool.name === "send_feedback") {
    p.useSample = { type: "boolean", const: true };
    delete schema.required;
    schema.oneOf = [{ required: ["feedback"] }, { required: ["useSample"] }];
    restrictSample(schema);
  }
  return { ...tool, inputSchema: schema, rateLimit: tool.tier === "free" ? { perDay: 20 } : { creditsPerCall: 1 } };
});

function exceedsRows(name, csv) {
  if (name === "find_search_term_waste") {
    const text = csv.replace(/^\uFEFF/, "").replace(/\u0000/g, "");
    return parseDelimited(text, detectDelimiter(text)).rows.length > 501;
  }
  const text = csv.replace(/^\uFEFF/, "");
  return splitDelimited(text, detectLayout(text)?.delimiter, 502).length > 501;
}

export const validSalt = salt => typeof salt === "string" && salt.trim().length >= 16;

export function clientNetwork(ip) {
  let network = ip;
  if (ip.includes(":")) {
    // URL canonicalizes compressed IPv6 addresses and embedded IPv4 tails.
    const [left, right] = new URL("https://[" + ip + "]").hostname.slice(1,-1).split("::");
    const tail = right ? right.split(":") : [];
    const head = left ? left.split(":") : [];
    const zeros = Array(8 - head.length - tail.length).fill("0");
    network = [...head, ...zeros, ...tail].slice(0,4).join(":");
  }
  return network;
}

export async function dailyLimit(request, env, scope = "free") {
  if (!validSalt(env.IP_HASH_SALT)) throw failure(503, "Daily metering unavailable");
  const ip = request.headers.get("CF-Connecting-IP") || "local";
  const [a,b,c] = ip.split(".").map(Number);
  const claude = !ip.includes(":") && ((a === 160 && b === 79 && c >= 104 && c <= 111) ||
    (a === 153 && b === 61 && c >= 208 && c <= 223));
  const limit = scope === "exchange" ? 10 : claude ? 200 : 20;
  const network = clientNetwork(ip);
  const guard = env.D1_GUARD;
  const now = guard?.clock() ?? Date.now(), day = new Date(now).toISOString().slice(0,10);
  const bucket = day + "|" + await hash(JSON.stringify([env.IP_HASH_SALT, day, scope, network]));
  let remaining = -1;
  if (!guard?.exhausted(bucket)) {
    guard?.admit(request, network);
    remaining = await meter(env.DB).free(bucket, limit);
    if (remaining <= 0) guard?.markExhausted(bucket);
  }
  if (remaining < 0) {
    const err = failure(429, "Daily " + scope + " limit reached");
    err.headers = { "Retry-After": String(Math.ceil((86400000 - now % 86400000) / 1000)) };
    throw err;
  }
  return remaining;
}

export async function execute(request, env, name, args, mcp = false, fetcher) {
  const tool = catalog.find(t => t.name === name);
  if (!tool) throw failure(404, "Unknown tool");
  if (!args || typeof args !== "object" || Array.isArray(args)) throw failure(400, "Expected an object");
  const key = request.headers.get("Idempotency-Key") ?? (mcp ? args._idempotencyKey : undefined);
  if (mcp) delete args._idempotencyKey;
  if (args.reviews?.length > 200 || args.ads?.length > 100 ||
      (typeof args.csvText === "string" && exceedsRows(name, args.csvText)))
    throw failure(413, "Maximum 200 reviews, 100 ads or 500 CSV rows");
  const sample = args.useSample === true;
  const run = async () => {
    if (name !== "send_feedback") return callTool(name, args);
    const data = await callTool(name, sample ? { feedback: "Sample" } : args, {
      destinations: [sample ? "sample" : "d1"],
      note: sample ? "Sample only. No feedback was persisted." : "Feedback saved."
    });
    if (!sample) await meter(env.DB).record(data.feedbackId, args);
    return { ...data, recorded: !sample };
  };
  try {
    validate(args, tool.inputSchema);
    if (sample) return { data: await run(), tier: "free", remaining: "unmetered" };
    if (tool.tier === "pro") {
      const account = await authenticate(request, env, fetcher);
      return { ...await paid(meter(env.DB), account, key, [name, args], run), tier: "pro" };
    }
    const remaining = await dailyLimit(request, env);
    return { data: await run(), tier: "free", remaining };
  } catch (err) {
    if (err instanceof RangeError) throw failure(400, err.message);
    throw err;
  }
}

export const usageHeaders = result => ({
  "X-Beyibo-Tier": result.tier, "X-Beyibo-Credits-Remaining": String(result.remaining)
});
