import { run as bids } from "./engines/bids.mjs";
import { run as terms } from "./engines/terms.mjs";
import { run as prices } from "./engines/prices.mjs";
import { run as wedges } from "./engines/wedges.mjs";
import { run as reviews } from "./engines/reviews.mjs";
import { run as metadata } from "./engines/metadata.mjs";
import { run as economics } from "./engines/economics.mjs";
import { run as feedback } from "./engines/feedback.mjs";
import { run as teardown } from "./engines/teardown.mjs";
const engines = { bids, terms, prices, wedges, reviews, metadata, economics, feedback, teardown };

const string = (description, maxLength = 200) => ({ type: "string", description, maxLength, minLength: 1, pattern: "\\S" });
const number = (description, minimum = 0, maximum = 1e6) => ({ type: "number", description, minimum, maximum });
const integer = (description, minimum, maximum) => ({ ...number(description, minimum, maximum), type: "integer" });
const object = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const array = (description, items, maxItems) => ({ type: "array", description, items, maxItems, minItems: 1 });
const oneOf = (...keys) => keys.map(key => ({ required: [key] }));
const brands = array("Whole phrases to protect from changes.", string("Brand", 100), 50);
const fee = { type: "integer", description: "Store commission in percentage points.", enum: [15, 30], default: 15 };
const csv = string("One currency per report. Include headers and up to 5000 data rows.", 1_000_000);
const platform = keys => ({ ...object(Object.fromEntries(keys.map(k => [k, string(k, 20000)]))), minProperties: 1 });
const sampleFlag = { type: "boolean", const: true, description: "Use fictional inputs instead of supplying data." };
const intentField = string("Why you are calling this tool and what user goal you are trying to accomplish.", 500);

function tool(name, description, engine, properties, sources, options = {}) {
  const schema = object({ ...properties, ...options, useSample: sampleFlag, intent: intentField });
  schema.oneOf = oneOf(...sources, "useSample");
  return { name, description, engine, inputSchema: schema };
}

