import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCloudRunServer, createSqliteD1 } from "../server/cloudrun.mjs";
import { openD1 } from "../server/d1.mjs";
import { handle } from "../worker/index.mjs";
import { hash, paid as runPaid, failure } from "../worker/meter.mjs";

const production = {
  NODE_ENV: "production", K_SERVICE: undefined, SQLITE_PATH: undefined,
  CLOUDFLARE_ACCOUNT_ID: "a".repeat(32), D1_DATABASE_ID: "00000000-1111-2222-3333-444444444444",
  D1_API_TOKEN: "test-token", IP_HASH_SALT: "stable-test-salt", PRO_CREDITS: "2",
  POLAR_ORGANIZATION_ID: "org", POLAR_API_BENEFIT_ID: "benefit", POLAR_ACCESS_TOKEN: ""
};
const docker = readFileSync("Dockerfile.cloudrun", "utf8");
assert.match(docker, /ENV NODE_ENV=production/);
const { description } = JSON.parse(readFileSync("package.json"));
for (const image of [docker, readFileSync("Dockerfile", "utf8")])
  assert.ok(image.includes(`LABEL org.opencontainers.image.description="${description}"`));
assert.doesNotMatch(docker, /SQLITE_PATH|IP_HASH_SALT|D1_API_TOKEN/);
const cli = spawnSync(process.execPath, ["server/cloudrun.mjs"], {
  env: { NODE_ENV: "production", PORT: "0" }, encoding: "utf8", timeout: 30000
});
assert.ifError(cli.error);
assert.equal(cli.status, 1);
assert.match(cli.stderr, /IP_HASH_SALT is required/);
assert.doesNotMatch(cli.stdout, /listening/);

let probes = 0;
const rejectConfig = (env, pattern) => assert.rejects(createCloudRunServer({
  env: { ...production, ...env }, d1Fetch: () => { probes++; throw Error(); }
}), pattern);
for (const IP_HASH_SALT of [undefined, "", " \t ", "x".repeat(15), "  x  ".padEnd(20)]) await rejectConfig({ IP_HASH_SALT }, /IP_HASH_SALT/);
for (const SQLITE_PATH of ["", ":memory:", "/tmp/usage.db", "/data/usage.db"])
  await rejectConfig({ SQLITE_PATH }, /SQLITE_PATH/);
await rejectConfig({ NODE_ENV: "development", K_SERVICE: "api", SQLITE_PATH: ":memory:" }, /SQLITE_PATH/);
for (const name of ["CLOUDFLARE_ACCOUNT_ID", "D1_DATABASE_ID", "D1_API_TOKEN"])
  await rejectConfig({ [name]: undefined }, new RegExp(name));
await rejectConfig({ D1_DATABASE_ID: "REPLACE_WITH_D1_ID" }, /D1_DATABASE_ID/);
await rejectConfig({ D1_API_TOKEN: "  " }, /D1_API_TOKEN/);
assert.equal(probes, 0);
const probeOK = () => Response.json({
  success: true, result: Array(4).fill({ success: true, results: [], meta: { changes: 0 } })
});
const throttled = retry => new Response("private query details", {
  status: 429, headers: { "Retry-After": retry, "X-Private": "test-token" }
});
const errors = [], log = console.error;
console.error = (...args) => errors.push(args);
try {
  for (const d1Fetch of [
    () => { throw Error("private connection details"); },
    () => new Response("private details", { status: 403 }),
    () => Response.json({ success: false, errors: [{ message: "private SQL" }] }),
    () => Response.json({ success: true, result: [] }),
    () => Response.json({ success: true, result: Array(4).fill({ success: false, results: [] }) })
  ]) {
    await assert.rejects(createCloudRunServer({ env: production, d1Fetch, sleep: () => {} }), err =>
      /D1 startup check failed/.test(err.message) && !/private/.test(err.message));
  }
  const waits = [], statuses = [503, 502, 429, 200];
  await openD1(production, () => {
    const status = statuses.shift();
    if (status === 200) return probeOK();
    return status === 429 ? throttled("7") : new Response(null, { status });
  }, ms => waits.push(ms));
  assert.deepEqual(waits, [1000, 2000, 7000]);
  assert.equal(statuses.length, 0);
  waits.length = 0;
  await assert.rejects(openD1(production, () => throttled("999"), ms => waits.push(ms)), /HTTP 429/);
  assert.deepEqual(waits, [30000, 30000, 30000, 30000]);
  await assert.rejects(openD1(production, () => new Response(null, { status: 403 }), assert.fail), /HTTP 403/);
  assert.ok(errors.some(([, status]) => status === 429));
  assert.ok(errors.some(([, status]) => status === 503));
  for (const [message, status, ...extra] of errors) {
    assert.equal(message, "D1 query failed");
    assert.ok(Number.isInteger(status) || status === "connection failed");
    assert.deepEqual(extra, []);
  }
} finally {
  console.error = log;
}
console.log("Startup passed. Salt, storage and schema checks, bounded D1 retries and sanitized logging.");

