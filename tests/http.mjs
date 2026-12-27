import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import worker from "../worker/index.mjs";
import { MemoryMeter, hash } from "../worker/meter.mjs";
globalThis.crypto ??= webcrypto;
const env = { DB: new MemoryMeter() };
const req = (path, body, headers={}, method=body ? "POST":"GET") => worker.fetch(new Request("https://test"+path,{
  method, headers:{"Content-Type":"application/json",...headers},body:JSON.stringify(body)
}),env);
const rpc = async (method,params={},headers={}) => (await (await req("/mcp",{jsonrpc:"2.0",id:1,method,params},headers)).json()).result;
const pro = "generate_review_teardown";
const path = "/v1/tools/"+pro;
assert.equal((await (await req("/health")).json()).service,"beyibo-growth-api");
assert.equal((await (await req("/openapi.json")).json()).openapi,"3.1.0");
assert.equal((await req("/mcp")).status,405);
assert.equal((await req("/mcp",{}, {Origin:"https://evil.test"})).status,403);
const cors = await req("/mcp",undefined,{Origin:"https://beyibo.com"},"OPTIONS");
assert.equal(cors.headers.get("Access-Control-Allow-Origin"),"https://beyibo.com");
for (const protocolVersion of ["2024-11-05","2025-03-26"])
  assert.equal((await rpc("initialize",{protocolVersion})).protocolVersion,protocolVersion);
assert.equal((await req("/mcp",{jsonrpc:"2.0",method:"notifications/initialized"})).status,202);
assert.deepEqual(await rpc("ping"),{});
assert.equal((await rpc("tools/list")).tools.length,9);
assert.ok((await rpc("prompts/list")).prompts.length);
const uri = (await rpc("resources/list")).resources[0].uri;
assert.equal((await rpc("resources/read",{uri})).contents[0].uri,uri);
const catalog = await (await req("/v1/tools")).json();
assert.equal(catalog.length,9);
for (const {name} of catalog) {
  const sample = await req("/v1/tools/"+name,{useSample:true});
  assert.equal(sample.status,200,name);
  assert.equal(sample.headers.get("X-Beyibo-Tier"),"free");
}
const args = {reviews:[{rating:1,body:"It crashes."}]};
const denied = await req(path,args);
assert.equal(denied.status,402);
const hint = await denied.json();
assert.equal(hint.free_alternative,"cluster_app_reviews");
assert.equal(hint.required_tier,"pro");
assert.equal(hint.checkout_url,"https://beyibo.com/mcp/#pro");
assert.equal(hint.sample_hint,"Pass useSample: true to preview output");
const call = (args,h) => rpc("tools/call",{name:pro,arguments:args},h);
const blocked = await call(args);
assert.equal(blocked.isError,true);
assert.deepEqual(blocked.structuredContent,hint);
assert.equal((await call({useSample:true})).structuredContent.qualified,true);
assert.equal((await req(path,{...args,useSample:true})).status,400);
for (const body of [{reviews:Array(201).fill({})},{ads:Array(101).fill({})},
  {csvText:"h\n"+"x\n".repeat(501)},{csvText:"x".repeat(250001)}])
  assert.equal((await req("/v1/tools/cluster_app_reviews",body)).status,413);
