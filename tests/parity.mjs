import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { tools, callTool } from "../src/tools.mjs";
import { callTool as dispatch } from "../src/dispatch.mjs";
import { catalog } from "../worker/rest.mjs";
import { openapi } from "../worker/openapi.mjs";

const files = ["worker","src/engines"].flatMap(dir => readdirSync(dir).filter(f=>f.endsWith(".mjs")).map(f=>dir+"/"+f));
for (const file of [...files, "src/dispatch.mjs", "src/catalog.mjs"])
  assert.doesNotMatch(readFileSync(file,"utf8"), /node:|\b(?:process|Buffer)\b|import\s*\(\s*[^"'\s]/, file);
for (const invoke of [callTool,dispatch]) {
  await assert.rejects(invoke("analyze_apple_ads_bids",{useSample:true,minClicks:1}),RangeError);
  await assert.rejects(invoke("calculate_paywall_unit_economics",{useSample:true,cpi:1,price:1,
    installToTrialRate:0.2,trialToPaidRate:0.5,periods:1}),RangeError);
}
assert.deepEqual(openapi().servers,[{url:"https://api.beyibo.com"}]);
assert.equal(tools.length, 8);
assert.deepEqual(catalog.filter(t=>t.tier==="free").map(t=>t.name), tools.map(t=>t.name));
for (const {name} of tools.slice(0,7)) {
  const args = { useSample: true };
  assert.deepEqual(await dispatch(name,args), await callTool(name,args));
}
assert.deepEqual(openapi(), JSON.parse(readFileSync("docs/openapi.json","utf8")));
console.log("Parity passed. Eight stdio tools, seven matching samples, OpenAPI current, zero Node imports or globals in Worker graph.");