const license = { id: "license", status: "granted", organization_id: "org", benefit_id: "benefit" };
const free = "/v1/tools/calculate_ppp_pricing", args = { baseUsdPrice: 5 };
const paid = "/v1/tools/generate_review_teardown", input = { reviews: [{ rating: 1, body: "It crashes." }] };
const auth = (key, request) => ({ Authorization: "Bearer " + key, "Idempotency-Key": request });

async function start(options) {
  const { server } = await createCloudRunServer({ ...options, fetcher: () => Response.json(license) });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  return {
    async post(path, body, headers = {}) {
      const response = await fetch(base + path, {
        method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body)
      });
      return { status: response.status, remaining: response.headers.get("X-Beyibo-Credits-Remaining"),
        retry: response.headers.get("Retry-After"), data: await response.json() };
    },
    close: () => new Promise(resolve => server.close(resolve))
  };
}

async function checkGuard() {
  let now = 0, requests = 0, used = 1, retry;
  const live = await start({
    env: production, clock: () => now,
    d1Fetch: (_, init) => {
      const { batch, sql } = JSON.parse(init.body);
      if (batch) return probeOK();
      requests++;
      if (retry) return throttled(retry);
      const results = sql.startsWith("INSERT INTO daily") && used !== null ? [{ used }] : [];
      return Response.json({ success: true, result: [{ success: true, results }] });
    }
  });
  const ip = address => ({ "X-Forwarded-For": address });
  const rpc = { jsonrpc: "2.0", id: 1, method: "tools/call",
    params: { name: "calculate_ppp_pricing", arguments: args } };
  try {
    const key = "byb_live_" + "a".repeat(64);
    for (const Authorization of ["Basic " + key, "Bearer  " + key, "Bearer " + key + "x",
      "Bearer " + key.slice(0, -1), "Bearer byb_live_x", "Bearer byb_live_" + "A".repeat(64),
      "Bearer " + key.toUpperCase(), "Bearer " + key + " extra"])
      assert.equal((await live.post(paid, input, { Authorization })).status, 401);
    assert.equal(requests, 0);
    for (let i = 0; i < 2; i++)
      assert.equal((await live.post(paid, input, auth(key, "unknown"))).status, 401);
    assert.equal(requests, 1);
    const batch = await live.post("/mcp", Array.from({ length: 6 }, (_, id) => ({ ...rpc, id })));
    assert.deepEqual(batch.data.map(r => r.result.isError), [false, false, false, false, true, true]);
    assert.equal(batch.retry, "1");
    assert.equal((await live.post(free, args)).status, 429);
    assert.equal((await live.post("/v1/auth/exchange", { license_key: "test" })).status, 429);
    assert.equal((await live.post(paid, input, auth(key.replaceAll("a", "b"), "other"))).status, 429);
    assert.equal(requests, 5);
    assert.equal((await live.post(free, args, ip("192.0.2.1"))).status, 200);
    now += 1000;
    assert.equal((await live.post(free, args)).status, 200);
    assert.equal(requests, 7);
    now += 60000;
    assert.equal((await live.post(paid, input, auth(key, "expired-miss"))).status, 401);
    assert.equal(requests, 8);

    // Cache both the last successful call and a denial learned from another instance.
    used = 20;
    assert.equal((await live.post(free, args, ip("2001:db8::1"))).remaining, "0");
    used = null;
    assert.equal((await live.post(free, args, ip("192.0.2.2"))).status, 429);
    now += 60000;
    for (const address of ["2001:db8::2", "192.0.2.2"]) {
      const denied = await live.post(free, args, ip(address));
      assert.equal(denied.status, 429);
      assert.equal(denied.data.error, "Daily free limit reached");
      assert.ok(+denied.retry > 0);
    }
    assert.equal(requests, 10);
    retry = "37";
    const denied = await live.post(free, args);
    assert.equal(denied.status, 429);
    assert.equal(denied.retry, retry);
    assert.deepEqual(denied.data, { error: "Usage database unavailable" });
    retry = "Wed, 21 Oct 2037 07:28:00 GMT";
    const result = await live.post("/mcp", rpc);
    assert.equal(result.data.result.isError, true);
    assert.equal(result.retry, retry);
    retry = "private diagnostic";
    assert.equal((await live.post(free, args)).retry, null);
    assert.equal(requests, 13); // No hot-path retries.
    now += 86400000;
    retry = undefined;
    used = 1;
    assert.equal((await live.post(free, args, ip("2001:db8::2"))).remaining, "19");
    assert.equal(requests, 14);
    retry = "37";
    const mixed = await live.post("/mcp", Array.from({ length: 6 }, (_, id) => ({ ...rpc, id })));
    assert.equal(mixed.retry, retry);
    assert.equal(requests, 19);
  } finally {
    await live.close();
  }
}
await checkGuard();
const throttle = Object.assign(failure(429, "Usage database unavailable"), { headers: { "Retry-After": "23" } });
await assert.rejects(runPaid({
  reserve: (_, key, digest, token) => ({ row: { digest, token }, remaining: 0 }),
  finish: (_, key, token, value) => { throw value === null ? failure(503, "Release failed") : throttle; }
}, { license_id: "test" }, "request", {}, () => ({})), err => err === throttle);
console.log("D1 guard passed. Malformed keys, miss cache, burst/refill, exhausted IPs and REST/MCP Retry-After.");

