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
  const paths = {
    "/health": { get: operation("health", "Service status") },
    "/v1/tools": { get: operation("listTools", "Hosted tools", null, { type: "array", items: { type: "object" } }) },
    "/v1/auth/exchange": { post: operation("exchangeLicense", "Rotate the API key for a Polar license. Save the returned api_key.", {
      type: "object", properties: { license_key: { type: "string", writeOnly: true } }, required: ["license_key"]
    }) }
  };
  for (const t of catalog) {
    const post = operation(t.name, t.description, t.inputSchema);
    post["x-tier"] = t.tier;
    if (t.tier === "pro") {
      post.description += " Real data requires Bearer auth and Idempotency-Key. Set useSample to true for a free preview.";
      post.security = [{ bearer: [] }, {}];
      post.parameters = [{ name: "Idempotency-Key", in: "header", schema: { type: "string", maxLength: 128 } }];
      post.responses[402] = { description: "Active Pro license and credits required" };
    }
    paths["/v1/tools/"+t.name] = { post };
  }
  return { openapi: "3.1.0", info: { title: "Beyibo Growth API", version }, paths,
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" } } } };
}
