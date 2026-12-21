import { resources, readResource, prompts, getPrompt } from "../src/catalog.mjs";
import { catalog, execute, usageHeaders } from "./rest.mjs";

export const version = "1.1.0";
export async function mcp(request, env, msg) {
  const { id, method, params = {} } = msg ?? {};
  const error = (code, message) => Response.json({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
  const ok = (result, headers) => Response.json({ jsonrpc: "2.0", id, result }, { headers });
  if (msg?.jsonrpc !== "2.0" || typeof method !== "string") return error(-32600, "Invalid request");
  if (id === undefined) return new Response(null, { status: 202 });
  if (typeof id !== "string" && !Number.isSafeInteger(id)) return error(-32600, "Invalid id");
  if (!params || typeof params !== "object" || Array.isArray(params)) return error(-32602, "Invalid params");
  switch (method) {
    case "initialize": return ok({
      protocolVersion: params.protocolVersion === "2024-11-05" ? params.protocolVersion : "2025-03-26",
      serverInfo: { name: "beyibo-growth-mcp", version }, capabilities: { tools: {}, resources: {}, prompts: {} }
    });
    case "ping": return ok({});
    case "tools/list": return ok({ tools: catalog.map(t => t.tier === "free" ? t : {
      ...t, inputSchema: { ...t.inputSchema, properties: { ...t.inputSchema.properties,
        _idempotencyKey: { type: "string", maxLength: 128, description: "Required for real data unless Idempotency-Key header is set." } } }
    }) });
    case "resources/list": return ok({ resources });
    case "resources/templates/list": return ok({ resourceTemplates: [] });
    case "resources/read": {
      const data = await readResource(params.uri);
      return data ? ok(data) : error(-32002, "Resource not found");
    }
    case "prompts/list": return ok({ prompts });
    case "prompts/get": {
      const prompt = getPrompt(params.name, params.arguments?.context);
      return prompt ? ok(prompt) : error(-32602, "Unknown prompt");
    }
    case "tools/call": {
      const result = (data, isError, headers) => ok({
        content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data, isError
      }, headers);
      try {
        const out = await execute(request, env, params.name, params.arguments ?? {}, true);
        return result(out.data, false, usageHeaders(out));
      } catch (err) {
        return err.payload ? result(err.payload, true) : error(-32603, "Internal error");
      }
    }
    default: return error(-32601, "Method not found");
  }
}
