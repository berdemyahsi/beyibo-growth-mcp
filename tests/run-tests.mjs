import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const bin = "bin/beyibo-growth-mcp.mjs";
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
await test("package, executable and registry agree", () => {
  const pkg = JSON.parse(readFileSync("package.json"));
  const manifest = JSON.parse(readFileSync("server.json"));
  assert.deepEqual(pkg.dependencies, {});
  assert.equal(pkg.bin[pkg.name], "./" + bin);
  assert.equal(pkg.mcpName, manifest.name);
  assert.equal(manifest.packages[0].registryType, "oci");
  assert.equal(manifest.packages[0].identifier, `ghcr.io/berdemyahsi/${pkg.name}:${pkg.version}`);
  assert.equal(manifest.version, pkg.version);
  assert.equal(manifest.packages[0].transport.type, "stdio");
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

async function client(framed, fn) {
  const start = performance.now();
  const child = spawn(process.execPath, [bin], { timeout: 30000 });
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

const names = ["analyze_apple_ads_bids", "find_search_term_waste", "calculate_ppp_pricing", "score_ad_wedges",
  "cluster_app_reviews", "audit_aso_metadata", "calculate_paywall_unit_economics"];
const [bids, waste, prices, ads, reviews, aso, economics] = names;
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
        protocolVersion: version, serverInfo: { name: "beyibo-growth-mcp", version: "1.0.0" },
        capabilities: { tools: {}, resources: {}, prompts: {} }
      } });
      send(initialized);
      assert.deepEqual(await rpc("ping"), {});
    });
    await test("tools/list complete schemas", async () => {
      const { tools } = await rpc("tools/list");
      assert.deepEqual(tools.map(t => t.name), names);
      assert.ok(tools.every(t => t.description && t.inputSchema.type === "object" && t.inputSchema.additionalProperties === false));
    });
    const samples = [];
    for (const [i, name] of names.entries()) {
      await test(name + " deterministic sample", async () => {
        const data = await call(name, { useSample: true });
        assert.deepEqual(await call(name, { useSample: true }), data);
        samples.push(data);
      });
      for (const [j, args] of invalidCases[i].entries()) {
        await test(name + " invalid " + (j + 1), () => call(name, args, true));
      }
    }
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
console.log(`${passed} passed, 0 failed (${modules.length} syntax checks included) on ${process.version}`);