async function checkRestart(options) {
  const first = await start(options);
  let key, original;
  try {
    assert.equal((await first.post(free, args)).remaining, "19");
    const exchange = await first.post("/v1/auth/exchange", { license_key: "polar-test" });
    assert.equal(exchange.data.credits_remaining, 2);
    key = exchange.data.api_key;
    original = await first.post(paid, input, auth(key, "first"));
    assert.equal(original.status, 200);
    assert.equal(original.remaining, "1");
  } finally {
    await first.close();
  }

  const next = await start(options);
  try {
    assert.equal((await next.post(free, args)).remaining, "18");
    assert.deepEqual(await next.post(paid, input, auth(key, "first")), original);
    const other = await start(options);
    try {
      assert.equal((await other.post(free, args)).remaining, "17");
      const second = await other.post("/v1/auth/exchange", { license_key: "polar-test" });
      assert.notEqual(second.data.api_key, key);
      assert.equal(second.data.credits_remaining, 1);
      const race = await Promise.all([
        next.post(paid, input, auth(key, "second")),
        other.post(paid, input, auth(second.data.api_key, "third"))
      ]);
      assert.deepEqual(race.map(r => r.status).sort(), [200, 402]);
      assert.equal(race.find(r => r.status === 200).remaining, "0");
      const replay = await other.post(paid, input, auth(second.data.api_key, "first"));
      assert.deepEqual(replay, { ...original, remaining: "0" });
    } finally {
      await other.close();
    }
  } finally {
    await next.close();
  }
  return key;
}