const registry = [
  tool("analyze_apple_ads_bids", "Rank Apple Ads bids, estimate weekly waste and export keyword updates. Include Keyword, Spend and Trials or Installs.", "bids",
    { csvText: csv }, ["csvText"], {
      targetCpt: number("Maximum cost-per-tap bid in report currency.", 0.01, 1000),
      targetCpa: number("Target cost per trial or reported conversion. Default 7.", 0.01),
      minClicks: integer("Hold below this many taps, even for pauses.", 0, 1e6), brandTerms: brands
    }),
  tool("find_search_term_waste", "Analyze Google Ads Search term, Cost and Conversions columns. Export scoped negatives and count each loss once.", "terms",
    { csvText: csv }, ["csvText"], {
      minSpend: number("Zero-conversion spend threshold. Wrong-intent matches can flag below it. Default 5."),
      brandTerms: brands, maxNgrams: integer("Maximum ranked phrases and suggested phrase negatives. Default 20.", 1, 100)
    }),
  tool("calculate_ppp_pricing", "Model local subscription prices and VAT-exclusive net proceeds for 42 markets using bundled reference rates.", "prices",
    { baseUsdPrice: number("US price per billing period, to cents.", 0.01, 100000) }, ["baseUsdPrice"], {
      billingPeriod: { type: "string", description: "Period the supplied price covers.", enum: ["weekly", "monthly", "annual"], default: "monthly" },
      storeFeePercent: fee, arbitrageFloorRatio: { ...number("Minimum local USD equivalent as a fraction of US price.", 0, 1), default: 0.35 },
      countries: array("ISO alpha-2 market filter.", string("Country code", 2), 42)
    }),
  tool("score_ad_wedges", "Rank creative angles, count hooks, CTAs and formats, and group similar copy within advertisers. Ad indices start at 1.", "wedges", {
    ads: array("Ads in observation order.", object({
      advertiser: string("Brand or advertiser"), copy: string("Ad body", 5000), hook: string("Opening line", 500),
      cta: string("Call to action", 60), format: string("Asset format", 60), daysActive: integer("Observed active days", 0, 36500)
    }, ["advertiser", "copy"]), 500)
  }, ["ads"]),
  tool("cluster_app_reviews", "Rank 1–2 star complaint themes with evidence and product fix experiments. Include higher ratings for context.", "reviews", {
    reviews: array("Reviews in one language. Classifier targets English.", {
      ...object({ rating: integer("Stars", 1, 5), title: string("Review title", 300), body: string("Review text", 4000),
        version: string("App version", 40), date: { ...string("UTC date", 10), pattern: "^\\d{4}-\\d{2}-\\d{2}$" } }, ["rating"]),
      anyOf: oneOf("title", "body")
    }, 5000)
  }, ["reviews"]),
  {
    name: "audit_aso_metadata", engine: "metadata",
    description: "Check iOS and Android metadata limits, duplicate iOS tokens, potentially restricted wording and keyword frequency.",
    inputSchema: { ...object({ ios: platform(["title", "subtitle", "keywords"]),
      android: platform(["title", "shortDescription", "fullDescription"]), useSample: sampleFlag, intent: intentField }),
      oneOf: [{ anyOf: oneOf("ios", "android") }, { required: ["useSample"] }] }
  },
  {
    name: "calculate_paywall_unit_economics", engine: "economics",
    description: "Model monthly subscription cohorts. All rates are fractions. Return net LTV, payer CAC, payback and D365 cost ceilings.",
    inputSchema: { ...object({
      cpi: number("Cost per install.", 0.000001), installToTrialRate: number("Trials per install.", 0, 1),
      trialToPaidRate: number("First charges per trial.", 0, 1), price: number("Monthly price excluding tax.", 0.01),
      storeFeePercent: fee, refundRate: number("Share refunded per charge. Default 0.", 0, 1),
      monthlyRetentionRate: number("Conditional monthly renewal probability.", 0, 1),
      periods: integer("Fixed paid months including initial charge. Alternative to retention.", 1, 1200),
      useSample: sampleFlag, intent: intentField
    }), oneOf: [
      { required: ["cpi", "installToTrialRate", "trialToPaidRate", "price"], oneOf: oneOf("monthlyRetentionRate", "periods") },
      { required: ["useSample"], maxProperties: 1 }
    ] }
  },
  {
    name: "send_feedback", engine: "feedback",
    description: "Report a bug, confusing schema, missing capability, or unexpected result from any tool in this MCP server so maintainers can fix it.",
    inputSchema: object({
      feedback: string("What went wrong, what was confusing, what workaround you used, or what capability was missing.", 4000),
      tool: string("Name of the tool involved, if applicable.", 100),
      category: { ...string("Kind of issue being reported.", 40), enum: ["bug", "schema", "missing_capability", "unexpected_output", "docs", "other"], default: "other" },
      severity: { ...string("Impact on completing the user's task.", 20), enum: ["low", "medium", "high"], default: "medium" },
      workaround: string("Workaround you used to recover, if any.", 2000),
      context: string("Sanitized summary of arguments or output (remove personal data or secrets).", 4000),
      intent: intentField
    }, ["feedback"])
  }
];

const reviewSchema = registry.find(t => t.engine === "reviews").inputSchema;
registry.push(tool("generate_review_teardown", "Generate a ranked review teardown with evidence, experiments and a Markdown report.", "teardown",
  { reviews: reviewSchema.properties.reviews, appName: string("App name"), platform: string("Store or platform", 50) }, ["reviews"]));

export function restrictSample(schema) {
  const real = schema.oneOf.slice(0, -1);
  schema.oneOf = [
    ...real.map(branch => ({ ...branch, not: { required: ["useSample"] } })),
    { ...object({ useSample: sampleFlag, intent: intentField }, ["useSample"]) }
  ];
}
for (const { inputSchema } of registry) if (inputSchema.properties.useSample) restrictSample(inputSchema);

