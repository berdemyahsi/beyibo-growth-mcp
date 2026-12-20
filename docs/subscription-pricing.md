# Subscription Pricing & Paywall Economics

Model localized App Store and Google Play subscription prices across 42 markets and check paywall payback before spending paid UA traffic.

## `calculate_ppp_pricing`

Uses the bundled PriceParity `2026-12-01` reference snapshot across 42 storefronts (FX per USD, PPP index vs US, and embedded VAT/GST).

- **Price ratio formula:** `ratio = max(arbitrageFloorRatio, 1 + 0.65 * (pppIndex - 1))` (default floor `0.35`, default PPP weight `65%`).
- **Net proceeds formula:** `net = (localGross / (1 + vatRate)) * (1 - storeFeeRate)` where `storeFeePercent` is `15` (Small Business / Year-2+) or `30` (Standard). Embedded VAT/GST is always removed before store commission.
- **Arbitrage floor:** Prevents localized prices from dropping far below 35% of US pricing where cross-region VPN arbitrage and gift-card reselling erode revenue.

See the full open dataset: [2027 App Store & Google Play PPP + VAT Pricing Benchmark (42 Markets)](https://beyibo.com/research/app-store-ppp-vat-benchmark-2027/) and [42 Country Pricing Calculators](https://beyibo.com/pricing/).

## `calculate_paywall_unit_economics`

Calculates D0, D30, and D365 net LTV per payer and per install, payer CAC, D365 LTV/CAC, payback month, and break-even CPI / cost per trial.

- **Inputs:** `cpi`, `installToTrialRate` (`0..1`), `trialToPaidRate` (`0..1`), pre-tax monthly `price`, and either `monthlyRetentionRate` (geometric renewals) or fixed `periods`. Optional `storeFeePercent` (`15` or `30`) and `refundRate`.
- **Charge schedule:** First charge lands on D0; D30 includes up to 1 renewal; D365 includes up to 12 renewals.
- **Break-even ceilings:** `breakEvenCpt = d365PayerLtv * trialToPaidRate` and `breakEvenCpi = breakEvenCpt * installToTrialRate`.

Browser tools: [App Paywall LTV & CAC Calculator](https://beyibo.com/tools/app-paywall-ltv-cac-calculator/) · [App Store Intro Offer Break-Even Calculator](https://beyibo.com/tools/app-store-intro-offer-calculator/) · [App Store & Google Play Net Proceeds Calculator](https://beyibo.com/tools/app-store-proceeds-fee-calculator/).
