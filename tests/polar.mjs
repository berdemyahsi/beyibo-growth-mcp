import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { handle } from "../worker/index.mjs";
import { MemoryMeter, hash } from "../worker/meter.mjs";
globalThis.crypto ??= webcrypto;
const env = { DB:new MemoryMeter(), POLAR_ORGANIZATION_ID:"org", POLAR_API_BENEFIT_ID:"benefit" };
const exchange = fetcher => handle(new Request("https://test/v1/auth/exchange", {
  method:"POST",headers:{"Content-Type":"application/json"},body:'{"license_key":"secret"}'
}), env, fetcher);
const mock = fields => async (url, options) => {
  assert.equal(url,"https://api.polar.sh/v1/customer-portal/license-keys/validate");
  assert.deepEqual(JSON.parse(options.body),{key:"secret",organization_id:"org",benefit_id:"benefit"});
  return Response.json({id:"license",status:"granted",benefit_id:"benefit",...fields});
};
for (const fields of [{status:"expired"},{status:"disabled"},{status:"refunded"},{refunded:true},
  {expires_at:"2000-01-01"},{benefit_id:"wrong"},{organization_id:"wrong"}])
  assert.equal((await exchange(mock(fields))).status,403);
assert.equal((await exchange(()=>new Response(null,{status:503}))).status,502);
assert.equal((await exchange(()=>{throw Error()})).status,502);
const {api_key} = await (await exchange(mock({}))).json();
assert.match(api_key,/^byb_live_/);
assert.ok(env.DB.lookup(await hash(api_key)));
assert.ok(!JSON.stringify([...env.DB.accounts.values()]).includes(api_key));
assert.equal((await exchange(mock({status:"active"}))).status,200);
assert.equal(env.DB.lookup(await hash(api_key)),undefined);
console.log("Polar passed. Mock validation, rejection, upstream failures, hashed storage and rotation.");