const free = "/v1/tools/calculate_ppp_pricing";
for (const salt of [undefined, "", "  ", "x".repeat(15), "  padded  ".padEnd(20)]) {
  env.IP_HASH_SALT = salt;
  assert.equal((await req(free,{baseUsdPrice:5})).status,503);
  assert.equal((await req("/v1/auth/exchange",{license_key:"test"})).status,503);
  assert.equal(env.DB.daily.size,0);
}
env.IP_HASH_SALT = "stable-test-salt";
for (let i=19;i>=0;i--) {
  const response = await req(free,{baseUsdPrice:5});
  assert.equal(response.headers.get("X-Beyibo-Credits-Remaining"),String(i));
}
assert.equal((await req(free,{baseUsdPrice:5})).status,429);
assert.equal((await req(free,{useSample:true})).status,200);
assert.equal((await req(free,{baseUsdPrice:5},{"CF-Connecting-IP":"192.0.2.1"})).status,200);
const key = "byb_live_" + "a".repeat(64);
const auth = {Authorization:"Bearer " + key};
env.DB.issue(await hash(key),"id",Date.now()+60000,1);
assert.equal((await req(path,args,auth)).status,400);
const headers = {...auth,"Idempotency-Key":"key"};
assert.equal((await req(path,{reviews:[]},headers)).status,400);
const out = await req(path,args,headers);
assert.equal(out.headers.get("X-Beyibo-Tier"),"pro");
assert.equal(out.headers.get("X-Beyibo-Credits-Remaining"),"0");
assert.deepEqual((await call({...args,_idempotencyKey:"key"},auth)).structuredContent,await out.json());
assert.equal((await req(path,args,{...auth,"Idempotency-Key":"other"})).status,402);
assert.equal((await req("/unknown")).status,404);
assert.equal((await req("/v1/tools/unknown",{},{"Content-Type":"text/plain"})).status,404);
assert.equal((await req("/health",undefined,{},"HEAD")).status,200);
assert.ok((await rpc("tools/list")).tools.every(t=>!t.inputSchema.oneOf));
const ping = {jsonrpc:"2.0",method:"ping",id:1};
const notification = {jsonrpc:"2.0",method:"notifications/initialized"};
assert.equal((await req("/mcp",[notification])).status,202);
assert.deepEqual(await (await req("/mcp",[notification,ping])).json(),[{jsonrpc:"2.0",id:1,result:{}}]);
for (const batch of [[],[[ping]],Array(21).fill(ping),[{...ping,method:"initialize"}]])
  assert.equal((await (await req("/mcp",batch)).json()).error.code,-32600);
assert.equal((await (await req(path,args,{...auth,"Idempotency-Key":"empty"})).json()).checkout_url,undefined);
assert.equal((await req(path,{intent:"retry",reviews:[{body:"It crashes.",rating:1}]},headers)).status,200);
assert.equal((await req(path,{useSample:true,appName:"private"})).status,400);
const ip = value => ({"CF-Connecting-IP":value});
assert.equal((await req(free,{baseUsdPrice:-1},ip("2001:db8::1"))).status,400);
for (let i=0;i<20;i++) {
  const r = await req(free,{baseUsdPrice:5},ip("2001:0db8:0:0:1::"+i));
  assert.equal(r.headers.get("X-Beyibo-Credits-Remaining"),String(19-i));
}
const limited = await req(free,{baseUsdPrice:5},ip("2001:db8::2"));
assert.equal(limited.status,429);
assert.ok(+limited.headers.get("Retry-After")>0 && +limited.headers.get("Retry-After")<=86400);
for (const address of ["160.79.111.255","153.61.208.0"])
  assert.equal((await req(free,{baseUsdPrice:5},ip(address))).headers.get("X-Beyibo-Credits-Remaining"),"199");
const csvText = 'Keyword,Spend,Trials\n'+'"test\nword",10,1\n'.repeat(500);
assert.equal((await req("/v1/tools/analyze_apple_ads_bids",{csvText},ip("192.0.2.2"))).status,200);
const feedback = "/v1/tools/send_feedback";
assert.equal((await (await req(feedback,{useSample:true})).json()).recorded,false);
assert.equal(env.DB.feedback.size,0);
const saved = await (await req(feedback,{feedback:"example"},ip("192.0.2.3"))).json();
assert.equal(saved.recorded,true);
assert.equal(env.DB.feedback.get(saved.feedbackId).feedback,"example");
const now = Date.now();
const calls = env.DB.calls.get("id");
calls.set("old",{reserved:now-35*86400000-1});
env.DB.daily.set("2000-01-01|old",1);
await worker.scheduled({scheduledTime:now},env,{});
assert.ok(calls.has("key") && !calls.has("old"));
assert.ok(!env.DB.daily.has("2000-01-01|old") && env.DB.daily.size>0);
console.log("HTTP passed. MCP, REST, CORS, discovery, caps, upgrade hints, previews and paid replay.");
