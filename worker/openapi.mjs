import { catalog } from "./rest.mjs";
import { version } from "./mcp.mjs";

const json = schema => ({ "application/json": { schema } });
const operation = (operationId, description, input, output = { type: "object" }) => ({
  operationId, description,
  ...(input && { requestBody: { required: true, content: json(input) } }),
  responses: { 200: { description: "Success", content: json(output) },
    default: { description: "Request failed", content: json({ type: "object", properties: { error: { type: "string" } } }) } }
});

export function openapi() {
  const rpc = { oneOf: [{ type: "object" }, { type: "array", minItems: 1, maxItems: 20, items: { type: "object" } }] };
  const paths = {
    "/mcp": { post: operation("mcp", "JSON-RPC 2.0. Send initialize separately. Notifications have no response body.", rpc, rpc) },
    "/health": { get: operation("health", "Service status") },
    "/v1/tools": { get: operation("listTools", "Hosted tools", null, { type: "array", items: { type: "object" } }) },
    "/v1/auth/exchange": { post: operation("exchangeLicense", "Issue a device key with a renewable 24-hour lease. Devices share monthly credits. Limit 10 exchanges per IP per UTC day.", {
      type: "object", properties: { license_key: { type: "string", writeOnly: true, minLength: 1, maxLength: 512 } }, required: ["license_key"]
    }, {
      type: "object", required: ["api_key", "tier", "expires_at", "credit_limit", "credits_remaining"],
      properties: {
        api_key: { type: "string" }, tier: { const: "pro" }, expires_at: { type: "string", format: "date-time" },
        credit_limit: { type: "integer" }, credits_remaining: { type: "integer" }
      }
    }) }
  };
  paths["/mcp"].post.responses[202] = { description: "Notifications accepted" };
  for (const t of catalog) {
    const post = operation(t.name, t.description, t.inputSchema);
    post["x-tier"] = t.tier;
    if (t.tier === "pro") {
      post.description += " Real data requires Bearer auth and Idempotency-Key. Set useSample to true for a free preview.";
      post.security = [{ bearer: [] }, {}];
      post.parameters = [{ name: "Idempotency-Key", in: "header", schema: { type: "string", maxLength: 128 } }];
      post.responses[402] = { description: "Pro license required or monthly credits exhausted",
        content: json({ type: "object", required: ["error"], properties: {
          error: { type: "string" }, free_alternative: { type: "string" }, required_tier: { const: "pro" },
          sample_hint: { type: "string" }, checkout_url: { type: "string", format: "uri" }
        } }) };
    }
    paths["/v1/tools/"+t.name] = { post };
  }
  for (const { post } of Object.values(paths)) if (post) {
    post.responses[413] = { description: "Hosted payload limit exceeded" };
    if (post["x-tier"] !== "pro" && post.operationId !== "mcp")
      post.responses[429] = { description: "Daily limit reached", headers: {
        "Retry-After": { description: "Seconds to UTC midnight", schema: { type: "integer" } }
      } };
  }
  return { openapi: "3.1.0", servers: [{ url: "https://api.beyibo.com" }],
    info: { title: "Beyibo Growth API", version,
      description: "Hosted limits per request are 250,000 characters. Each tool accepts up to 500 CSV data rows, 200 reviews or 100 ads." }, paths,
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" } } } };
}
