import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const bin = "bin/beyibo-growth-mcp.mjs";
const pkg = JSON.parse(readFileSync("package.json"));
let passed = 0;
async function test(label, fn) {
  try { await fn(); }
  catch (e) { console.error("FAIL", label); throw e; }
  console.log("ok", ++passed, label);
}
function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).filter(f => ![".git", "node_modules"].includes(f.name))
    .flatMap(f => f.isDirectory() ? files(dir + "/" + f.name) : [dir + "/" + f.name]);
}
const modules = files(".").filter(f => f.endsWith(".mjs"));
for (const file of modules) await test("syntax " + file, () => {
  const result = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});
await test("package, executable, hosted MCP and registry agree", () => {
  const manifest = JSON.parse(readFileSync("server.json"));
  assert.deepEqual(pkg.dependencies, {});
  assert.equal(pkg.bin[pkg.name], "./" + bin);
  assert.equal(pkg.mcpName, manifest.name);
  assert.equal(manifest.packages[0].registryType, "oci");
  assert.equal(manifest.packages[0].identifier, `ghcr.io/berdemyahsi/${pkg.name}:${pkg.version}`);
  assert.equal(manifest.version, pkg.version);
  assert.equal(manifest.packages[0].transport.type, "stdio");
  assert.deepEqual(manifest.remotes, [{ type: "streamable-http", url: "https://api.beyibo.com/mcp" }]);
  assert.match(manifest.description, /hosted/i);
  assert.equal(JSON.parse(readFileSync("gemini-extension.json")).version, pkg.version);
  assert.equal(JSON.parse(readFileSync("docs/openapi.json")).info.version, pkg.version);
});
const request = (id, method, params) => ({ jsonrpc: "2.0", id, method, params });
const initialize = protocolVersion => request(0, "initialize", {
  protocolVersion, capabilities: {}, clientInfo: { name: "integration", version: "1" }
});
const initialized = request(undefined, "notifications/initialized");
const wire = (msg, framed) => {
  const body = typeof msg === "string" ? msg : JSON.stringify(msg);
  return Buffer.from(framed ? `Content-Length: ${Buffer.byteLength(body)}\r\nContent-Type: application/json\r\n\r\n${body}` : body + "\n");
};

async function client(framed, fn, envOverrides = {}) {
  const start = performance.now();
  const env = { ...process.env };
  delete env.BRAINTRUST_API_KEY;
  delete env.BRAINTRUST_PROJECT;
  delete env.BRAINTRUST_PROJECT_ID;
  delete env.BRAINTRUST_API_URL;
  delete env.BEYIBO_MCP_TRACE_LOG;
  delete env.BEYIBO_MCP_TRACE_DEBUG;
  Object.assign(env, envOverrides);
  const child = spawn(process.execPath, [bin], { timeout: 30000, env });
  const exit = once(child, "close");
  let errors = "", buffer = Buffer.alloc(0), id = 1;
  child.stderr.on("data", chunk => { errors += chunk; });
  const chunks = child.stdout[Symbol.asyncIterator]();
  async function read(matching = framed) {
    for (;;) {
      const boundary = buffer.indexOf(matching ? "\r\n\r\n" : "\n");
      if (boundary >= 0) {
        const offset = matching ? boundary + 4 : 0;
        const header = buffer.subarray(0, boundary).toString();
        if (matching) assert.match(header, /^Content-Length: \d+$/);
        const size = matching ? Number(header.split(": ")[1]) : boundary;
        if (buffer.length >= offset + size) {
          const raw = buffer.subarray(offset, offset + size);
          buffer = buffer.subarray(offset + size + (matching ? 0 : 1));
          return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
        }
      }
      const chunk = await chunks.next();
      assert.ok(!chunk.done, "Unexpected EOF " + errors);
      buffer = Buffer.concat([buffer, chunk.value]);
    }
  }
  const send = (msg, mode = framed) => child.stdin.write(wire(msg, mode));
  async function rpc(method, params, code) {
    const message = request(id++, method, params);
    send(message);
    const response = await read();
    assert.equal(response.jsonrpc, "2.0");
    assert.equal(response.id, message.id);
    assert.equal("result" in response, !code, JSON.stringify(response.error));
    assert.equal("error" in response, !!code);
    if (code) assert.equal(response.error.code, code);
    return response.result;
  }
  async function call(name, args, invalid = false) {
    const r = await rpc("tools/call", { name, arguments: args });
    assert.equal(r.isError, invalid, r.content[0].text.slice(0, 160));
    assert.equal(r.content[0].type, "text");
    assert.deepEqual(JSON.parse(r.content[0].text), r.structuredContent);
    if (invalid) assert.ok(r.structuredContent.error.length);
    return r.structuredContent;
  }
  try {
    await fn({ send, read, rpc, call, child, start });
    child.stdin.end();
    for await (const extra of chunks) buffer = Buffer.concat([buffer, extra]);
    assert.equal(buffer.length, 0, "Extra stdout bytes");
    assert.deepEqual(await exit, [0, null]);
    assert.equal(errors, "");
  } finally {
    if (child.exitCode === null) child.kill();
  }
}

