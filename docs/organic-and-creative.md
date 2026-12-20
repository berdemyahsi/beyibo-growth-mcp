# Creative Wedges, Reviews & ASO Audits

Run evidence-bound creative research, low-star review clustering, and store metadata audits locally without uploading raw reviews or unreleased listing copy.

## `score_ad_wedges`

Clusters public Meta Ad Library or Google Ads Transparency Center observations by creative angle, hook pattern, CTA, format, and active-day longevity.

- **Inputs:** `ads` array with `advertiser` and `copy`, plus optional `hook`, `cta`, `format`, and `daysActive`.
- **Evidence discipline:** Similar copy groups reference 1-based ad positions. Longevity indicates sustained delivery, not proven ROAS; validate winning openers with controlled A/B tests holding audience and proof sequence constant.

Browser tools: [Meta & Google Ad Hook Wedge Scorer](https://beyibo.com/tools/meta-ad-hook-wedge-scorer/) · [App Ad Creative Brief Generator](https://beyibo.com/tools/app-creative-brief-generator/) · [Sensor Tower Alternative](https://beyibo.com/alternatives/sensor-tower/).

## `cluster_app_reviews`

Groups 1-star and 2-star App Store and Google Play reviews into ranked product and monetization themes while preserving verbatim customer quotes.

- **Inputs:** `reviews` array with `rating` (`1` or `2`), `body` or `title`, and optional `version` and ISO `date` (`YYYY-MM-DD`).
- **Regression signals:** When `version` and `date` are supplied, clusters concentrated in a recent app release are flagged as possible regressions alongside severity and fix briefs.

Browser tools: [App Review 1-2 Star Complaint Extractor](https://beyibo.com/tools/app-review-complaint-extractor/) · [AppFollow Alternative](https://beyibo.com/alternatives/appfollow/).

## `audit_aso_metadata`

Checks iOS and Android store metadata against platform character and byte limits, flags avoidable cross-field duplication, and reports token density.

- **iOS limits:** Title `30` code points, Subtitle `30` code points, Keywords `100` code points (plus UTF-8 byte count for non-ASCII locales).
- **Android limits:** Title `30`, Short description `80`, Full description `4000` code points.
- **Note:** Keyword density measures repetition in your draft, not storefront search demand. Pair with verified Apple Ads Search Popularity or store console telemetry.

Browser tools: [App Store & Google Play Metadata Counter](https://beyibo.com/tools/app-store-metadata-character-counter/) · [AppTweak Alternative](https://beyibo.com/alternatives/apptweak/).
