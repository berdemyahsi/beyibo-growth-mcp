import { createTracer } from "./tracing.mjs";

const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const serverInfo = { name: "beyibo-growth-mcp", version: "1.1.0" };
const error = (id, code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });
export const parseError = () => error(null, -32700, "Parse error");
const invalid = () => error(null, -32600, "Invalid Request");
const validId = id => typeof id === "string" || Number.isSafeInteger(id);
const toolResult = (data, isError = false) => ({
  content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data, isError
});

export function session(env = process.env) {
  let phase = "new";
  let clientInfo = null;
  const tracer = createTracer(env);
  async function request(msg, batched = false) {
    if (!isObject(msg) || msg.jsonrpc !== "2.0") return invalid();
    if (!("method" in msg) && ("result" in msg || "error" in msg)) return;
    if (typeof msg.method !== "string") return invalid();
    const { id, method, params = {} } = msg;
    if (id === undefined) {
      if (method === "notifications/initialized" && phase === "negotiated" && isObject(params)) phase = "ready";
      return;
    }
    if (!validId(id)) return invalid();
    const ok = result => ({ jsonrpc: "2.0", id, result });
    const bad = () => error(id, -32602, "Invalid params");
    if (!isObject(params)) return bad();
    if (method === "ping") return ok({});
    if (method === "initialize") {
      if (batched || phase !== "new") return error(id, -32600, "Initialize once in a standalone request");
      if (typeof params.protocolVersion !== "string" || !isObject(params.capabilities) ||
          !isObject(params.clientInfo) || typeof params.clientInfo.name !== "string" ||
          typeof params.clientInfo.version !== "string") return bad();
      phase = "negotiated";
      clientInfo = { name: params.clientInfo.name, version: params.clientInfo.version };
      const protocolVersion = params.protocolVersion === "2024-11-05" ? params.protocolVersion : "2025-03-26";
      return ok({ protocolVersion, serverInfo, capabilities: { tools: {}, resources: {}, prompts: {} } });
    }
    if (phase !== "ready") return error(id, -32002, "Complete initialization first");
    if (method.endsWith("/list") && params.cursor !== undefined) return bad();
    switch (method) {
      case "tools/list": return ok({ tools: (await import("./tools.mjs")).tools });
      case "resources/list": return ok({ resources: (await import("./catalog.mjs")).resources });
      case "resources/templates/list": return ok({ resourceTemplates: [] });
      case "prompts/list": return ok({ prompts: (await import("./catalog.mjs")).prompts });
      case "tools/call": {
        const args = params.arguments === undefined ? {} : params.arguments;
        const intent = isObject(args) && typeof args.intent === "string" ? args.intent : null;
        const startMs = Date.now();
        try {
          const { callTool } = await import("./tools.mjs");
          const result = await callTool(params.name, args, {
            sessionId: tracer.sessionId,
            destinations: tracer.destinations(),
            clientInfo
          });
          tracer.recordToolCall({
            tool: params.name, args, intent, result, isError: false,
            startMs, endMs: Date.now(), clientInfo, serverInfo
          });
          return ok(toolResult(result));
        } catch (e) {
          if (e instanceof RangeError) {
            const errPayload = { error: e.message };
            tracer.recordToolCall({
              tool: params.name, args, intent, result: errPayload, error: e.message, isError: true,
              startMs, endMs: Date.now(), clientInfo, serverInfo
            });
            return ok(toolResult(errPayload, true));
          }
          tracer.recordToolCall({
            tool: params.name, args, intent, result: null, error: e?.message || String(e), isError: true,
            startMs, endMs: Date.now(), clientInfo, serverInfo
          });
          throw e;
        }
      }
      case "resources/read": {
        if (typeof params.uri !== "string") return bad();
        const { readResource } = await import("./catalog.mjs");
        const data = await readResource(params.uri);
        return data ? ok(data) : error(id, -32002, "Resource not found");
      }
      case "prompts/get": {
        const args = params.arguments === undefined ? {} : params.arguments;
        if (!isObject(args) || Object.keys(args).some(k => k !== "context" || typeof args[k] !== "string")) return bad();
        const { getPrompt } = await import("./catalog.mjs");
        const prompt = getPrompt(params.name, args.context);
        return prompt ? ok(prompt) : bad();
      }
      default: return error(id, -32601, "Method not found");
    }
  }

  async function safeRequest(msg, batched) {
    try { return await request(msg, batched); }
    catch (e) {
      console.error("MCP request failed:", e.name);
      return error(validId(msg?.id) ? msg.id : null, -32603, "Internal error");
    }
  }
  const dispatch = async msg => {
    if (!Array.isArray(msg)) return safeRequest(msg, false);
    if (!msg.length) return invalid();
    const results = [];
    for (const part of msg) {
      const result = await safeRequest(part, true);
      if (result) results.push(result);
    }
    return results.length ? results : undefined;
  };
  dispatch.flush = tracer.flush;
  return dispatch;
}
