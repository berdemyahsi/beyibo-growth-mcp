import http from "node:http";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { handle, scheduled } from "../worker/index.mjs";
import { validSalt } from "../worker/rest.mjs";
import { createD1Guard } from "./guard.mjs";
import { openD1 } from "./d1.mjs";

const MIGRATION_SQL = readFileSync(new URL("../migrations/0001_usage.sql", import.meta.url), "utf8")
  .replaceAll("CREATE TABLE ", "CREATE TABLE IF NOT EXISTS ")
  .replaceAll("CREATE INDEX ", "CREATE INDEX IF NOT EXISTS ");

export function createSqliteD1(dbPath) {
  if (!dbPath?.trim()) throw new Error("An explicit SQLite path is required for local development");
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
  db.exec(MIGRATION_SQL);

  function makeStatement(query, args = []) {
    return {
      query,
      args,
      bind(...bound) {
        return makeStatement(query, bound);
      },
      async first() {
        const stmt = db.prepare(query);
        const row = stmt.get(...args);
        return row ?? null;
      },
      async all() {
        const stmt = db.prepare(query);
        const results = stmt.all(...args);
        return { results };
      },
      async run() {
        const stmt = db.prepare(query);
        const info = stmt.run(...args);
        return { meta: { changes: Number(info.changes ?? 0) } };
      }
    };
  }

  return {
    raw: db,
    prepare(query) {
      return makeStatement(query);
    },
    async batch(statements) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const out = [];
        for (const s of statements) {
          const stmt = db.prepare(s.query);
          if (/^\s*SELECT\b/i.test(s.query) || /\bRETURNING\b/i.test(s.query)) {
            out.push({ results: stmt.all(...s.args) });
          } else {
            const info = stmt.run(...s.args);
            out.push({ results: [], meta: { changes: Number(info.changes ?? 0) } });
          }
        }
        db.exec("COMMIT");
        return out;
      } catch (err) {
        try { db.exec("ROLLBACK"); } catch {}
        throw err;
      }
    },
    close() {
      db.close();
    }
  };
}

function resolveClientIp(req) {
  const xff = req.headers["x-forwarded-for"];
  let ip = "";
  if (typeof xff === "string" && xff.trim()) {
    const parts = xff.split(",").map(s => s.trim()).filter(Boolean);
    ip = parts.at(-1) || "";
  }
  if (!ip) ip = req.socket?.remoteAddress || "127.0.0.1";
  return ip.replace(/^::ffff:/, "");
}

function readBody(req, maxBytes = 262144) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", chunk => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        reject(Object.assign(new Error("Payload too large"), { status: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

export async function createCloudRunServer(options = {}) {
  const config = { ...process.env, ...options.env };
  if (!validSalt(config.IP_HASH_SALT)) throw new Error("IP_HASH_SALT is required (at least 16 characters)");
  const dbPath = options.dbPath ?? config.SQLITE_PATH;
  if (dbPath !== undefined && (config.NODE_ENV === "production" || config.K_SERVICE))
    throw new Error("SQLITE_PATH is local only. Production requires Cloudflare D1");
  const db = dbPath === undefined ? await openD1(config, options.d1Fetch, options.sleep) : createSqliteD1(dbPath);
  const env = {
    ALLOWED_ORIGINS: config.ALLOWED_ORIGINS ?? "https://beyibo.com",
    PRO_CREDITS: config.PRO_CREDITS ?? "500",
    IP_HASH_SALT: config.IP_HASH_SALT,
    POLAR_ORGANIZATION_ID: config.POLAR_ORGANIZATION_ID,
    POLAR_API_BENEFIT_ID: config.POLAR_API_BENEFIT_ID,
    POLAR_ACCESS_TOKEN: config.POLAR_ACCESS_TOKEN,
    POLAR_API_URL: config.POLAR_API_URL,
    D1_GUARD: dbPath === undefined ? createD1Guard(options.clock) : undefined,
    DB: db
  };

  const server = http.createServer(async (req, res) => {
    try {
      const host = req.headers.host || "api.beyibo.com";
      const proto = (req.headers["x-forwarded-proto"] || "https").toString().split(",")[0].trim();
      const url = `${proto}://${host}${req.url || "/"}`;

      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (v === undefined) continue;
        if (k.toLowerCase() === "cf-connecting-ip") continue;
        if (Array.isArray(v)) headers.set(k, v.join(", "));
        else headers.set(k, v);
      }
      headers.set("CF-Connecting-IP", resolveClientIp(req));

      const hasBody = !["GET", "HEAD", "OPTIONS"].includes(req.method || "GET");
      let body;
      if (hasBody) {
        try {
          body = await readBody(req);
        } catch (err) {
          if (err.status === 413) {
            res.writeHead(413, { "Content-Type": "application/json", "Cache-Control": "no-store" });
            res.end(JSON.stringify({ error: "Maximum 250000 characters" }));
            return;
          }
          throw err;
        }
      }

      const webReq = new Request(url, { method: req.method, headers, body });
      const webRes = await handle(webReq, env, options.fetcher);
      const outHeaders = {};
      webRes.headers.forEach((v, k) => { outHeaders[k] = v; });
      res.writeHead(webRes.status, outHeaders);
      if (req.method === "HEAD" || webRes.status === 204 || webRes.status === 202) {
        res.end();
      } else {
        const buf = Buffer.from(await webRes.arrayBuffer());
        res.end(buf);
      }
    } catch {
      console.error("Cloud Run request failed");
      if (!res.headersSent) {
        res.writeHead(500, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ error: "Internal error" }));
      } else {
        res.end();
      }
    }
  });

  const purgeTimer = setInterval(() => {
    scheduled({ scheduledTime: Date.now() }, env).catch(() => console.error("Usage purge failed"));
  }, 6 * 3600 * 1000);
  purgeTimer.unref();

  server.on("close", () => {
    clearInterval(purgeTimer);
    db.close?.();
  });

  return { server, db, env };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const port = Number(process.env.PORT || 8080);
  const host = "0.0.0.0";
  const { server } = await createCloudRunServer();
  server.listen(port, host, () => {
    console.log(`beyibo-growth-api listening on http://${host}:${port}`);
  });
  for (const sig of ["SIGTERM", "SIGINT"]) {
    process.on(sig, () => server.close(() => process.exit(0)));
  }
}
