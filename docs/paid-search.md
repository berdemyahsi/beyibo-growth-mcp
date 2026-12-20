# Paid Search: Apple Ads & Google Ads

Use one currency and a closed attribution window before exporting CSV reports. Pass raw UTF-8 CSV text in `csvText`, or pass `{"useSample": true}` to inspect the output structure offline.

## `analyze_apple_ads_bids`

Computes break-even Max CPT bid ladders, flags zero-trial spend bleeders, protects brand terms, and prepares an Apple Ads bulk UPDATE CSV.

- **Required columns:** `Keyword`, `Spend`, and `Trials` or `Conversions` (`Installs` can substitute with an explicit warning). Add `Taps` and `Max CPT Bid` for bid recommendations, plus `Search Term` for negative keyword candidates.
- **Upload-ready bulk edits:** Include `Keyword ID`, `Campaign ID`, `Ad Group ID`, and `Match Type` so exported UPDATE rows map cleanly to the Apple Ads bulk template. Inspect `uploadReady` and warnings before importing.
- **Guardrails:** `targetCpt` caps the tap bid; `targetCpa` (default `7`) scales conversion thresholds; `brandTerms` keeps branded queries out of negative lists; Search Match rows remain read-only because Search Match has no editable keyword bid.

Browser tools: [Apple Ads Max CPT Bid Calculator](https://beyibo.com/tools/apple-ads-cpt-bid-calculator/) · [Apple Ads TTR & CR Funnel Calculator](https://beyibo.com/tools/apple-ads-ttr-cr-funnel-calculator/) · [Apple Ads Bid Tool Alternatives](https://beyibo.com/alternatives/apple-ads-bid-tools/).

## `find_search_term_waste`

Groups Google Ads search terms into recurring 1-3 word phrases and exact terms, calculates deduplicated `recoverableWaste`, and builds Google Ads Editor negative keyword CSVs.

- **Required columns:** `Search term`, `Cost`, and `Conversions`. Include `Campaign` and `Ad group` to scope negative keywords accurately.
- **Deduplication:** Individual n-gram totals overlap across multi-word queries. Always report `recoverableWaste` (counted once per original row) rather than summing phrase rows.
- **Protection rules:** Converting terms and queries matching `brandTerms` are excluded from automatic negative lists even if they exceed the `1.5x` account-average CPA ceiling.

Browser tool: [Google Ads Negative Keyword N-Gram Finder](https://beyibo.com/tools/google-ads-negative-keyword-ngram-finder/).
