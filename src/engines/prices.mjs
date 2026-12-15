// Adapted from Beyibo Growth Studio / priceparity.
/** Reference snapshot date of fxPerUsd / pppIndex / vatRate. Rates are editable in the app (FX override, elasticity). */
export const MARKETS_AS_OF = "2026-12-01";

export const ZERO_DECIMAL_CURRENCIES = ["JPY", "KRW", "VND", "CLP", "IDR", "HUF"];

// iso, name, tier, currency, symbol, fxPerUsd, pppIndex (US = 1.00), vatRate, charmEnding
const RAW = [
  // Tier 1
  ["US", "United States", 1, "USD", "$", 1, 1.0, 0, ".99"],
  ["GB", "United Kingdom", 1, "GBP", "£", 0.79, 0.92, 0.2, ".99"],
  ["CA", "Canada", 1, "CAD", "CA$", 1.37, 0.93, 0, ".99"],
  ["AU", "Australia", 1, "AUD", "A$", 1.52, 0.88, 0.1, ".99"],
  ["DE", "Germany", 1, "EUR", "€", 0.92, 0.95, 0.19, ".99"],
  ["FR", "France", 1, "EUR", "€", 0.92, 0.93, 0.2, ".99"],
  ["JP", "Japan", 1, "JPY", "¥", 150, 0.68, 0.1, "800"],
  ["KR", "South Korea", 1, "KRW", "₩", 1380, 0.72, 0.1, "900"],
  ["CH", "Switzerland", 1, "CHF", "CHF ", 0.88, 1.18, 0.081, ".90"],
  ["NO", "Norway", 1, "NOK", "kr ", 10.8, 1.1, 0.25, "9"],
  ["SE", "Sweden", 1, "SEK", "kr ", 10.5, 0.98, 0.25, "9"],
  ["NL", "Netherlands", 1, "EUR", "€", 0.92, 0.95, 0.21, ".99"],
  ["IE", "Ireland", 1, "EUR", "€", 0.92, 0.98, 0.23, ".99"],
  ["SG", "Singapore", 1, "SGD", "S$", 1.34, 0.85, 0.09, ".90"],
  ["AE", "United Arab Emirates", 1, "AED", "AED ", 3.6725, 0.75, 0.05, ".99"],
  ["SA", "Saudi Arabia", 1, "SAR", "SAR ", 3.75, 0.62, 0.15, ".99"],
  ["IT", "Italy", 1, "EUR", "€", 0.92, 0.88, 0.22, ".99"],
  ["ES", "Spain", 1, "EUR", "€", 0.92, 0.82, 0.21, ".99"],
  ["NZ", "New Zealand", 1, "NZD", "NZ$", 1.65, 0.86, 0.15, ".99"],
  ["DK", "Denmark", 1, "DKK", "kr ", 6.9, 1.05, 0.25, "9"],
  // Tier 2
  ["BR", "Brazil", 2, "BRL", "R$", 5.4, 0.45, 0, ".90"],
  ["MX", "Mexico", 2, "MXN", "MX$", 18.5, 0.5, 0.16, "99"],
  ["PL", "Poland", 2, "PLN", "zł ", 4.0, 0.55, 0.23, ".99"],
  ["TR", "Turkey", 2, "TRY", "₺", 43, 0.3, 0.2, ".99"],
  ["CZ", "Czechia", 2, "CZK", "Kč ", 23, 0.6, 0.21, "9"],
  ["CL", "Chile", 2, "CLP", "CL$", 950, 0.55, 0.19, "900"],
  ["CO", "Colombia", 2, "COP", "CO$", 4200, 0.4, 0.19, "900"],
  ["MY", "Malaysia", 2, "MYR", "RM ", 4.45, 0.45, 0.08, ".90"],
  ["TH", "Thailand", 2, "THB", "฿", 35, 0.45, 0.07, "9"],
  ["ZA", "South Africa", 2, "ZAR", "R ", 18, 0.42, 0.15, ".99"],
  ["RO", "Romania", 2, "RON", "lei ", 4.6, 0.5, 0.19, ".99"],
  ["HU", "Hungary", 2, "HUF", "Ft ", 370, 0.52, 0.27, "900"],
  ["IL", "Israel", 2, "ILS", "₪", 3.7, 0.8, 0.18, ".90"],
  ["TW", "Taiwan", 2, "TWD", "NT$", 32, 0.55, 0.05, "9"],
  ["HK", "Hong Kong", 2, "HKD", "HK$", 7.8, 0.8, 0, "8"],
  ["PT", "Portugal", 2, "EUR", "€", 0.92, 0.72, 0.23, ".99"],
  // Tier 3
  ["IN", "India", 3, "INR", "₹", 84, 0.25, 0.18, "99"],
  ["ID", "Indonesia", 3, "IDR", "Rp ", 16000, 0.3, 0.11, "000"],
  ["PH", "Philippines", 3, "PHP", "₱", 57, 0.32, 0.12, "99"],
  ["VN", "Vietnam", 3, "VND", "₫", 25000, 0.28, 0.1, "000"],
  ["EG", "Egypt", 3, "EGP", "E£", 49, 0.22, 0.14, ".99"],
  ["NG", "Nigeria", 3, "NGN", "₦", 1600, 0.2, 0.075, "900"]
];

