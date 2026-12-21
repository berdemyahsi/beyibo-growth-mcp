export const failure = (status, error, extra = {}) => Object.assign(new Error(error), {
  status, payload: { error, ...extra }
});
export async function hash(value) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
}

export function meter(db) {
  if (!db) throw failure(503, "Usage database unavailable");
  if (db instanceof MemoryMeter) return db;
  const sql = (query, ...args) => db.prepare(query).bind(...args);
  return {
    issue: (key, license, expires, credits) => sql(
      `INSERT INTO api_keys VALUES (?,?,?,?) ON CONFLICT(license_id) DO UPDATE SET
       key_hash=excluded.key_hash, expires=excluded.expires, credits=excluded.credits`,
      key, license, expires, credits).run(),
    lookup: key => sql("SELECT * FROM api_keys WHERE key_hash=?", key).first(),
    async free(bucket) {
      const row = await sql(`INSERT INTO daily VALUES (?,1) ON CONFLICT(bucket)
        DO UPDATE SET used=used+1 WHERE used<20 RETURNING used`, bucket).first();
      return row ? 20 - row.used : -1;
    },
    async reserve(account, key, digest, token) {
      const id = account.license_id;
      // D1 batches are transactional. Completed rows are the credit ledger.
      const count = "(SELECT count(*) FROM calls WHERE license_id=?)";
      const [, , found, balance] = await db.batch([
        sql("DELETE FROM calls WHERE license_id=? AND response IS NULL AND reserved<?", id, Date.now()-300000),
        sql(`INSERT OR IGNORE INTO calls SELECT license_id,?,?,?,?,NULL FROM api_keys
          WHERE key_hash=? AND expires>? AND credits>${count}`,
          key, digest, token, Date.now(), account.key_hash, Date.now(), id),
        sql("SELECT * FROM calls WHERE license_id=? AND request_key=?", id, key),
        sql(`SELECT credits-${count} AS remaining FROM api_keys WHERE license_id=?`, id, id)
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
  issue(key_hash, license_id, expires, credits) {
    this.accounts.set(license_id, { key_hash, license_id, expires, credits });
  }
  lookup(key) { return [...this.accounts.values()].find(a => a.key_hash === key); }
  free(bucket) {
    const used = this.daily.get(bucket) ?? 0;
    if (used >= 20) return -1;
    this.daily.set(bucket, used+1);
    return 19-used;
  }
  reserve(account, key, digest, token) {
    const id = account.license_id;
    if (!this.calls.has(id)) this.calls.set(id, new Map());
    const calls = this.calls.get(id);
    for (const [k, row] of calls) if (!row.response && row.reserved < Date.now()-300000) calls.delete(k);
    if (!calls.has(key) && calls.size < account.credits && account.expires > Date.now() && this.lookup(account.key_hash))
      calls.set(key, { digest, token, reserved: Date.now() });
    return { row: calls.get(key), remaining: account.credits - calls.size };
  }
  finish(id, key, token, response) {
    const calls = this.calls.get(id);
    if (calls.get(key)?.token !== token) throw failure(409, "Reservation expired");
    if (response === null) calls.delete(key);
    else calls.get(key).response = response;
  }
}

export async function paid(store, account, key, input, execute) {
  if (typeof key !== "string" || !key.trim() || key.length > 128) throw failure(400, "Idempotency-Key required (1–128 characters)");
  const token = crypto.randomUUID();
  const digest = await hash(JSON.stringify(input));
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
    await store.finish(account.license_id, key, token, null);
    throw err;
  }
}
