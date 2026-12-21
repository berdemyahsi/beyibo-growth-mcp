import { tools, callTool } from "../src/dispatch.mjs";
import { authenticate, upgrade } from "./auth.mjs";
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
  }
  if (p.cpi) schema.oneOf[1].maxProperties = 2;
  return { ...tool, inputSchema: schema, rateLimit: tool.tier === "free" ? { perDay: 20 } : { creditsPerCall: 1 } };
});

export async function execute(request, env, name, args, mcp = false) {
  const tool = catalog.find(t => t.name === name);
  if (!tool) throw failure(404, "Unknown tool");
  if (!args || typeof args !== "object" || Array.isArray(args)) throw failure(400, "Expected an object");
  const key = request.headers.get("Idempotency-Key") ?? (mcp ? args._idempotencyKey : undefined);
  if (mcp) delete args._idempotencyKey;
  if (args.reviews?.length > 200 || args.ads?.length > 100 ||
      (typeof args.csvText === "string" && args.csvText.trimEnd().split(/\r\n?|\n/).length > 501))
    throw failure(413, "Maximum 200 reviews, 100 ads or 500 CSV rows");
  const sample = args.useSample === true;
  const run = () => callTool(name, sample && name === "send_feedback" ? { feedback: "Sample" } : args,
    { note: "Acknowledged for this request only. No feedback was persisted." });
  try {
    if (sample) return { data: await run(), tier: "free", remaining: "unmetered" };
    if (tool.tier === "pro") {
      const account = await authenticate(request, env);
      return { ...await paid(meter(env.DB), account, key, [name, args], run), tier: "pro" };
    }
    const day = new Date().toISOString().slice(0,10);
    const bucket = await hash(day + "|" + (request.headers.get("CF-Connecting-IP") || "local"));
    const remaining = await meter(env.DB).free(bucket);
    if (remaining < 0) throw failure(429, "Daily free limit reached");
    return { data: await run(), tier: "free", remaining };
  } catch (err) {
    if (err.status === 402) Object.assign(err.payload, upgrade);
    if (err instanceof RangeError) throw failure(400, err.message);
    throw err;
  }
}

export const usageHeaders = result => ({
  "X-Beyibo-Tier": result.tier, "X-Beyibo-Credits-Remaining": String(result.remaining)
});