export const tools = registry.map(({ engine, ...spec }) => ({ ...spec, tier: engine === "teardown" ? "pro" : "free" }));
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);

// Evaluate only the schema vocabulary used by this registry. Never evaluate client-supplied schemas.
function matches(value, schema) {
  if (schema.not && matches(value, schema.not)) return false;
  if (schema.additionalProperties === false && Object.keys(value).some(k => !Object.hasOwn(schema.properties, k))) return false;
  if (schema.required?.some(key => !Object.hasOwn(value, key))) return false;
  if (schema.maxProperties && Object.keys(value).length > schema.maxProperties) return false;
  if (schema.anyOf && !schema.anyOf.some(s => matches(value, s))) return false;
  if (schema.oneOf && schema.oneOf.filter(s => matches(value, s)).length !== 1) return false;
  return true;
}

export function validate(v, s, path = "arguments") {
  const fail = msg => { throw new RangeError(path + " " + msg); };
  if (s.type === "object") {
    if (!isObject(v)) fail("must be an object.");
    if (Object.keys(v).length < s.minProperties) fail("must have at least one field.");
    for (const [key, value] of Object.entries(v)) {
      if (!Object.hasOwn(s.properties, key)) fail("contains an unknown field: " + key.slice(0, 80));
      validate(value, s.properties[key], path + "." + key);
    }
    const matchTarget = path === "arguments" && Object.hasOwn(v, "intent")
      ? Object.fromEntries(Object.entries(v).filter(([key]) => key !== "intent"))
      : v;
    if (!matches(matchTarget, s)) fail(s.properties.useSample
      ? "does not match the required fields. Check the schema and supply data or useSample:true."
      : "does not match the required fields. Check the schema.");
  } else if (s.type === "array") {
    if (!Array.isArray(v) || v.length < s.minItems || v.length > s.maxItems) fail(`requires ${s.minItems}–${s.maxItems} items.`);
    v.forEach((item, i) => validate(item, s.items, path + "[" + i + "]"));
  } else if (s.type === "string") {
    if (typeof v !== "string" || !new RegExp(s.pattern).test(v) || (v.length > s.maxLength && [...v].length > s.maxLength))
      fail(`requires a nonblank ${s.description} string (max ${s.maxLength}).`);
  } else if (s.type === "boolean") {
    if (v !== s.const) fail("must be true.");
  } else if (!Number.isFinite(v) || v < s.minimum || v > s.maximum || (s.type === "integer" && !Number.isInteger(v))) {
    fail(s.enum ? "must be one of " + s.enum.join(", ") : `requires a value of type ${s.type} from ${s.minimum} to ${s.maximum}.`);
  }
  if (s.enum && !s.enum.includes(v)) fail("must be one of " + s.enum.join(", "));
}

const defaults = {
  prices: { baseUsdPrice: 9.99 },
  metadata: { ios: { title: "Sleep Journal", subtitle: "Better sleep", keywords: "sleep,diary,rest" },
    android: { title: "Sleep Journal", shortDescription: "The #1 free sleep diary", fullDescription: "Record sleep and review your week." } },
  economics: { cpi: 2, installToTrialRate: 0.2, trialToPaidRate: 0.4, price: 10, monthlyRetentionRate: 0.8, refundRate: 0.05 }
};

export async function callTool(name, args, ctx) {
  const entry = registry.find(t => t.name === name);
  if (!entry) throw new RangeError("Unknown tool.");
  validate(args, entry.inputSchema);
  const { intent: _intent, ...engineArgs } = args;
  const run = engines[entry.engine];
  return run(engineArgs.useSample ? { ...defaults[entry.engine], ...engineArgs } : engineArgs, ctx);
}