const dir = mkdtempSync(join(tmpdir(), "beyibo-"));
try {
  await checkRestart({ env: { ...production, NODE_ENV: "test", SQLITE_PATH: join(dir, "local.db") } });
  console.log("SQLite restart passed. Free usage, Pro keys, shared credits and paid replay persisted.");

  // Execute the exact D1 REST payload against the migration, including bound parameters and batches.
  const backend = createSqliteD1(join(dir, "d1.db"));
  const requests = [];
  let offline = false;
  async function d1Fetch(url, init) {
    if (offline) return new Response("private details", { status: 503 });
    const body = JSON.parse(init.body);
    requests.push({ url, init, body });
    const statements = (body.batch ?? [body]).map(({ sql, params = [] }) => backend.prepare(sql).bind(...params));
    let result;
    try {
      result = await backend.batch(statements);
    } catch (err) {
      if (err.code !== "ERR_SQLITE_ERROR") throw err;
      return new Response("private SQL error", { status: 400 });
    }
    return Response.json({ success: true, result: result.map(r => ({ ...r, success: true })) });
  }
  const options = { env: production, d1Fetch, sleep: () => {} };
  try {
    const key = await checkRestart(options);
    assert.equal(backend.raw.prepare("SELECT count(*) AS n FROM api_keys WHERE key_hash=?").get(await hash(key)).n, 1);
    assert.equal(backend.raw.prepare("SELECT count(*) AS n FROM calls").get().n, 2);
    const { bucket } = backend.raw.prepare("SELECT bucket FROM daily WHERE used=3").get();
    const day = bucket.slice(0, 10);
    assert.equal(bucket, day + "|" + await hash(JSON.stringify([production.IP_HASH_SALT, day, "free", "127.0.0.1"])));
    assert.ok(requests.some(r => r.body.batch?.length === 4 && r.body.batch[1].sql.includes("INSERT OR IGNORE")));
    for (const { url, init, body } of requests) {
      assert.equal(url, `https://api.cloudflare.com/client/v4/accounts/${production.CLOUDFLARE_ACCOUNT_ID}/d1/database/${production.D1_DATABASE_ID}/query`);
      assert.equal(init.method, "POST");
      assert.equal(init.headers.Authorization, "Bearer test-token");
      assert.equal(init.redirect, "error");
      assert.ok(init.signal);
      for (const { params = [] } of body.batch ?? [body]) assert.ok(params.every(v => typeof v === "string"));
      assert.doesNotMatch(init.body, /byb_live_|polar-test|stable-test-salt|127\.0\.0\.1/);
    }
    const live = await start(options);
    try {
      offline = true;
      const denied = await live.post(free, args);
      assert.equal(denied.status, 503);
      assert.equal(denied.data.error, "Usage database unavailable");
      assert.equal((await live.post(paid, input, auth(key, "first"))).status, 503);
      offline = false;
      assert.equal((await live.post(free, args)).remaining, "16");
    } finally {
      await live.close();
    }
    const workerCall = (path, body, headers = {}) => handle(new Request("https://api.beyibo.com" + path, {
      method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": "127.0.0.1", ...headers },
      body: JSON.stringify(body)
    }), { DB: backend, IP_HASH_SALT: production.IP_HASH_SALT });
    assert.equal((await workerCall(free, args)).headers.get("X-Beyibo-Credits-Remaining"), "15");
    assert.equal((await workerCall(paid, input, auth(key, "first"))).status, 200);
    assert.equal((await workerCall(paid, input, auth(key, "fourth"))).status, 402);
    backend.raw.exec("ALTER TABLE calls RENAME TO old_calls; CREATE TABLE calls AS SELECT * FROM old_calls");
    await assert.rejects(createCloudRunServer(options), /D1 startup check failed/);
    backend.raw.exec("DROP TABLE calls");
    await assert.rejects(createCloudRunServer(options), /D1 startup check failed/);
  } finally {
    backend.close();
  }
  console.log("D1 HTTP adapter passed with SQLite fixture. Restart, shared last credit, replay, Worker parity, outages and schema checks.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
