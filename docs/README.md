# Beyibo Growth MCP

`beyibo-growth-mcp` is a zero-dependency, MIT-licensed local stdio Model Context Protocol (MCP) server for mobile app growth teams. It exposes seven deterministic analytical engines plus `send_feedback` for agent self-reporting, with zero external API keys or cloud uploads required.

- **Homepage & browser calculators:** [beyibo.com/tools/](https://beyibo.com/tools/)
- **MCP setup & JSON schemas:** [beyibo.com/mcp/](https://beyibo.com/mcp/)
- **2027 42-market PPP + VAT pricing benchmark:** [beyibo.com/research/app-store-ppp-vat-benchmark-2027/](https://beyibo.com/research/app-store-ppp-vat-benchmark-2027/)
- **Chrome side-panel extension:** [Beyibo Growth Studio on Chrome Web Store](https://chromewebstore.google.com/detail/beyibo-growth-studio-%E2%80%94-5/efdkigkoeoohpkhnahnbfdcdcdccijcp)
- **Source code:** [github.com/berdemyahsi/beyibo-growth-mcp](https://github.com/berdemyahsi/beyibo-growth-mcp)

## Quick install

### Claude Desktop, Cursor, and Windsurf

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

### Claude Code

```sh
claude mcp add --transport stdio beyibo-growth -- npx -y github:berdemyahsi/beyibo-growth-mcp
```

### Codex

```sh
codex mcp add beyibo-growth -- npx -y github:berdemyahsi/beyibo-growth-mcp
```

### Gemini CLI

```sh
gemini extensions install https://github.com/berdemyahsi/beyibo-growth-mcp
```

## Tools overview

| Tool | Purpose | Interactive web companion |
| --- | --- | --- |
| `analyze_apple_ads_bids` | Ranked PAUSE, CUT, RAISE, HOLD bid ladders and Apple bulk UPDATE CSV | [Apple Ads CPT Bid Calculator](https://beyibo.com/tools/apple-ads-cpt-bid-calculator/) |
| `find_search_term_waste` | Deduplicated 1-3 word n-gram waste and Google Ads Editor negatives CSV | [Google Ads N-Gram Waste Finder](https://beyibo.com/tools/google-ads-negative-keyword-ngram-finder/) |
| `calculate_ppp_pricing` | 42-market localized PPP pricing, VAT removal, 15% vs 30% net proceeds | [42-Market PPP Pricing Calculator](https://beyibo.com/tools/app-ppp-pricing-calculator/) |
| `score_ad_wedges` | Hook, CTA, format, longevity clustering and creative test briefs | [Ad Hook Wedge Scorer](https://beyibo.com/tools/meta-ad-hook-wedge-scorer/) |
| `cluster_app_reviews` | 1-2 star complaint themes with verbatim quotes and release spike flags | [App Review Complaint Extractor](https://beyibo.com/tools/app-review-complaint-extractor/) |
| `audit_aso_metadata` | iOS 30/30/100 and Android 30/80/4000 length, UTF-8 byte, overlap checks | [ASO Metadata Counter](https://beyibo.com/tools/app-store-metadata-character-counter/) |
| `calculate_paywall_unit_economics` | D0/D30/D365 LTV, payer CAC, payback month and break-even CPI/CPT | [Paywall LTV & CAC Calculator](https://beyibo.com/tools/app-paywall-ltv-cac-calculator/) |
| `send_feedback` | Structured agent feedback traced to Braintrust Patterns or local NDJSON | [GitHub README](https://github.com/berdemyahsi/beyibo-growth-mcp) |
