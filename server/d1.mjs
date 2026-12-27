import { setTimeout as delay } from "node:timers/promises";
import { failure } from "../worker/meter.mjs";

// Implement the prepared statement and batch operations used by worker/meter.mjs.
// Keep the entire credit reservation in one D1 request, including the conditional INSERT.
export async function openD1(config, fetcher = fetch, sleep = delay) {
  const { CLOUDFLARE_ACCOUNT_ID: account, D1_DATABASE_ID: database, D1_API_TOKEN: token } = config;
  if (!/^[a-f0-9]{32}$/i.test(account)) throw new Error("Valid CLOUDFLARE_ACCOUNT_ID required");
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(database))
    throw new Error("Valid D1_DATABASE_ID required");
  if (!token || /\s/.test(token)) throw new Error("D1_API_TOKEN is required");
  const url = `https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/${database}/query`;

  async function query(body, startup = false) {
    let response;
    try {
      response = await fetcher(url, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw Error();
      }
      const { success, result } = await response.json();
      if (success !== true || !Array.isArray(result) ||
          result.length !== (body.batch?.length ?? 1) ||
          result.some(r => r.success !== true || !Array.isArray(r.results))) throw Error();
      return result;
    } catch {
      // Never log provider messages, response bodies, request headers or SQL.
      const status = response?.status;
      console.error("D1 query failed", status ?? "connection failed");
      const throttled = status === 429;
      const err = failure(throttled ? 429 : 503, "Usage database unavailable");
      if (throttled) {
        const retry = response.headers.get("Retry-After");
        if (retry && (/^\d+$/.test(retry) || (Number.isFinite(Date.parse(retry)) && new Date(retry).toUTCString() === retry)))
          err.headers = { "Retry-After": retry };
      }
      if (startup) {
        err.message = `D1 startup check failed (${response ? "HTTP " + status : "connection failed"}). Check D1 write access and migrations/0001_usage.sql`;
        err.retryable = !response || throttled || (status >= 500 && status < 600);
      }
      throw err;
    }
  }

  // Only the zero-row startup probe is safe to retry. Bound even long Retry-After delays.
  async function checkSchema(batch) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await query({ batch }, true);
      } catch (err) {
        if (!err.retryable || attempt >= 4) throw err;
        const retry = err.headers?.["Retry-After"] ?? "0";
        const wait = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
        await sleep(Math.min(30000, Math.max(1000 * 2 ** attempt, wait)));
      }
    }
  }

  // Zero-row writes check permissions and column names. Each ON CONFLICT target
  // also requires the unique key used to prevent duplicate counters or charges.
  const probes = await checkSchema([
    { sql: "INSERT INTO daily SELECT bucket, used FROM daily WHERE 0 ON CONFLICT(bucket) DO NOTHING" },
    { sql: "INSERT INTO api_keys SELECT key_hash, license_id, expires, credits FROM api_keys WHERE 0 ON CONFLICT(key_hash) DO NOTHING" },
    { sql: "INSERT INTO calls SELECT license_id, request_key, digest, token, reserved, response FROM calls WHERE 0 ON CONFLICT(license_id, request_key) DO NOTHING" },
    { sql: "INSERT INTO feedback SELECT id, created, payload FROM feedback WHERE 0 ON CONFLICT(id) DO NOTHING" }
  ]);
  if (probes.some(r => r.meta?.changes !== 0)) throw new Error("D1 startup check failed (invalid write result)");

  function prepare(sql, params = []) {
    const statement = { sql, params };
    return {
      statement,
      // D1's REST API takes string parameters. SQLite applies column affinity to integers.
      bind: (...args) => prepare(sql, args.map(String)),
      async first() {
        return (await query(statement))[0].results[0] ?? null;
      },
      async run() {
        const [result] = await query(statement);
        if (!Number.isInteger(result.meta?.changes)) throw failure(503, "Usage database unavailable");
        return result;
      }
    };
  }
  return { prepare, batch: statements => query({ batch: statements.map(s => s.statement) }) };
}
