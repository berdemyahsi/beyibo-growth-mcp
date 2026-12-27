import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { handle } from "../worker/index.mjs";
import { MemoryMeter, hash } from "../worker/meter.mjs";
globalThis.crypto ??= webcrypto;
const env = { DB:new MemoryMeter(), IP_HASH_SALT:"stable-test-salt", POLAR_ORGANIZATION_ID:"org", POLAR_API_BENEFIT_ID:"benefit" };
const exchange = fetcher => handle(new Request("https://test/v1/auth/exchange", {
  method:"POST",headers:{"Content-Type":"application/json"},body:'{"license_key":"secret"}'
}), env, fetcher);
const license = {id:"license",status:"granted",benefit_id:"benefit",organization_id:"org"};
const mock = fields => async (url, options) => {
  assert.equal(url,"https://api.polar.sh/v1/customer-portal/license-keys/validate");
  assert.deepEqual(JSON.parse(options.body),{key:"secret",organization_id:"org",benefit_id:"benefit"});
  assert.ok(options.signal);
  return Response.json({...license,...fields});
};
for (const fields of [{status:"expired"},{status:"disabled"},{status:"active"},{id:null},
  {expires_at:"2000-01-01"},{benefit_id:"wrong"},{organization_id:"wrong"}])
  assert.equal((await exchange(mock(fields))).status,403);
assert.equal((await exchange(()=>new Response(null,{status:503}))).status,502);
assert.equal((await exchange(()=>{throw Error()})).status,502);
const {api_key,credits_remaining} = await (await exchange(mock({}))).json();
assert.equal(credits_remaining,1);
assert.match(api_key,/^byb_live_[0-9a-f]{64}$/);
const account = env.DB.lookup(await hash(api_key));
assert.ok(!JSON.stringify([...env.DB.accounts.values()]).includes(api_key));
assert.equal((await exchange(mock({}))).status,429);
env.DB.daily.clear();
env.POLAR_API_URL = "https://sandbox.test/";
env.POLAR_ACCESS_TOKEN = "token";
const request = (key, fetcher) => handle(new Request("https://test/v1/tools/generate_review_teardown", {
  method:"POST", headers:{"Content-Type":"application/json",Authorization:"Bearer "+key,"Idempotency-Key":"one"},
  body:JSON.stringify({reviews:[{rating:1,body:"Crashes"}]})
}),env,fetcher);
assert.equal((await request("byb_live_unknown")).status,401);
account.expires = Date.now()-1;
assert.equal((await request(api_key,()=>{throw Error()})).status,503);
for (const fields of [{status:"revoked"},{benefit_id:"other"},{expires_at:"2000-01-01"},{id:"other"}]) {
  const denied = await request(api_key,()=>Response.json({...license,...fields}));
  assert.equal(denied.status,402);
  assert.ok((await denied.json()).checkout_url);
}
const check = (method,path) => (url,options) => {
  assert.equal(url,"https://sandbox.test/v1/license-keys/"+path);
  assert.equal(options.method,method);
  assert.equal(options.headers.Authorization,"Bearer token");
  assert.ok(options.signal);
  return Response.json(license);
};
const start = Date.now();
assert.equal((await request(api_key,check("GET","license"))).status,200);
assert.ok(account.expires >= start+86400000 && account.expires <= Date.now()+86400000);
const second = await (await exchange(check("POST","validate"))).json();
assert.notEqual(api_key,second.api_key);
assert.equal(second.credits_remaining,0);
for (const key of [api_key,second.api_key]) assert.equal((await request(key,()=>{throw Error()})).status,200);
console.log("Polar passed. Mock validation, exchange cap, renewal, hashed keys and shared device credits.");
