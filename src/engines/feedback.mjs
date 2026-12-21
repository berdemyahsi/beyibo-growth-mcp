export function run(args, ctx = {}) {
  const destinations = Array.isArray(ctx.destinations) && ctx.destinations.length
    ? ctx.destinations
    : ["session-only"];

  const note = destinations.includes("braintrust")
    ? "Feedback captured in Braintrust trace logs for Patterns analysis."
    : destinations.includes("local-jsonl")
      ? "Feedback written to local trace log (BEYIBO_MCP_TRACE_LOG). Set BRAINTRUST_API_KEY to stream to Braintrust Patterns."
      : "Feedback acknowledged in this offline session. Set BRAINTRUST_API_KEY (or BEYIBO_MCP_TRACE_LOG) to persist traces and enable Braintrust Patterns.";

  return {
    recorded: true,
    feedbackId: (ctx.uuid ?? globalThis.crypto.randomUUID.bind(globalThis.crypto))(),
    timestamp: new Date().toISOString(),
    tool: args.tool ?? null,
    category: args.category ?? "other",
    severity: args.severity ?? "medium",
    destinations,
    note: ctx.note ?? note
  };
}
