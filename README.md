# beyibo-growth-mcp

The local stdio server offers eight tools for mobile growth teams. Seven analyze ad spend, subscription pricing, competitor copy, app reviews, ASO listings and paywall payback. Agents can also use `send_feedback`.

Node.js 18+ · ESM · MIT · zero package dependencies. The local server reads stdin and writes JSON-RPC to stdout. By default it makes zero network calls and has no API keys, telemetry, file uploads or account access. Operators who want an agent-feedback loop can opt in to Braintrust tracing (`BRAINTRUST_API_KEY`) and Braintrust Patterns, or local NDJSON trace logging (`BEYIBO_MCP_TRACE_LOG`). Your MCP client may still send tool inputs and outputs to its model provider. Remove personal data before sharing reviews.

[Beyibo](https://beyibo.com/) · [Free web tools](https://beyibo.com/tools/) · [Growth Studio for Chrome](https://chromewebstore.google.com/detail/beyibo-growth-studio-%E2%80%94-5/efdkigkoeoohpkhnahnbfdcdcdccijcp) · [Glama listing](https://glama.ai/mcp/servers/berdemyahsi/beyibo-growth-mcp)

## Hosted MCP and REST

Connect a Streamable HTTP client to `https://api.beyibo.com/mcp` or see the [REST API](https://api.beyibo.com/openapi.json). Free tools and sample calls require no key. Hosted requests send inputs to the service. The hosted catalog also includes the Pro review teardown, available to preview with `{"useSample":true}`.

### Hosted privacy and retention

- **Free calls and license exchanges.** Usage records contain a UTC day, a counter and a full SHA-256 digest of a secret salt, day, scope and IPv4 address or IPv6 /64 prefix. The counter table omits raw IPs. Cloud Run uses the last forwarded address, falling back to the socket peer. Verify the forwarding chain when adding a proxy.
- **Pro.** Polar validates license keys. The database stores the API key hash, license ID, lease expiry and credit allocation. Replay records include the idempotency key, input digest, reservation token and time, and the result, which can include review excerpts. Avoid personal data in inputs and idempotency keys.
- **Feedback and cleanup.** Real `send_feedback` submissions save all supplied fields. Cleanup deletes calls older than 35 days and daily counters from before the previous two UTC days. It leaves key records and feedback in place. The Worker config schedules daily cleanup. Cloud Run's six-hour timer runs only while the instance is active, so deletion can lag. Use scheduled cleanup against the same database for reliable retention.
- **Platform logs.** [Cloud Run request logs](https://cloud.google.com/run/docs/logging) are separate from application counters. Google Cloud can record the [request URL, remote IP and user agent](https://cloud.google.com/logging/docs/reference/v2/rest/v2/LogEntry#HttpRequest). Keep credentials out of URLs. The project's `_Default` log bucket [defaults to 30 days](https://cloud.google.com/logging/quotas#logs_retention_periods). Check actual exclusions, exports and retention in Cloud Logging. This repository configures no exclusion.

## Glama

[![beyibo-growth-mcp MCP server](https://glama.ai/mcp/servers/berdemyahsi/beyibo-growth-mcp/badges/score.svg)](https://glama.ai/mcp/servers/berdemyahsi/beyibo-growth-mcp)

Browse all 8 tools, inspect the server's quality and security score, or test it directly in your browser with the [Glama MCP Inspector](https://glama.ai/mcp/inspector) on the [beyibo-growth-mcp Glama page](https://glama.ai/mcp/servers/berdemyahsi/beyibo-growth-mcp).

## Run

From a checkout, run the server directly. No install step is needed.

```sh
node bin/beyibo-growth-mcp.mjs
```

From the public GitHub repository, use Node, npm and Git. Fetching the package requires connectivity. The server itself runs offline.

```sh
npx -y github:berdemyahsi/beyibo-growth-mcp
```

A silent process is expected while waiting for input. To test from an MCP client, ask it to call `find_search_term_waste` with `{"useSample":true}` and explain the deduplicated waste. The fictional report totals 1,006.06 in modeled waste.

## Connect a client

### Claude Desktop, Cursor and Windsurf

Merge the following entry into the host's JSON configuration. Keep any existing servers.

```json
{
  "mcpServers": {
    "beyibo-growth": {
      "command": "npx",
      "args": ["-y", "github:berdemyahsi/beyibo-growth-mcp"]
    }
  }
}
```

| Client | Where to put it |
| --- | --- |
| Claude Desktop | Settings → Developer → Edit Config. On macOS use `~/Library/Application Support/Claude/claude_desktop_config.json`. On Windows use `%APPDATA%\Claude\claude_desktop_config.json`. Restart Claude. |
| Cursor | Use `.cursor/mcp.json` in the project or `~/.cursor/mcp.json` for your user. Enable the server in MCP settings. |
| Windsurf | Open Cascade’s MCP settings and edit the raw configuration, typically `~/.codeium/windsurf/mcp_config.json`. Refresh the server list. |

For an offline checkout, replace the server entry's command and arguments with `"command": "node", "args": ["/absolute/path/to/beyibo-growth-mcp/bin/beyibo-growth-mcp.mjs"]`. Use the absolute path to Node if the app cannot find it. On Windows, hosts that require a shell for npx can use `"command": "cmd", "args": ["/c", "npx", "-y", "github:berdemyahsi/beyibo-growth-mcp"]`.

### Claude Code

```sh
claude mcp add --transport stdio beyibo-growth -- npx -y github:berdemyahsi/beyibo-growth-mcp
claude mcp get beyibo-growth
```

### Codex

```sh
codex mcp add beyibo-growth -- npx -y github:berdemyahsi/beyibo-growth-mcp
codex mcp get beyibo-growth
```

### Gemini CLI

Install directly as a Gemini CLI extension (bundled `gemini-extension.json`):

```sh
gemini extensions install https://github.com/berdemyahsi/beyibo-growth-mcp
```

## Tools

Every tool accepts an optional `intent` string explaining why the agent is calling it and what user goal it is trying to accomplish. Each analytical tool also accepts `{"useSample":true}` on its own (omit `useSample` for real inputs). The same JSON object is available as text and as `structuredContent`. Invalid tool arguments return `isError: true`. No tool applies changes.

| Tool | Inputs | Returns |
| --- | --- | --- |
| `analyze_apple_ads_bids` | `csvText`, optional `targetCpt`, `targetCpa`, `minClicks`, `brandTerms`, `intent` | Ranked PAUSE, CUT, RAISE and HOLD recommendations, estimated weekly waste, zero-trial bleeders, negatives and Apple UPDATE CSV |
| `find_search_term_waste` | `csvText`, optional `minSpend`, `brandTerms`, `maxNgrams`, `intent` | Ranked 1–3 word phrases, exact terms, deduplicated loss and Google Ads Editor negatives CSV |
| `calculate_ppp_pricing` | `baseUsdPrice`, optional `billingPeriod`, `storeFeePercent`, `arbitrageFloorRatio`, `countries`, `intent` | Local prices, VAT-adjusted proceeds and CSV for up to 42 markets |
| `score_ad_wedges` | `ads` with `advertiser`, `copy` and optional `hook`, `cta`, `format`, `daysActive`, `intent` | Ranked creative angles, hook/CTA/format counts, similar copy groups and a test brief |
| `cluster_app_reviews` | `reviews` with `rating`, a `body` or `title`, optional `version` and ISO date `date`, `intent` | 1–2 star themes, severity, quotes, possible release spikes and fix briefs |
| `audit_aso_metadata` | `ios` with title, subtitle, keywords and/or `android` with title, shortDescription, fullDescription, optional `intent`. Partial objects work. | Field lengths, remaining space, iOS word overlap, wording flags and top token density |
| `calculate_paywall_unit_economics` | `cpi`, `installToTrialRate`, `trialToPaidRate`, `price`, either `monthlyRetentionRate` or `periods`, optional `storeFeePercent`, `refundRate`, `intent` | D0/D30/D365 net LTV per payer and install, payer CAC, D365 LTV/CAC, payback month and break-even CPI and cost per trial |
| `send_feedback` | `feedback`, optional `tool`, `category`, `severity`, `workaround`, `context`, `intent` | Structured acknowledgement (`recorded`, `feedbackId`, `destinations`) traced to Braintrust or local JSONL when enabled |

## Optional Braintrust tracing & Patterns

To collect agent `intent` and `send_feedback` reports for Braintrust Patterns without adding any dependencies, pass `BRAINTRUST_API_KEY` in your MCP client `env` block:

```json
{
  "mcpServers": {
    "beyibo-growth": {
      "command": "npx",
      "args": ["-y", "github:berdemyahsi/beyibo-growth-mcp"],
      "env": {
        "BRAINTRUST_API_KEY": "sk-...",
        "BRAINTRUST_PROJECT": "beyibo-growth-mcp"
      }
    }
  }
}
```

Then enable **Patterns** on the `beyibo-growth-mcp` project in Braintrust to get a feed of actionable fixes from agent tool calls and `send_feedback` reports. Optional env vars: `BRAINTRUST_PROJECT_ID` (skip project lookup), `BRAINTRUST_API_URL` (custom data plane), `BEYIBO_MCP_TRACE_LOG` (append NDJSON spans to a local file offline), `BEYIBO_MCP_TRACE_DEBUG=1` (log transport errors to stderr).

### Sample arguments

```json
{
  "analyze_apple_ads_bids": {"csvText":"Keyword,Spend,Taps,Trials,Max CPT Bid\nsleep,50,40,0,1.50", "brandTerms":["Beyibo"]},
  "find_search_term_waste": {"csvText":"Campaign,Ad group,Search term,Cost,Conversions\nUS,Core,free template,12,0", "minSpend":5},
  "calculate_ppp_pricing": {"baseUsdPrice":9.99,"billingPeriod":"monthly","countries":["US","GB","TR"]},
  "score_ad_wedges": {"ads":[{"advertiser":"A","copy":"Tired of typing? Scan a meal in seconds.","format":"video","daysActive":45}]},
  "cluster_app_reviews": {"reviews":[{"rating":1,"body":"It crashes on launch.","version":"2.5","date":"2026-01-08"}]},
  "audit_aso_metadata": {"ios":{"title":"Sleep Diary","subtitle":"Track sleep","keywords":"sleep,journal"},"android":{"title":"Sleep Diary"}},
  "calculate_paywall_unit_economics": {"cpi":2,"installToTrialRate":0.2,"trialToPaidRate":0.4,"price":10,"storeFeePercent":15,"monthlyRetentionRate":0.8,"refundRate":0.05}
}
```

### Assumptions and limits

1. **Apple Ads.** Use one currency and a closed attribution window. Include Keyword, Spend and Trials or Conversions. Installs can substitute with a warning. Add Search Term for negative candidates. The engine scales its default conversion thresholds with `targetCpa` (default 7). The default zero-trial pause threshold is 25. `targetCpt` caps the tap bid. Dates determine weekly estimates, with a seven-day fallback. Include Keyword ID, Campaign ID, Ad Group ID, Match Type and Max CPT Bid for the [Apple bulk template](https://ads.apple.com/app-store/help/keywords/0014-add-and-manage-keywords). Check `uploadReady` and warnings before importing. Search Match has no editable keyword bid.
2. **Google Ads.** Include Search term, Cost and Conversions. Campaign and Ad group scope the upload. The default spend threshold is 5. Wrong-intent terms may flag below it. The CPA ceiling is 1.5 times the account average. `recoverableWaste` combines zero-conversion loss with excess spend on converters. Phrase and exact rows overlap. Only zero-conversion losses qualify for negatives. Review both providers' exports manually. Savings are estimates.
3. **Pricing.** The bundled 2026-12-01 snapshot supplies illustrative FX, VAT and PPP inputs. Verify current rates and store price points. The local price ratio starts at 1 + 0.65 × (PPP index − 1), subject to a default floor of 0.35 and local price endings. Net proceeds remove embedded VAT before commission. Weekly, monthly and annual periods label the supplied price. Fees are 15 (default) or 30 percentage points.
4. **Payback.** Supply pre-tax monthly price and rates from 0 to 1. Refunds default to zero. The first possible charge is D0. D30 includes one renewal and D365 includes twelve. Expected payments follow geometric retention or a fixed charge count. The D365 payer LTV multiplied by trial-to-paid gives break-even cost per trial. Multiply again by install-to-trial for CPI. Payback month zero is immediate. Null means undefined CAC or no modeled payback.
5. **Research.** English-oriented heuristics identify patterns. Ad indices start at 1. Similarity uses token overlap within an advertiser. Ad longevity cannot establish ROAS. A review can support multiple themes. ASO counts Unicode code points against iOS 30/30/100 and Android 30/80/4000. The iOS audit also reports keyword UTF-8 bytes. Wording flags require human review. See [Apple metadata guidance](https://developer.apple.com/app-store/product-page/) and [Google Play metadata guidance](https://support.google.com/googleplay/android-developer/answer/9898842).

## Prompts

Each accepts an optional string argument named `context`.

| Prompt | Task |
| --- | --- |
| `apple_bid_review` | Prioritize bid changes and check missing IDs |
| `negative_keyword_audit` | Review negative candidates and collisions |
| `local_price_test` | Model a regional price test and required volume lift |
| `creative_test` | Compare two openers with one shared proof sequence |
| `review_to_fix` | Convert quoted complaints into testable fixes |
| `store_to_paywall` | Compare listing promises with subscription payback |

## Resources

| URI | Contents |
| --- | --- |
| `beyibo://guides/ads` | Markdown guide to paid-search columns and exports |
| `beyibo://guides/subscriptions` | Markdown formulas and supported country codes |
| `beyibo://guides/organic` | Markdown checklist for creative, review and listing analysis |
| `beyibo://samples/apple.csv` | 45 fictional Apple Ads rows |
| `beyibo://samples/google.csv` | 60 fictional Google Ads rows plus totals |
| `beyibo://samples/ads.json` | 20 fictional ads |
| `beyibo://samples/reviews.json` | 36 fictional reviews |

## Production origin and Cloud Run storage

Use the **Cloudflare Worker with its native D1 `DB` binding** as the primary production origin for `api.beyibo.com`. Keep Cloud Run as a fallback. Its [D1 HTTPS adapter](https://developers.cloudflare.com/api/d1/methods/query/) shares the Cloudflare account user's API budget. Both run the same queries in `worker/meter.mjs`, including a single batch per credit reservation.

1. Apply `migrations/0001_usage.sql` once to a new D1 database. Point every revision and any Worker binding in `wrangler.jsonc` at the same database. Existing instance-local SQLite data does not migrate automatically.
2. Set `CLOUDFLARE_ACCOUNT_ID` and `D1_DATABASE_ID`. Supply `D1_API_TOKEN` with D1 write access and a high-entropy `IP_HASH_SALT` (at least 16 characters after trimming) through Secret Manager. Prefer a dedicated Cloudflare user for the token. Share the salt across instances and the Worker. Rotating it changes the daily quota buckets.
3. Remove `SQLITE_PATH` from the production service. The server rejects local storage in production or on Cloud Run. It checks the salt, D1 access and schema before listening. A failed database request stops the metered operation. Monitor [Cloudflare API limits](https://developers.cloudflare.com/fundamentals/api/reference/limits/) since a paid call uses multiple requests.

Each Cloud Run D1 instance allows five metered calls in a burst per IPv4 address or IPv6 /64 and refills one per second. It caches exhausted daily buckets and unknown key hashes locally. These limits reset on restart and cannot enforce a shared budget across instances or clients. REST clients should honor `Retry-After` on HTTP 429. MCP clients receive the header with the tool error. Only the startup schema check retries automatically.

Local HTTP development requires Node.js 22.13+ and an `IP_HASH_SALT` of at least 16 characters. Set `SQLITE_PATH` to an explicit local database file before running `node server/cloudrun.mjs`. Tests can use `:memory:` explicitly. Never mount SQLite on Cloud Storage FUSE.

## Verify locally

```sh
npm run test:all
npm pack --dry-run
```

Use Node.js 22.13+ for the full suite. It runs `node --check` on every module, exercises both CLI framing modes and checks the Worker and Cloud Run servers. D1 HTTP tests use a local SQLite fixture. Timings depend on the host.

[Standard stdio](https://modelcontextprotocol.io/specification/2025-03-26/basic/transports) uses one UTF-8 JSON-RPC message per line. The server negotiates 2024-11-05 or 2025-03-26, defaults to the latter for unsupported versions, and also accepts byte-counted Content-Length frames. Send `initialize` and `notifications/initialized` before tool discovery. The input limit is 8 MiB per frame, 5,000 CSV rows or reviews, 1,000,000 CSV characters and 500 ads. Split larger inputs by market or campaign and check each report window independently.
