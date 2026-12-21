import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { Worker, workerData, parentPort } from "node:worker_threads";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { meter, MemoryMeter, paid } from "../worker/meter.mjs";
globalThis.crypto ??= webcrypto;

let now;
const clock = () => now;
async function check(store) {
  now = Date.now();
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
  now = Date.UTC(2026,11,31);
  for (const device of ["a","b"]) await store.issue(device,"shared",Date.UTC(2028,0),1);
  const devices = await Promise.all(["a","b"].map(key => store.lookup(key)));
  for (const month of [11,12,13]) {
    now = Date.UTC(2026,month,month === 11 ? 31 : 1);
    assert.equal(await store.balance("a"),1);
    let runs = 0;
    const results = await Promise.allSettled(Array.from({length:32},(_,i) =>
      paid(store,devices[i%2],month+"-"+i,{i},async()=>++runs)));
    assert.equal(runs,1);
    assert.equal(results.filter(r=>r.reason?.status===402).length,31);
    assert.equal(await store.balance("b"),0);
  }
  await store.record("test",{feedback:"saved"});
  await store.purge(now);
}
function sqliteStore(db, clock) {
  return meter({
    prepare: sql => ({ bind: (...args) => {
      const stmt = db.prepare(sql);
      return { first:()=>stmt.get(...args), run:()=>({meta:stmt.run(...args)}), all:()=>({results:stmt.all(...args)}) };
    }}),
    batch(stmts) {
      db.exec("BEGIN IMMEDIATE");
      const rows = stmts.map(s=>s.all());
      db.exec("COMMIT");
      return rows;
    }
  }, clock);
}

if (workerData?.race) {
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  const db = new DatabaseSync(workerData.race);
  db.exec("PRAGMA busy_timeout=5000");
  const store = sqliteStore(db);
  const account = await store.lookup("device");
  parentPort.postMessage("ready");
  parentPort.once("message", async key => {
    try {
      await paid(store,account,key,{},()=>true);
      parentPort.postMessage(200);
    } catch (err) {
      parentPort.postMessage(err.status);
    } finally {
      db.close();
    }
  });
} else {
  await check(new MemoryMeter(clock));
  console.log("Memory meter passed. Atomic reservation, release, replay, conflicts and free cap.");
  if (process.getBuiltinModule?.("node:sqlite")) await checkSqlite();
}

async function checkSqlite() {
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  const db = new DatabaseSync(":memory:");
  const migration = readFileSync("migrations/0001_usage.sql","utf8");
  db.exec(migration);
  await check(sqliteStore(db,clock));
  assert.equal(db.prepare("SELECT payload FROM feedback").get().payload,JSON.stringify({feedback:"saved"}));
  db.close();
  const dir = mkdtempSync(join(tmpdir(),"meter-"));
  const race = join(dir,"race.db");
  const workers = [];
  try {
    const shared = new DatabaseSync(race);
    shared.exec(migration);
    await sqliteStore(shared).issue("device","shared",Date.now()+60000,1);
    shared.close();
    const results = Array.from({length:4},()=>new Promise((resolve,reject)=>{
      const worker = new Worker(new URL(import.meta.url),{workerData:{race}});
      workers.push(worker);
      worker.on("error",reject);
      worker.once("message",()=>resolve());
    }));
    await Promise.all(results);
    const statuses = await Promise.all(workers.map((worker,i)=>new Promise((resolve,reject)=>{
      worker.once("error",reject);
      worker.once("message",resolve);
      worker.postMessage(String(i));
    })));
    assert.deepEqual(statuses.sort(),[200,402,402,402]);
  } finally {
    await Promise.all(workers.map(worker=>worker.terminate()));
    rmSync(dir,{recursive:true,force:true});
  }
  console.log("SQLite passed. Migration, D1 statements and four concurrent connections sharing one credit.");
}
