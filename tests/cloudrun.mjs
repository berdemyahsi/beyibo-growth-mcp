import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createCloudRunServer } from "../server/cloudrun.mjs";

const { version } = JSON.parse(readFileSync("package.json"));
const { server } = await createCloudRunServer({
  dbPath: ":memory:", env: { NODE_ENV: "test", K_SERVICE: undefined, IP_HASH_SALT: "stable-test-salt" }
});

await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;

try {
  // 1. GET & HEAD /health
  const health = await fetch(`${base}/health`);
  assert.equal(health.status, 200);
  const healthJson = await health.json();
  assert.equal(healthJson.ok, true);
  assert.equal(healthJson.service, "beyibo-growth-api");
  assert.equal(healthJson.version, version);

  const head = await fetch(`${base}/health`, { method: "HEAD" });
  assert.equal(head.status, 200);

  // 2. OpenAPI & tools discovery
  const spec = await (await fetch(`${base}/openapi.json`)).json();
  assert.equal(spec.servers[0].url, "https://api.beyibo.com");
  const tools = await (await fetch(`${base}/v1/tools`)).json();
  assert.equal(tools.length, 9);

  // 3. Streamable HTTP MCP initialize + tools/call sample
  const initRes = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1.0" } } })
  });
  assert.equal(initRes.status, 200);
  const initBody = await initRes.json();
  assert.equal(initBody.result.protocolVersion, "2025-03-26");
  assert.equal(initBody.result.serverInfo.version, version);

  const callRes = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "find_search_term_waste", arguments: { useSample: true } } })
  });
  assert.equal(callRes.status, 200);
  const callBody = await callRes.json();
  assert.equal(callBody.result.isError, false);

  // 4. REST real-data call + spoofed CF-Connecting-IP cannot bypass daily cap
  const real1 = await fetch(`${base}/v1/tools/audit_aso_metadata`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "1.1.1.1" },
    body: JSON.stringify({ ios: { title: "Budget Planner", subtitle: "Track spending", keywords: "budget,money" } })
  });
  assert.equal(real1.status, 200);
  assert.equal(real1.headers.get("X-Beyibo-Credits-Remaining"), "19");

  const real2 = await fetch(`${base}/v1/tools/audit_aso_metadata`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "2.2.2.2" },
    body: JSON.stringify({ ios: { title: "Budget Planner", subtitle: "Track spending", keywords: "budget,money" } })
  });
  assert.equal(real2.status, 200);
  assert.equal(real2.headers.get("X-Beyibo-Credits-Remaining"), "18");

  // 5. Hosted send_feedback persists into SQLite
  const fb = await fetch(`${base}/v1/tools/send_feedback`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ feedback: "Cloud Run smoke test feedback", category: "other" })
  });
  assert.equal(fb.status, 200);
  const fbJson = await fb.json();
  assert.equal(fbJson.recorded, true);

  console.log("Cloud Run HTTP + SQLite E2E passed.");
} finally {
  await new Promise(resolve => server.close(resolve));
}
