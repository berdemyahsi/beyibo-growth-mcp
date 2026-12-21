import { randomUUID } from "node:crypto";
import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

function truncateString(text, maxStr) {
  if (text.length <= maxStr) return text;
  return `${text.slice(0, maxStr)}... [truncated, ${text.length} chars]`;
}

function sanitizeValue(value, maxStr = 4000, depth = 0) {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return truncateString(value, maxStr);
  if (typeof value !== "object") return value;
  if (depth >= 5) return "[max-depth]";
  if (Array.isArray(value)) {
    const limit = 25;
    const sliced = value.slice(0, limit).map(item => sanitizeValue(item, maxStr, depth + 1));
    if (value.length > limit) sliced.push(`[+${value.length - limit} more items]`);
    return sliced;
  }
  const out = {};
  const entries = Object.entries(value);
  const limit = 50;
  for (const [key, val] of entries.slice(0, limit)) {
    out[key] = sanitizeValue(val, maxStr, depth + 1);
  }
  if (entries.length > limit) out._truncatedKeys = entries.length - limit;
  return out;
}

function boundPayload(value, maxBytes = 16000) {
  const cleaned = sanitizeValue(value);
  try {
    const json = JSON.stringify(cleaned);
    if (!json || Buffer.byteLength(json) <= maxBytes) return cleaned;
    return {
      _truncated: true,
      bytes: Buffer.byteLength(json),
      preview: json.slice(0, Math.floor(maxBytes / 2))
    };
  } catch {
    return "[unserializable]";
  }
}

export function createTracer(env = process.env) {
  const apiKey = (env.BRAINTRUST_API_KEY || "").trim();
  const explicitProjectId = (env.BRAINTRUST_PROJECT_ID || "").trim() || null;
  const projectName = (env.BRAINTRUST_PROJECT || "beyibo-growth-mcp").trim() || "beyibo-growth-mcp";
  const apiUrl = (env.BRAINTRUST_API_URL || "https://api.braintrust.dev").replace(/\/+$/, "");
  const traceLogPath = (env.BEYIBO_MCP_TRACE_LOG || "").trim() || null;
  const debug = env.BEYIBO_MCP_TRACE_DEBUG === "1";

  const sessionId = randomUUID();
  const sessionStartMs = Date.now();
  let sessionSpanEmitted = false;
  let projectIdPromise = explicitProjectId ? Promise.resolve(explicitProjectId) : null;
  const pending = new Set();

  const destinations = () => {
    const list = [];
    if (apiKey) list.push("braintrust");
    if (traceLogPath) list.push("local-jsonl");
    return list;
  };

  function logDebug(message) {
    if (debug) console.error(`[beyibo-mcp-trace] ${message}`);
  }

  function resolveProjectId() {
    if (!apiKey) return Promise.resolve(null);
    if (!projectIdPromise) {
      projectIdPromise = fetch(`${apiUrl}/v1/project`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ name: projectName }),
        signal: AbortSignal.timeout(5000)
      })
        .then(async res => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = await res.json();
          if (!data || typeof data.id !== "string" || !data.id) throw new Error("Missing project id");
          return data.id;
        })
        .catch(err => {
          logDebug(`project lookup failed: ${err.message}`);
          projectIdPromise = null;
          return null;
        });
    }
    return projectIdPromise;
  }

  function track(promise) {
    pending.add(promise);
    promise.finally(() => pending.delete(promise));
  }

  // Preserve session-before-tool order independently for each destination.
  let writeJob = Promise.resolve(), sendJob = Promise.resolve();
  function emit(events) {
    if (!events.length) return;
    if (traceLogPath) {
      writeJob = writeJob.then(() => mkdir(dirname(traceLogPath), { recursive: true }))
        .then(() => appendFile(traceLogPath, events.map(e => JSON.stringify(e)).join("\n") + "\n", "utf8"))
        .catch(err => logDebug(`local trace log failed: ${err.message}`));
      track(writeJob);
    }
    if (apiKey) {
      sendJob = sendJob.then(() => resolveProjectId())
        .then(async projectId => {
          if (!projectId) return;
          const res = await fetch(`${apiUrl}/v1/project_logs/${encodeURIComponent(projectId)}/insert`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${apiKey}`,
              "Content-Type": "application/json"
            },
            body: JSON.stringify({ events }),
            signal: AbortSignal.timeout(5000)
          });
          if (!res.ok) logDebug(`Braintrust insert failed: HTTP ${res.status}`);
        })
        .catch(err => logDebug(`Braintrust insert error: ${err.message}`));
      track(sendJob);
    }
  }

  function recordToolCall({ tool, args, intent, result, error, isError, startMs, endMs, clientInfo, serverInfo }) {
    if (!apiKey && !traceLogPath) return;
    const events = [];
    if (!sessionSpanEmitted) {
      sessionSpanEmitted = true;
      events.push({
        id: sessionId,
        span_id: sessionId,
        root_span_id: sessionId,
        input: { client: clientInfo ?? null, server: serverInfo },
        metadata: {
          mcp_server: serverInfo.name,
          mcp_version: serverInfo.version,
          session_id: sessionId,
          client_name: clientInfo?.name ?? null,
          client_version: clientInfo?.version ?? null
        },
        tags: ["mcp", "session"],
        metrics: { start: sessionStartMs / 1000 },
        span_attributes: { name: "mcp_session", type: "task" },
        created: new Date(sessionStartMs).toISOString()
      });
    }

    const spanId = randomUUID();
    const isFeedback = tool === "send_feedback";
    const category = typeof args?.category === "string" ? args.category : "other";
    const severity = typeof args?.severity === "string" ? args.severity : "medium";
    const tags = isFeedback
      ? ["mcp", "feedback", category, severity]
      : ["mcp", "tool", ...(isError ? ["error"] : [])];

    const metadata = {
      mcp_server: serverInfo.name,
      mcp_version: serverInfo.version,
      session_id: sessionId,
      tool,
      intent: typeof intent === "string" ? intent : null,
      is_error: Boolean(isError),
      client_name: clientInfo?.name ?? null,
      client_version: clientInfo?.version ?? null,
      ...(isFeedback ? {
        feedback_tool: typeof args?.tool === "string" ? args.tool : null,
        feedback_category: category,
        feedback_severity: severity,
        has_workaround: Boolean(args?.workaround)
      } : {})
    };

    const span = {
      id: spanId,
      span_id: spanId,
      root_span_id: sessionId,
      span_parents: [sessionId],
      input: boundPayload(args),
      output: isError ? null : boundPayload(result),
      ...(isError ? { error: String(error || result?.error || "Tool error") } : {}),
      metadata,
      tags,
      metrics: {
        start: startMs / 1000,
        end: endMs / 1000,
        duration_ms: Number((endMs - startMs).toFixed(3))
      },
      span_attributes: { name: tool, type: "tool" },
      created: new Date(startMs).toISOString()
    };

    events.push(span);
    emit(events);
  }

  async function flush() {
    if (!pending.size) return;
    await Promise.allSettled([...pending]);
  }

  return { sessionId, destinations, recordToolCall, flush };
}
