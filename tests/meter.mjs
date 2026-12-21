import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { meter, MemoryMeter, paid } from "../worker/meter.mjs";
globalThis.crypto ??= webcrypto;

async function check(store) {
  await store.issue("key","license",Date.now()+60000,1);
  const account = await store.lookup("key");
  const call = (id, fn, input = 1) => paid(store, account, id, input, fn);
  await assert.rejects(call("a",()=>{throw Error("engine");}), /engine/);
  let release, started;
  const running = new Promise(r=>started=r);
  const first = call("a",()=>new Promise(r=>{release=r;started();}));
  await running;
  await assert.rejects(call("a"), {status:409});
  await assert.rejects(call("b"), {status:402});
  release({ok:true});
  assert.deepEqual(await first, {data:{ok:true},remaining:0});
  assert.deepEqual(await call("a"),await first);
  await assert.rejects(call("a",null,2), {status:409});
  for (let i=19;i>=-1;i--) assert.equal(await store.free("bucket"),i);
}
await check(new MemoryMeter());
console.log("Memory meter passed. Atomic reservation, release, replay, conflicts and free cap.");
if (process.getBuiltinModule?.("node:sqlite")) {
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("migrations/0001_usage.sql","utf8"));
  await check(meter({
    prepare: sql => ({ bind: (...args) => {
      const stmt = db.prepare(sql);
      return { first:()=>stmt.get(...args), run:()=>({meta:stmt.run(...args)}), all:()=>({results:stmt.all(...args)}) };
    }}),
    batch(stmts) {
      db.exec("BEGIN");
      const rows = stmts.map(s=>s.all());
      db.exec("COMMIT");
      return rows;
    }
  }));
  db.close();
  console.log("SQLite passed. Migration and D1 statements exercised in memory.");
}