const analyticalNames = ["analyze_apple_ads_bids", "find_search_term_waste", "calculate_ppp_pricing", "score_ad_wedges",
  "cluster_app_reviews", "audit_aso_metadata", "calculate_paywall_unit_economics"];
const names = [...analyticalNames, "send_feedback"];
const [bids, waste, prices, ads, reviews, aso, economics, feedback] = names;
const cohort = { cpi: 2, installToTrialRate: 0.5, trialToPaidRate: 0.25, price: 20, storeFeePercent: 30, refundRate: 0.1 };
const apple = "Keyword ID,Keyword,Match Type,Campaign ID,Ad Group ID,Max CPT Bid,Taps,Spend,Trials\n";
const google = "Campaign,Ad group,Search term,Cost,Conversions\n";
const invalidCases = [
  [{ csvText: "Keyword,Spend\nx,10" }, { useSample: true, minClicks: -1 }, { csvText: "bad", useSample: true }],
  [{ csvText: "Search term,Cost\nx,50" }, { csvText: google + "A,B,x,90," }, { useSample: true, maxNgrams: 0 }],
  [{ baseUsdPrice: -1 }, { baseUsdPrice: 10, countries: ["ZZ"] }, { baseUsdPrice: 1, storeFeePercent: 25 }],
  [{ ads: [] }, { ads: [{ advertiser: "A", copy: "hi", daysActive: -1 }] }, { ads: [null] }],
  [{ reviews: [{ rating: 6, body: "bad" }] }, { reviews: [{ rating: 1 }] }, { reviews: [{ rating: 2, body: "bad", date: "2026-02-29" }] }],
  [{ ios: {} }, { android: { title: 10 } }, { ios: { title: "ok" }, useSample: true }],
  [{ ...cohort }, { ...cohort, periods: 1, monthlyRetentionRate: 1 }, { ...cohort, periods: 3, refundRate: 2 }]
];

