export const failure = (status, error, extra = {}) => Object.assign(new Error(error), {
  status, payload: { error, ...extra }
});
export async function hash(value) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
}

const monthStart = now => {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth());
};
const count = "(SELECT count(*) FROM calls WHERE license_id=? AND reserved>=?)";
const balanceSql = `SELECT credits-${count} AS remaining FROM api_keys WHERE key_hash=?`;
const dailyCutoff = now => new Date(now - 2 * 86400000).toISOString().slice(0,10) + "|";

export function meter(db, clock = Date.now) {
  if (!db) throw failure(503, "Usage database unavailable");
  if (db instanceof MemoryMeter) return db;
  const sql = (query, ...args) => db.prepare(query).bind(...args);
  return {
    issue: (key, license, expires, credits) => sql(
      "INSERT INTO api_keys VALUES (?,?,?,?)", key, license, expires, credits).run(),
    lookup: key => sql("SELECT * FROM api_keys WHERE key_hash=?", key).first(),
    renew: (key, expires) => sql("UPDATE api_keys SET expires=? WHERE key_hash=?", expires, key).run(),
    async balance(key) {
      const account = await this.lookup(key);
      return (await sql(balanceSql, account.license_id, monthStart(clock()), key).first()).remaining;
    },
    record: (id, payload) => sql("INSERT INTO feedback VALUES (?,?,?)", id, clock(), JSON.stringify(payload)).run(),
    purge: now => db.batch([
      sql("DELETE FROM calls WHERE reserved < ?", now - 35 * 86400000),
      sql("DELETE FROM daily WHERE bucket < ?", dailyCutoff(now))
    ]),
    async free(bucket, limit = 20) {
      const row = await sql(`INSERT INTO daily VALUES (?,1) ON CONFLICT(bucket)
        DO UPDATE SET used=used+1 WHERE used<? RETURNING used`, bucket, limit).first();
      return row ? limit - row.used : -1;
    },
    async reserve(account, key, digest, token) {
      const id = account.license_id;
      const now = clock(), since = monthStart(now);
      // The conditional INSERT counts outstanding reservations in the same statement.
      const [, , found, balance] = await db.batch([
        sql("DELETE FROM calls WHERE license_id=? AND response IS NULL AND reserved<?", id, now-300000),
        sql(`INSERT OR IGNORE INTO calls SELECT license_id,?,?,?,?,NULL FROM api_keys
          WHERE key_hash=? AND expires>? AND credits>${count}`,
          key, digest, token, now, account.key_hash, now, id, since),
        sql("SELECT * FROM calls WHERE license_id=? AND request_key=?", id, key),
        sql(balanceSql, id, since, account.key_hash)
      ]);
      return { row: found.results[0], remaining: balance.results[0].remaining };
    },
    async finish(id, key, token, response) {
      const where = " WHERE license_id=? AND request_key=? AND token=? AND response IS NULL";
      const args = [id, key, token];
      const stmt = response === null ? sql("DELETE FROM calls"+where, ...args)
        : sql("UPDATE calls SET response=?"+where, response, ...args);
      if (!(await stmt.run()).meta.changes) throw failure(409, "Reservation expired");
    }
  };
}

export class MemoryMeter {
  accounts = new Map();
  calls = new Map();
  daily = new Map();
  feedback = new Map();
  constructor(clock = Date.now) { this.clock = clock; }
  issue(key_hash, license_id, expires, credits) {
    this.accounts.set(key_hash, { key_hash, license_id, expires, credits });
  }
  lookup(key) { return this.accounts.get(key); }
  renew(key, expires) { this.lookup(key).expires = expires; }
  record(id, payload) { this.feedback.set(id, structuredClone(payload)); }
  purge(now) {
    for (const calls of this.calls.values())
      for (const [key, row] of calls) if (row.reserved < now - 35 * 86400000) calls.delete(key);
    for (const key of this.daily.keys()) if (key < dailyCutoff(now)) this.daily.delete(key);
  }
  balance(key, now = this.clock()) {
    const account = this.lookup(key);
    const since = monthStart(now);
    let remaining = account.credits;
    for (const row of this.calls.get(account.license_id)?.values() ?? [])
      if (row.reserved >= since) remaining--;
    return remaining;
  }
  free(bucket, limit = 20) {
    const used = this.daily.get(bucket) ?? 0;
    if (used >= limit) return -1;
    this.daily.set(bucket, used+1);
    return limit-1-used;
  }
  reserve(account, key, digest, token) {
    const id = account.license_id, now = this.clock();
    if (!this.calls.has(id)) this.calls.set(id, new Map());
    const calls = this.calls.get(id);
    for (const [k, row] of calls) if (!row.response && row.reserved < now-300000) calls.delete(k);
    let remaining = this.balance(account.key_hash, now);
    if (!calls.has(key) && remaining > 0 && account.expires > now) {
      calls.set(key, { digest, token, reserved: now });
      remaining--;
    }
    return { row: calls.get(key), remaining };
  }
  finish(id, key, token, response) {
    const calls = this.calls.get(id);
    if (calls.get(key)?.token !== token) throw failure(409, "Reservation expired");
    if (response === null) calls.delete(key);
    else calls.get(key).response = response;
  }
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().filter(k => k !== "intent").map(k => [k, canonical(value[k])]));
}

export async function paid(store, account, key, input, execute) {
  if (typeof key !== "string" || !key.trim() || key.length > 128) throw failure(400, "Idempotency-Key required (1–128 characters)");
  const token = crypto.randomUUID();
  const digest = await hash(JSON.stringify(canonical(input)));
  const { row, remaining } = await store.reserve(account, key, digest, token);
  if (!row) throw failure(402, "No credits remaining");
  if (row.digest !== digest) throw failure(409, "Idempotency key reused for different input");
  if (row.response) return { data: JSON.parse(row.response), remaining };
  if (row.token !== token) throw failure(409, "Request in progress");
  try {
    const data = await execute();
    await store.finish(account.license_id, key, token, JSON.stringify(data));
    return { data, remaining };
  } catch (err) {
    try {
      await store.finish(account.license_id, key, token, null);
    } catch (cleanup) {
      // Preserve the original throttle and Retry-After if releasing the reservation also fails.
      if (err.status !== 429) throw cleanup;
    }
    throw err;
  }
}