export const MARKETS = Object.freeze(
  RAW.map(([iso, name, tier, currency, symbol, fxPerUsd, pppIndex, vatRate, charmEnding]) =>
    Object.freeze({
      iso,
      name,
      tier,
      currency,
      symbol,
      fxPerUsd,
      pppIndex,
      vatRate,
      zeroDecimal: ZERO_DECIMAL_CURRENCIES.includes(currency),
      charmEnding
    })
  )
);

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

function nearestCandidate(raw, mod, end, min) {
  let n = Math.round((raw - end) / mod);
  if (n < 0) n = 0;
  let c = n * mod + end;
  if (c < min - 1e-9) {
    n = Math.ceil((min - end) / mod - 1e-9);
    c = n * mod + end;
  }
  return round2(c);
}

/**
 * Snap a raw local price to a psychological ending.
 * ".99"/".90" → decimal endings (n + 0.99); digit endings ("900", "9900", "90", "000") → n·10^len + ending,
 * stepping down to shorter endings when the price is too small for the full pattern.
 * Never returns a price below `min`. Returns { price, decimals, applied }.
 */
export function charmRound(raw, ending, { min = 0, zeroDecimal = false, tolerance = 0.15 } = {}) {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return { price: 0, decimals: zeroDecimal ? 0 : 2, applied: false };
  const within = (c) => c > 0 && Math.abs(c - value) / value <= Math.min(0.25, tolerance);
  const text = String(ending || "");
  if (text.startsWith(".") && /^\.\d{1,2}$/.test(text) && !zeroDecimal) {
    const cand = nearestCandidate(value, 1, Number(`0${text}`), min);
    if (within(cand)) return { price: cand, decimals: 2, applied: true };
  } else if (/^\d+$/.test(text)) {
    for (let len = text.length; len >= 1; len -= 1) {
      const cand = nearestCandidate(value, 10 ** len, parseInt(text.slice(-len), 10), min);
      if (within(cand)) return { price: cand, decimals: 0, applied: true };
    }
  }
  return { price: plainRound(value, zeroDecimal, min), decimals: zeroDecimal ? 0 : 2, applied: false };
}

function plainRound(value, zeroDecimal, min) {
  const rounded = zeroDecimal ? Math.max(1, Math.round(value)) : Math.max(0.01, round2(value));
  if (rounded >= min - 1e-9) return rounded;
  return zeroDecimal ? Math.ceil(min) : Math.ceil(min * 100) / 100;
}

export function run({ baseUsdPrice, billingPeriod = "monthly", storeFeePercent = 15, arbitrageFloorRatio = 0.35, countries }) {
  if (round2(baseUsdPrice) !== baseUsdPrice) throw new RangeError("Use at most two decimal places for baseUsdPrice.");
  const wanted = countries && new Set(countries.map(code => code.toUpperCase()));
  const markets = MARKETS.filter(m => !wanted || wanted.has(m.iso));
  if (wanted && wanted.size !== markets.length)
    throw new RangeError("Unknown country. Use one of " + MARKETS.map(m => m.iso).join(", "));
  const prices = markets.map(({ iso, name, currency, fxPerUsd, pppIndex, vatRate, charmEnding, zeroDecimal }) => {
    const ratio = Math.max(arbitrageFloorRatio, 1 + 0.65 * (pppIndex - 1));
    const min = baseUsdPrice * fxPerUsd * arbitrageFloorRatio;
    const localPrice = iso === "US" ? baseUsdPrice :
      charmRound(baseUsdPrice * ratio * fxPerUsd, charmEnding, { min, zeroDecimal }).price;
    const net = localPrice / (1 + vatRate) * (1 - storeFeePercent / 100);
    return { iso, name, currency, localPrice, usdEquivalent: round2(localPrice / fxPerUsd),
      fxPerUsd, pppIndex, vatRate, netLocal: round2(net), netUsd: round2(net / fxPerUsd) };
  });
  const fields = Object.keys(prices[0]);
  const csv = ["billingPeriod,storeFeePercent," + fields.join(","),
    ...prices.map(row => [billingPeriod, storeFeePercent, ...fields.map(k => row[k])].join(","))].join("\r\n") + "\r\n";
  return { asOf: MARKETS_AS_OF, baseUsdPrice, billingPeriod, storeFeePercent, arbitrageFloorRatio,
    countryCount: prices.length, prices, csv };
}