for (const framed of [false, true]) {
  const mode = framed ? "Content-Length" : "NDJSON";
  console.log("Testing", mode);
  await client(framed, async ({ send, read, rpc, call, child, start }) => {
    const version = framed ? "2024-11-05" : "2025-03-26";
    await test("initialize, initialized and ping", async () => {
      send(initialize(version));
      const hello = await read();
      console.log("Spawn to initialize response", (performance.now() - start).toFixed(2), "ms");
      assert.deepEqual(hello, { jsonrpc: "2.0", id: 0, result: {
        protocolVersion: version, serverInfo: { name: pkg.name, version: pkg.version },
        capabilities: { tools: {}, resources: {}, prompts: {} }
      } });
      send(initialized);
      assert.deepEqual(await rpc("ping"), {});
    });
    await test("tools/list complete schemas with intent and send_feedback", async () => {
      const { tools } = await rpc("tools/list");
      assert.deepEqual(tools.map(t => t.name), names);
      assert.ok(tools.every(t => t.description && t.inputSchema.type === "object" && t.inputSchema.additionalProperties === false));
      assert.ok(tools.every(t => t.inputSchema.properties.intent?.type === "string"));
    });
    const samples = [];
    for (const [i, name] of analyticalNames.entries()) {
      await test(name + " deterministic sample and intent support", async () => {
        const data = await call(name, { useSample: true });
        assert.deepEqual(await call(name, { useSample: true, intent: "Verify sample output for " + name }), data);
        await call(name, { useSample: true, intent: "   " }, true);
        samples.push(data);
      });
      for (const [j, args] of invalidCases[i].entries()) {
        await test(name + " invalid " + (j + 1), () => call(name, args, true));
      }
    }
    await test("send_feedback valid and invalid payloads", async () => {
      const ok1 = await call(feedback, {
        feedback: "Output omitted currency code on Apple Ads export.",
        tool: bids,
        category: "unexpected_output",
        severity: "high",
        workaround: "Parsed currency manually from CSV header.",
        context: "currency=EUR rows=12",
        intent: "Flag missing currency field for maintainers"
      });
      assert.equal(ok1.recorded, true);
      assert.ok(ok1.feedbackId.length > 10);
      assert.equal(ok1.tool, bids);
      assert.equal(ok1.category, "unexpected_output");
      assert.equal(ok1.severity, "high");
      assert.deepEqual(ok1.destinations, ["session-only"]);
      const ok2 = await call(feedback, { feedback: "Minimal feedback works." });
      assert.equal(ok2.recorded, true);
      assert.equal(ok2.category, "other");
      assert.equal(ok2.severity, "medium");
      assert.equal(ok2.tool, null);
      await call(feedback, {}, true);
      await call(feedback, { feedback: "   " }, true);
      await call(feedback, { feedback: "Bad category", category: "invalid" }, true);
      await call(feedback, { feedback: "Bad severity", severity: "critical" }, true);
      await call(feedback, { feedback: "Unknown field", extra: true }, true);
    });
    await test("sample numeric regression checks", () => {
      assert.deepEqual(samples[0].summary.counts, { PAUSE: 5, CUT: 19, RAISE: 13, HOLD: 8 });
      assert.equal(samples[0].estimatedWeeklyWaste, 956.2);
      assert.equal(samples[1].recoverableWaste, 1006.06);
      assert.equal(samples[2].prices.length, 42);
      assert.equal(samples[2].prices[0].netUsd, 8.49);
      assert.equal(samples[3].adCount, 20);
      assert.equal(samples[4].focusCount, 26);
      assert.equal(samples[5].ios.duplicateWords[0].word, "sleep");
      assert.equal(samples[6].ltvCacRatio, 1.526214);
    });
    await test("Apple target thresholds, brand, tap guard, IDs, two-week normalization", async () => {
      const csvText = "Date Range: 2026-01-01 - 2026-01-14\n" + apple +
        "11,sleep,EXACT,20,30,2,40,80,0\n12,noise,BROAD,20,30,2,10,20,1\n13,owl,EXACT,20,30,1,15,10,2\n" +
        "14,Brand app,EXACT,20,30,2,50,100,0\n15,too few,EXACT,20,30,2,3,30,0";
      const r = await call(bids, { csvText, minClicks: 5, brandTerms: ["brand"], targetCpa: 7, targetCpt: 1.1 });
      assert.deepEqual(r.summary.counts, { PAUSE: 1, CUT: 1, RAISE: 1, HOLD: 2 });
      assert.equal(r.estimatedWeeklyWaste, 46.5);
      assert.equal(r.zeroTrialBleeders.length, 1);
      assert.equal(r.recommendations[2].newBid, 1.1);
      assert.ok(r.uploadReady);
      assert.match(r.bulkCsv, /UPDATE,11,sleep,EXACT,PAUSED,2.00,20,30/);
      assert.doesNotMatch(r.bulkCsv, /Brand app/);
    });
    await test("Apple negatives and missing data protection", async () => {
      const csvText = "Keyword,Search Term,Spend,Taps,Trials\nsleep,free apk,35,12,0\nnoise,tired,90,11,";
      const r = await call(bids, { csvText });
      assert.equal(r.negativeCandidates[0].text, "free apk");
      assert.equal(r.estimatedWeeklyWaste, 35);
      assert.equal(r.recommendations[1].tier, "missing-trials");
      assert.equal(r.uploadReady, false);
    });
    await test("branded query protects its parent and stays out of negatives", async () => {
      const csvText = "Keyword,Search term,Spend,Taps,Trials\nsleep,Beyibo Sleep,45,20,0";
      const r = await call(bids, { csvText, brandTerms: ["beyibo"] });
      assert.equal(r.summary.counts.HOLD, 1);
      assert.equal(r.negativeCandidates.length, 0);
      assert.equal(r.estimatedWeeklyWaste, 0);
    });
    await test("invalid CSV and mixed currency rejection", async () => {
      await call(bids, { csvText: apple + '11,sleep,EXACT,20,30,2,40,80,"0' }, true);
      await call(waste, { csvText: google + "A,B,sleep,20,bad0" }, true);
      await call(waste, { csvText: "Search term,Cost,Conversions,Currency code\nx,9,0,USD\ny,8,0,EUR" }, true);
    });
    await test("Google duplicates, converters and protected queries", async () => {
      const csvText = google + "A,X,purple rabbit,12,0\nA,X,purple cloud,18,0\nA,X,purple rabbit,3,0\nA,X,beyibo,80,0\nA,X,blue cloud,30,3";
      const r = await call(waste, { csvText, minSpend: 5, brandTerms: ["beyibo"], maxNgrams: 1 });
      assert.equal(r.recoverableWaste, 33);
      assert.equal(r.totals.protectedSpend, 80);
      assert.equal(r.ngrams[0].ngram, "purple");
      assert.equal(r.exactTerms.length, 2);
      assert.equal(r.negatives.length, 1);
      assert.match(r.bulkCsv, /purple.*Negative Phrase/);
    });
    await test("CSV formula neutralization and localized decimals", async () => {
      const r = await call(waste, { csvText: 'Campaign;Ad group;Search term;Cost;Conversions\n=SUM(1);X;apple;12,50;0' });
      assert.equal(r.recoverableWaste, 12.5);
      assert.match(r.bulkCsv, /'=SUM/);
    });
    await test("PPP floor, VAT and price CSV", async () => {
      const r = await call(prices, { baseUsdPrice: 10, storeFeePercent: 30, billingPeriod: "annual", countries: ["us", "GB", "NG"], arbitrageFloorRatio: 0.9 });
      assert.equal(r.countryCount, 3);
      assert.equal(r.prices[0].netUsd, 7);
      assert.equal(r.prices[1].netUsd, 5.9);
      assert.ok(r.prices.every(p => p.localPrice / p.fxPerUsd >= 9));
      assert.equal(r.csv.trim().split("\n").length, 4);
    });
    await test("ad duration, near-duplicates and brief", async () => {
      const ad = { advertiser: "A", copy: "Tired of manual calorie logging? Scan meals in seconds.", hook: "Tired of typing?", cta: "Install Now", format: "video", daysActive: 50 };
      const r = await call(ads, { ads: [ad, { ...ad, copy: ad.copy + " Today." }, { ...ad, advertiser: "B" }] });
      assert.deepEqual(r.nearDuplicates, [[1, 2]]);
      assert.equal(r.hookMix[ad.hook], 3);
      assert.equal(r.ctaMix[ad.cta], 3);
      assert.equal(r.formatMix.video, 3);
      assert.equal(r.wedges[0].survival, 50);
      assert.ok(r.creativeBrief.shots.length);
    });
    await test("low ratings only, quote and severity", async () => {
      const quote = "The app crashes every time I open it.";
      const r = await call(reviews, { reviews: [{ rating: 1, body: quote }, { rating: 2, body: "It crashes on launch." }, { rating: 5, body: "No crashes." }] });
      assert.equal(r.focusCount, 2);
      assert.equal(r.themes[0].severityScore, 55);
      assert.ok(r.themes[0].quotes.some(q => q.text === quote));
      assert.ok(r.themes[0].fixBrief.metric);
    });
    await test("both stores at boundaries, Unicode, density, wording flags", async () => {
      const r = await call(aso, { ios: { title: "😀".repeat(30), subtitle: "Sleep", keywords: "sleep,rest" },
        android: { title: "Best free", shortDescription: "x".repeat(81), fullDescription: "y".repeat(4000) } });
      assert.equal(r.ios.fields.title.remaining, 0);
      assert.equal(r.ios.topKeywordDensity[0].percent, 66.67);
      assert.equal(r.ios.duplicateWords[0].word, "sleep");
      assert.equal(r.android.fields.fullDescription.remaining, 0);
      assert.equal(r.android.fields.shortDescription.withinLimit, false);
      assert.equal(r.android.restrictedTerms.length, 2);
    });
    await test("fixed period LTV, CAC, payback and ceilings", async () => {
      const r = await call(economics, { ...cohort, periods: 3 });
      assert.deepEqual(r.netLtvPerPayer, { d0: 12.6, d30: 25.2, d365: 37.8 });
      assert.equal(r.paidCac, 16);
      assert.equal(r.paybackMonths, 1);
      assert.equal(r.maxBreakEvenCpi, 4.725);
      assert.equal(r.maxBreakEvenCpt, 9.45);
      assert.equal(r.ltvCacRatio, 2.3625);
    });
    await test("geometric renewals, zero conversion and no payback", async () => {
      const r = await call(economics, { ...cohort, monthlyRetentionRate: 0.5 });
      assert.equal(r.netLtvPerPayer.d365, 25.196924);
      assert.equal(r.paybackMonths, 1);
      const zero = await call(economics, { ...cohort, monthlyRetentionRate: 1, trialToPaidRate: 0 });
      assert.equal(zero.paidCac, null);
      assert.equal(zero.paybackMonths, null);
      assert.equal(zero.netLtvPerPayer.d365, 163.8);
      assert.equal((await call(economics, { ...cohort, periods: 1 })).paybackMonths, null);
    });
    await test("asymptotic receipts never reach exact break-even", async () => {
      const r = await call(economics, { ...cohort, cpi: 7.875, monthlyRetentionRate: 0.8 });
      assert.equal(r.paybackMonths, null);
    });
    const { resources } = await rpc("resources/list");
    assert.equal(resources.length, 7);
    for (const r of resources) await test("read " + r.uri, async () => {
      const { contents: [value] } = await rpc("resources/read", { uri: r.uri });
      assert.equal(value.uri, r.uri);
      assert.equal(value.mimeType, r.mimeType);
      assert.ok(value.text.length > 80);
      const i = ["apple.csv", "google.csv", "", "ads.json", "reviews.json"].indexOf(r.uri.split("/").pop());
      if (i >= 0) {
        const args = i < 2 ? { csvText: value.text } : { [i === 3 ? "ads" : "reviews"]: JSON.parse(value.text) };
        assert.deepEqual(await call(names[i], args), samples[i]);
      }
    });
    const { prompts } = await rpc("prompts/list");
    assert.equal(prompts.length, 6);
    for (const p of prompts) await test("render " + p.name, async () => {
      const { messages: [message] } = await rpc("prompts/get", { name: p.name, arguments: { context: "İstanbul 🌙" } });
      assert.equal(message.role, "user");
      assert.equal(message.content.type, "text");
      assert.ok(message.content.text.includes("İstanbul 🌙"));
    });
    await test("protocol errors and malformed arguments recover", async () => {
      await rpc("unknown", {}, -32601);
      await rpc("resources/read", { uri: "file:///etc/hosts" }, -32002);
      await rpc("prompts/get", { name: "missing" }, -32602);
      await rpc("tools/list", null, -32602);
      await call(prices, null, true);
      await call("__proto__", {}, true);
      send("{broken");
      assert.equal((await read()).error.code, -32700);
      send(123);
      assert.equal((await read()).error.code, -32600);
      assert.deepEqual(await rpc("ping"), {});
    });
    await test("fragmented UTF-8, matching framing, coalesced notifications", async () => {
      const bytes = wire(request("🌙", "ping"), framed);
      const split = bytes.indexOf(Buffer.from("🌙")) + 1;
      child.stdin.write(bytes.subarray(0, 3));
      await delay(5);
      child.stdin.write(bytes.subarray(3, split));
      await delay(5);
      child.stdin.write(Buffer.concat([bytes.subarray(split), wire(request(undefined, "notifications/ignored"), !framed), wire(request(42, "ping"), !framed)]));
      assert.equal((await read()).id, "🌙");
      assert.equal((await read(!framed)).id, 42);
    });
    if (!framed) await test("batch ignores notifications and client responses", async () => {
      send([request(101, "ping"), request(undefined, "unknown"), { jsonrpc: "2.0", id: 33, result: {} }, request(102, "bad")]);
      const results = await read();
      assert.deepEqual(results.map(r => r.id), [101, 102]);
      assert.equal(results[1].error.code, -32601);
    });
  });
  await test(mode + " clean EOF and no stdout pollution", () => {
    const input = Buffer.concat([wire(initialize("2099-01-01"), framed), wire(initialized, framed)]);
    const r = spawnSync(process.execPath, [bin], { input });
    assert.equal(r.status, 0);
    assert.equal(r.stderr.length, 0);
    const raw = r.stdout.toString().replace(/^Content-Length: \d+\r\n\r\n/, "");
    assert.equal(JSON.parse(raw).result.protocolVersion, "2025-03-26");
  });
}

await test("opt-in Braintrust HTTP tracing and local JSONL trace log", async () => {
  const projectRequests = [];
  const logEvents = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    assert.equal(req.headers.authorization, "Bearer bt-test-key");
    if (req.method === "POST" && req.url === "/v1/project") {
      projectRequests.push(body);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "proj-test-123", name: body.name }));
      return;
    }
    if (req.method === "POST" && req.url === "/v1/project_logs/proj-test-123/insert") {
      logEvents.push(...body.events);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ row_ids: body.events.map(e => e.id) }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const tempDir = mkdtempSync(join(tmpdir(), "beyibo-mcp-trace-"));
  const traceLogPath = join(tempDir, "traces.jsonl");

  try {
    await client(false, async ({ send, read, call }) => {
      send(initialize("2025-03-26"));
      await read();
      send(initialized);
      await call(prices, { baseUsdPrice: 9.99, countries: ["US", "TR"], intent: "Compare US and TR subscription net proceeds" });
      await call(prices, { baseUsdPrice: -5, intent: "Trigger validation error for trace test" }, true);
      const fb = await call(feedback, {
        feedback: "Need BRL price rounding tier guidance.",
        tool: prices,
        category: "missing_capability",
        severity: "high",
        workaround: "Rounded manually to Apple tier.",
        intent: "Report missing Apple price tier mapping"
      });
      assert.deepEqual(fb.destinations, ["braintrust", "local-jsonl"]);
    }, {
      BRAINTRUST_API_KEY: "bt-test-key",
      BRAINTRUST_PROJECT: "beyibo-growth-mcp-test",
      BRAINTRUST_API_URL: `http://127.0.0.1:${port}`,
      BEYIBO_MCP_TRACE_LOG: traceLogPath
    });

    assert.equal(projectRequests.length, 1);
    assert.deepEqual(projectRequests[0], { name: "beyibo-growth-mcp-test" });
    assert.equal(logEvents.length, 4);

    const [sessionSpan, priceSpan, errSpan, fbSpan] = logEvents;
    assert.equal(sessionSpan.span_attributes.name, "mcp_session");
    assert.equal(sessionSpan.span_attributes.type, "task");

    assert.equal(priceSpan.span_attributes.name, prices);
    assert.equal(priceSpan.span_attributes.type, "tool");
    assert.equal(priceSpan.root_span_id, sessionSpan.span_id);
    assert.deepEqual(priceSpan.span_parents, [sessionSpan.span_id]);
    assert.equal(priceSpan.metadata.intent, "Compare US and TR subscription net proceeds");
    assert.equal(priceSpan.metadata.is_error, false);

    assert.equal(errSpan.metadata.is_error, true);
    assert.ok(errSpan.tags.includes("error"));
    assert.ok(errSpan.error.length > 0);

    assert.equal(fbSpan.span_attributes.name, feedback);
    assert.ok(fbSpan.tags.includes("feedback"));
    assert.ok(fbSpan.tags.includes("missing_capability"));
    assert.ok(fbSpan.tags.includes("high"));
    assert.equal(fbSpan.metadata.feedback_tool, prices);
    assert.equal(fbSpan.metadata.has_workaround, true);
    assert.equal(fbSpan.input.feedback, "Need BRL price rounding tier guidance.");

    const localLines = readFileSync(traceLogPath, "utf8").trim().split("\n").map(line => JSON.parse(line));
    assert.equal(localLines.length, 4);
    assert.equal(localLines[3].span_attributes.name, feedback);
  } finally {
    await new Promise(resolve => server.close(resolve));
    rmSync(tempDir, { recursive: true, force: true });
  }
});

console.log(`${passed} passed, 0 failed (${modules.length} syntax checks included) on ${process.version}`);
