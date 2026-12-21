// Adapted from Beyibo Growth Studio / termleak.
const MAX_IMPORT_ROWS = 5000;
const DAY_MS = 86400000;
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const roundConv = (n) => Number(n.toFixed(6));
const str = (v) => (v === null || v === undefined ? "" : String(v));

// ─────────────────────────────────────────────────────────────
// Number + text helpers
// ─────────────────────────────────────────────────────────────

/**
 * Parse a Google Ads cell into a number. Handles currency symbols/codes, thousands separators
 * (US "1,234.56" and EU "1.234,56"), "< 10%" / "< 10" bounds, "--", "n/a" and "(12.50)" negatives.
 * Percent values come back as fractions ("< 10%" → 0.1).
 */
export function parseNumber(raw, { decimalComma = false } = {}) {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : 0;
  let s = str(raw).trim();
  if (!s || /^(--+|—|–|-|n\/?a|null|undefined|nan)$/i.test(s)) return 0;
  const isPercent = s.includes("%");
  const negative = /^\(.*\)$/.test(s) || /^-/.test(s) || /^[^\d]*-\s*\d/.test(s);
  s = s.replace(/[<>≤≥~]/g, "").replace(/[^\d.,]/g, "");
  if (!s || !/\d/.test(s)) return 0;
  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  let decimal = null;
  if (lastDot >= 0 && lastComma >= 0) decimal = lastDot > lastComma ? "." : ",";
  else if (lastComma >= 0) {
    const parts = s.split(",");
    decimal = parts.length === 2 && (decimalComma || parts[0] === "0" || parts[1].length !== 3) ? "," : null;
  } else if (lastDot >= 0) {
    decimal = s.split(".").length === 2 && !(decimalComma && /^[1-9]\d{0,2}\.\d{3}$/.test(s)) ? "." : null;
  }
  let normalized;
  if (decimal) {
    const idx = s.lastIndexOf(decimal);
    normalized = `${s.slice(0, idx).replace(/[.,]/g, "")}.${s.slice(idx + 1).replace(/[.,]/g, "")}`;
  } else {
    normalized = s.replace(/[.,]/g, "");
  }
  let value = Number(normalized);
  if (!Number.isFinite(value)) return 0;
  if (isPercent) value /= 100;
  return negative ? -value : value;
}

/** Lowercase, strip apostrophes, collapse every non letter/number run into one space. */
export function normalizeText(value) {
  return str(value).normalize("NFC").toLowerCase().replace(/i\u0307/g, "i").replace(/['’`]/g, "").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
}

export function tokenize(value) {
  const norm = normalizeText(value);
  return norm ? norm.split(" ") : [];
}

export function fmtMoney(n, symbol = "$") {
  const v = Number(n) || 0;
  const body = Math.abs(v).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${v < 0 ? "-" : ""}${symbol}${body}`;
}

export function fmtPct(fraction, digits = 1) {
  return `${((Number(fraction) || 0) * 100).toFixed(digits)}%`;
}

export function currencySymbol(code) {
  const c = str(code).trim().toUpperCase();
  const map = { USD: "$", EUR: "€", GBP: "£", JPY: "¥", INR: "₹", CAD: "CA$", AUD: "A$", TRY: "₺" };
  return map[c] || (c ? `${c} ` : "$");
}

// ─────────────────────────────────────────────────────────────
// CSV safety
// ─────────────────────────────────────────────────────────────

/** Neutralize spreadsheet formula injection: any text cell that could start a formula gets a leading apostrophe. */
export function neutralizeCell(value) {
  if (typeof value !== "string") return value;
  return /^[\t\r\n]/.test(value) || /^[\s\u0000-\u001f\u200b-\u200f]*[=+\-@＝＋－＠]/.test(value) ? `'${value}` : value;
}

export function csvEscape(value) {
  const text = str(neutralizeCell(value));
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(header, rows) {
  return [header.map(csvEscape).join(","), ...rows.map((r) => r.map(csvEscape).join(","))].join("\n") + "\n";
}

// ─────────────────────────────────────────────────────────────
// Google Ads Search Terms CSV / TSV parser
// ─────────────────────────────────────────────────────────────

/** Decode raw file bytes: honours UTF-16 BOMs (Google Ads "TSV" exports are UTF-16LE) and falls back to UTF-8. */
export function decodeBuffer(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  if (bytes.length >= 4 && bytes[0] !== 0 && bytes[1] === 0 && bytes[2] !== 0 && bytes[3] === 0) return new TextDecoder("utf-16le").decode(bytes);
  return new TextDecoder("utf-8").decode(bytes);
}

export function parseDelimited(text, delimiter, quoting = true) {
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;
  const n = text.length;
  for (let i = 0; i < n; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else inQuotes = false;
      } else cell += c;
      continue;
    }
    if (quoting && c === '"' && cell === "") inQuotes = true;
    else if (c === delimiter) {
      row.push(cell);
      cell = "";
    } else if (c === "\r" || c === "\n") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return { rows, unterminated: inQuotes };
}

function countOutsideQuotes(line, delimiter) {
  let count = 0;
  let inQuotes = false;
  for (const c of line) {
    if (c === '"') inQuotes = !inQuotes;
    else if (c === delimiter && !inQuotes) count++;
  }
  return count;
}

export function detectDelimiter(text) {
  const lines = text.split(/\r\n|\r|\n/).slice(0, 40);
  const maxDelims = (l) => Math.max(...[",", "\t", ";"].map((d) => countOutsideQuotes(l, d)));
  // The "Search terms report" title line also matches the header regex, so require real delimiters.
  const header = lines.find((l) => /search\s*term|search\s*query/i.test(l) && maxDelims(l) >= 1) ?? lines.reduce((best, l) => (maxDelims(l) > maxDelims(best) ? l : best), "");
  let best = ",";
  let bestCount = -1;
  for (const d of [",", "\t", ";"]) {
    const count = countOutsideQuotes(header, d);
    if (count > bestCount) {
      best = d;
      bestCount = count;
    }
  }
  return best;
}

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

function parseDateToken(token) {
  const t = token.trim().replace(/\./g, "");
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3]);
  m = t.match(/^([A-Za-z]{3,9}) (\d{1,2}),? (\d{4})$/);
  if (m && MONTHS[m[1].slice(0, 3).toLowerCase()] !== undefined) return Date.UTC(+m[3], MONTHS[m[1].slice(0, 3).toLowerCase()], +m[2]);
  m = t.match(/^(\d{1,2}) ([A-Za-z]{3,9}) (\d{4})$/);
  if (m && MONTHS[m[2].slice(0, 3).toLowerCase()] !== undefined) return Date.UTC(+m[3], MONTHS[m[2].slice(0, 3).toLowerCase()], +m[1]);
  return NaN;
}

/** "January 1, 2026 - January 31, 2026" → { start, end, days }. Returns null when no range is found. */
export function parseDateRange(text) {
  const s = str(text);
  const patterns = [
    /(\d{4}-\d{2}-\d{2})\s*[-–—]\s*(\d{4}-\d{2}-\d{2})/,
    /([A-Za-z]{3,9}\.? \d{1,2},? \d{4})\s*[-–—]\s*([A-Za-z]{3,9}\.? \d{1,2},? \d{4})/,
    /(\d{1,2} [A-Za-z]{3,9}\.? \d{4})\s*[-–—]\s*(\d{1,2} [A-Za-z]{3,9}\.? \d{4})/
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (!m) continue;
    const start = parseDateToken(m[1]);
    const end = parseDateToken(m[2]);
    if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
      return { start: new Date(start).toISOString().slice(0, 10), end: new Date(end).toISOString().slice(0, 10), days: Math.round((end - start) / DAY_MS) + 1 };
    }
  }
  return null;
}

const COLUMN_ALIASES = {
  term: ["searchterm", "searchterms", "searchquery", "query"],
  matchType: ["matchtype", "searchtermmatchtype"],
  campaign: ["campaign", "campaignname"],
  adGroup: ["adgroup", "adgroupname"],
  impressions: ["impr", "impressions", "impression"],
  clicks: ["clicks", "click"],
  cost: ["cost", "spend", "amountspent"],
  conversions: ["conversions", "conv", "conversion"],
  value: ["convvalue", "conversionvalue", "conversionsvalue", "revenue", "totalconvvalue"],
  reportedCpa: ["costconv", "costperconversion", "costperconv"],
  currency: ["currencycode", "currency"]
};

const normalizeHeader = (cell) => str(cell).toLowerCase().replace(/[^a-z0-9]/g, "");

function mapColumns(headerRow) {
  const map = {};
  const cells = headerRow.map(normalizeHeader);
  for (const [field, aliases] of Object.entries(COLUMN_ALIASES)) {
    const idx = cells.findIndex((c) => aliases.includes(c));
    if (idx >= 0) map[field] = idx;
  }
  return map;
}

function bareKeyword(value) {
  let text = str(value).trim();
  const pairs = { "[": "]", '"': '"', "“": "”" };
  while (text.length >= 2 && pairs[text[0]] === text.at(-1)) text = text.slice(1, -1).trim();
  return text;
}

const isAggregate = (term) => /^(?:(?:grand\s+)?total(?:s)?(?:\s*[:：].*)?|other\s+search\s+terms|summary)$/i.test(bareKeyword(term));
function mergeTerm(target, row) {
  const key = JSON.stringify([row.campaign, row.adGroup, row.term].map((value) =>
    str(value).normalize("NFC").trim().toLowerCase().replace(/i\u0307/g, "i").replace(/\s+/g, " ")));
  const existing = target.get(key);
  if (!existing) {
    target.set(key, { ...row, duplicates: row.duplicates || 0 });
    return;
  }
  for (const metric of ["impressions", "clicks", "cost", "conversions", "value"]) {
    existing[metric] = (Number(existing[metric]) || 0) + (Number(row[metric]) || 0);
  }
  existing.duplicates += 1 + (row.duplicates || 0);
  if (row.matchType && !str(existing.matchType).split(" + ").includes(row.matchType)) {
    existing.matchType = existing.matchType ? `${existing.matchType} + ${row.matchType}` : row.matchType;
  }
}

const isTotalRow = (cells, termIdx) => isAggregate(cells[termIdx]) ||
  [cells[0], cells[1]].some((c) => /^total\s*[:：]/i.test(str(c).trim()));

/**
 * Parse a Google Ads Search Terms report (CSV, TSV or semicolon export, UTF-8 text).
 * Skips the 2-line report preamble ("Search terms report" + date range) and trailing "Total: ..." rows,
 * maps columns, cleans numbers and aggregates duplicate (campaign, ad group, search term) rows.
 */
export function parseSearchTermsCsv(input) {
  const source = input instanceof ArrayBuffer || input instanceof Uint8Array ? decodeBuffer(input) : str(input);
  const text = source.replace(/^\uFEFF/, "").replace(/\u0000/g, "");
  const failed = (code, error) => ({ ok: false, code, error, rows: [], meta: {}, warnings: [] });
  if (!text.trim()) return failed("EMPTY", "The file is empty.");

  const delimiter = detectDelimiter(text);
  let parsed = parseDelimited(text, delimiter, true);
  if (parsed.unterminated) return failed("BAD_CSV", "Unclosed CSV quote.");
  const table = parsed.rows;

  let headerIdx = -1;
  for (let i = 0; i < Math.min(table.length, 25); i++) {
    const cells = table[i].map(normalizeHeader);
    if (cells.some((c) => COLUMN_ALIASES.term.includes(c)) && cells.filter(Boolean).length >= 2) {
      headerIdx = i;
      break;
    }
  }
  if (headerIdx < 0) return failed("NO_HEADER", "No 'Search term' column found. Export the Search terms report from Google Ads.");

  const col = mapColumns(table[headerIdx]);
  if (col.cost === undefined || col.conversions === undefined) return failed("NO_METRICS", "Include Cost and Conversions columns.");

  const preamble = table.slice(0, headerIdx).map((r) => r.map((c) => str(c).trim()).filter(Boolean).join(" ")).filter(Boolean);
  const dateRange = preamble.map(parseDateRange).find(Boolean) || null;
  const meta = {
    delimiter: delimiter === "\t" ? "tab" : delimiter === ";" ? "semicolon" : "comma",
    headerRow: headerIdx + 1,
    reportTitle: preamble.find((l) => !parseDateRange(l)) || "",
    dateRange,
    periodDays: dateRange ? dateRange.days : null,
    currency: "",
    skippedTotals: 0,
    skippedBlank: 0,
    skippedNotes: 0,
    rawRows: 0,
    mappedColumns: Object.keys(col)
  };
  const warnings = [];
  const aggregated = new Map();
  const headerWidth = table[headerIdx].length;
  // A three-digit group is ambiguous on its own. Infer the locale from unambiguous costs.
  let commaVotes = 0;
  for (const cells of table.slice(headerIdx + 1, headerIdx + 201)) {
    if (isTotalRow(cells, col.term)) continue;
    const money = str(cells[col.cost]).replace(/[^\d.,]/g, "");
    if (/,\d{1,2}$/.test(money)) commaVotes++;
    if (/\.\d{1,2}$/.test(money)) commaVotes--;
  }
  const numberOptions = { decimalComma: commaVotes > 0 };

  for (let i = headerIdx + 1; i < table.length; i++) {
    const cells = table[i];
    if (cells.every((c) => !str(c).trim())) {
      meta.skippedBlank++;
      continue;
    }
    if (isTotalRow(cells, col.term)) {
      meta.skippedTotals++;
      continue;
    }
    const term = bareKeyword(cells[col.term]);
    if (!term || /^--+$/.test(term)) {
      meta.skippedBlank++;
      continue;
    }
    if (cells.filter((c) => str(c).trim()).length === 1 && headerWidth >= 3) {
      meta.skippedNotes++;
      continue;
    }
    if (meta.rawRows >= MAX_IMPORT_ROWS) {
      return failed("LIMIT", "Split reports over 5000 rows.");
    }
    if (term.length > 500) return failed("TERM", "Search term exceeds 500 characters.");
    for (const key of ["cost", "conversions"]) {
      const value = str(cells[col[key]]);
      const n = parseNumber(value, numberOptions);
      if (value.length > 64 || !/\d/.test(value) || n < 0 || n > 1e10 ||
          !/^(?:[A-Z]{3}\s*)?[+\p{Sc}\s\d.,’']+(?:\s*[A-Z]{3})?$/u.test(value.trim()) ||
          (n === 0 && /[1-9]/.test(value)))
        return failed("METRIC", "Invalid " + key + " on row " + (i + 1));
    }
    meta.rawRows++;
    const num = (field) => (col[field] === undefined ? 0 : Math.max(0, parseNumber(cells[col[field]], numberOptions)));
    const campaign = col.campaign === undefined ? "" : str(cells[col.campaign]).trim().replace(/^--+$/, "");
    const adGroup = col.adGroup === undefined ? "" : str(cells[col.adGroup]).trim().replace(/^--+$/, "");
    const matchType = col.matchType === undefined ? "" : str(cells[col.matchType]).trim().replace(/^--+$/, "");
    const code = str(cells[col.currency]).trim().toUpperCase();
    if (/^[A-Z]{3}$/.test(code) && meta.currency && meta.currency !== code)
      return failed("CURRENCY", "Split the report by currency.");
    if (/^[A-Z]{3}$/.test(code)) meta.currency ||= code;
    else if (!meta.currency) {
      const symbol = str(cells[col.cost]).match(/[€£₺₹]/)?.[0];
      if (symbol) meta.currency = { "€": "EUR", "£": "GBP", "₺": "TRY", "₹": "INR" }[symbol];
    }
    mergeTerm(aggregated, { term, campaign, adGroup, matchType, impressions: num("impressions"), clicks: num("clicks"), cost: num("cost"), conversions: num("conversions"), value: num("value") });
  }

  const rows = [...aggregated.values()].map((r) => ({
    ...r,
    cost: round2(r.cost),
    conversions: roundConv(r.conversions),
    value: round2(r.value)
  }));
  if (!rows.length) return { ...failed("NO_ROWS", "No search-term rows found below the header."), meta };
  meta.duplicatesMerged = meta.rawRows - rows.length;
  return { ok: true, rows, meta, warnings };
}

// ─────────────────────────────────────────────────────────────
// Intent buckets
// ─────────────────────────────────────────────────────────────

export const STOPWORDS = new Set([
  "the", "a", "an", "for", "to", "in", "and", "of", "with", "how", "on", "at", "by", "from", "or", "is", "are", "was", "be", "as",
  "ve", "veya", "bir", "için", "ile", "nasıl", "mi", "mı", "bu", "da", "de", "en", "ne",
  "it", "its", "this", "that", "can", "do", "does", "i", "my", "you", "your", "vs", "via", "into", "me"
]);
// Phrases that end in a stopword but carry real intent.
const KEEP_PHRASES = new Set(["near me", "sign in", "log in", "what is"]);
const CURRENCY_TOKEN = /^(?:usd|eur|gbp|try|tl|cad|aud|jpy|krw|inr|brl|idr|vnd|mxn|aed|sar|huf|clp|rub|cny|dollars?|euros?|lira)$/u;

export const INTENT_BUCKETS = [
  { id: "freebie", label: "Freebie / Piracy", words: ["free", "ücretsiz", "ucretsiz", "bedava", "gratis", "crack", "cracked", "apk", "mod", "torrent", "torrents", "nulled", "pirated", "open source"] },
  { id: "jobs", label: "Job Seekers", words: ["jobs", "job", "iş ilanları", "maaş", "careers", "salary", "salaries", "hiring", "internship", "internships", "resume", "resumes", "glassdoor"] },
  { id: "support", label: "Support / Cancel / Login", words: ["login", "log in", "giriş", "giris", "iptal", "iade", "müşteri hizmetleri", "sign in", "cancel", "refund", "customer service", "phone number", "support", "contact"] },
  { id: "diy", label: "DIY / Info / Tutorial", words: ["tutorial", "tutorials", "eğitim", "wikipedia", "definition", "what is", "reddit", "youtube", "template", "pdf", "course"] },
  { id: "cheap", label: "B2C / Wrong Geo / Cheap", words: ["cheap", "used", "second hand", "near me", "coupon", "coupons", "promo code", "promo codes"] }
];
export const OUTLIER_BUCKET = { id: "outlier", label: "High-Spend Zero-Conversion Outliers" };
export const BUCKET_LABELS = Object.fromEntries([...INTENT_BUCKETS, OUTLIER_BUCKET].map((b) => [b.id, b.label]));

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Word-boundary matching on normalized text: " free " matches "free invoice" but never "freelance" or "freedom".
const BUCKET_REGEXES = INTENT_BUCKETS.map((b) => ({
  id: b.id,
  re: new RegExp(` (?:${b.words.map((w) => escapeRegExp(w)).join("|")}) `)
}));

/** Intent bucket ids (1–5) that a search term matches, in priority order. */
export function matchIntents(term) {
  const padded = ` ${normalizeText(term)} `;
  return BUCKET_REGEXES.filter(({ re }) => re.test(padded)).map((b) => b.id);
}

/** True when `phrase` appears in `term` as whole, contiguous words. */
export function containsPhrase(term, phrase) {
  const p = normalizeText(phrase);
  return p !== "" && ` ${normalizeText(term)} `.includes(` ${p} `);
}

// ─────────────────────────────────────────────────────────────
// Waste & n-gram engine
// ─────────────────────────────────────────────────────────────

export const DEFAULT_OPTS = {
  minWasteSpend: 5,
  targetCpa: null, // null/0 → auto ceiling = autoCpaMultiple × account average CPA
  autoCpaMultiple: 1.5,
  brandWhitelist: [],
  periodDays: 30,
  minNgramWasteShare: 0.5,
  maxNgramsPerSize: 500,
  currencySymbol: "$"
};

function resolveOpts(opts = {}) {
  const o = { ...DEFAULT_OPTS, ...opts };
  const min = Number(o.minWasteSpend);
  o.minWasteSpend = Number.isFinite(min) && min >= 0 ? min : DEFAULT_OPTS.minWasteSpend;
  const cpa = Number(o.targetCpa);
  o.targetCpa = Number.isFinite(cpa) && cpa > 0 ? cpa : null;
  const days = Number(o.periodDays);
  o.periodDays = Number.isFinite(days) && days > 0 ? days : 30;
  const brands = Array.isArray(o.brandWhitelist) ? o.brandWhitelist : String(o.brandWhitelist || "").split(/[,\n]/);
  o.brandWhitelist = [...new Set(brands.map(normalizeText).filter(Boolean))];
  return o;
}

function ngramsOf(tokens, maxN = 3) {
  const out = new Set();
  for (let n = 1; n <= maxN; n++) {
    for (let i = 0; i + n <= tokens.length; i++) {
      const slice = tokens.slice(i, i + n);
      const phrase = slice.join(" ");
      if (slice.some((t) => STOPWORDS.has(t)) && !KEEP_PHRASES.has(phrase)) continue;
      if (slice.some((t) => [...t].length < 2 || !/\p{L}/u.test(t) || CURRENCY_TOKEN.test(t) || /^\p{N}+(?:usd|eur|try|tl|gbp)$/u.test(t))) continue;
      out.add(phrase);
    }
  }
  return out;
}

/**
 * Analyze parsed search-term rows.
 * Waste model (all exact sums):
 *   zeroConvBleed  — spend on non-brand, zero-conversion terms that are actionable
 *                    (wrong-intent match, or spend >= minWasteSpend)
 *   overCpaBleed   — for converting terms with CPA > ceiling: cost − conversions × ceiling
 *   recoverable    — zeroConvBleed + overCpaBleed;  wastePct = recoverable / totalSpend
 *   watchlist      — zero-conversion spend below the threshold with no wrong-intent match (not counted as waste)
 */
export function analyzeSearchTerms(rows, opts = {}) {
  const o = resolveOpts(opts);
  const groups = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    const term = bareKeyword(r.term);
    if (term && !isAggregate(term)) mergeTerm(groups, { ...r, term });
  }
  const list = [...groups.values()];

  let totalSpend = 0;
  let totalConv = 0;
  for (const r of list) {
    totalSpend += round2(Number(r.cost) || 0);
    totalConv += Number(r.conversions) || 0;
  }
  const avgCpa = totalConv > 0 ? totalSpend / totalConv : 0;
  let ceiling = 0;
  let cpaMode = "none";
  if (o.targetCpa) {
    ceiling = o.targetCpa;
    cpaMode = "custom";
  } else if (avgCpa > 0) {
    ceiling = avgCpa * o.autoCpaMultiple;
    cpaMode = "auto";
  }

  const terms = [];
  // Round the aggregate once and distribute fractional cents to the closest lines.
  const overageRows = [];
  const totals = { terms: list.length, spend: 0, clicks: 0, impressions: 0, conversions: 0, value: 0, protectedSpend: 0, protectedTerms: 0 };
  let zeroConvSpendAll = 0;
  let zeroConvBleed = 0;
  let overCpaBleed = 0;
  let watchlistSpend = 0;
  const bucketMap = new Map([...INTENT_BUCKETS, OUTLIER_BUCKET].map((b) => [b.id, { id: b.id, label: b.label, terms: 0, spend: 0, waste: 0 }]));

  list.forEach((r, i) => {
    const cost = round2(Number(r.cost) || 0);
    const conversions = Number(r.conversions) || 0;
    const clicks = Number(r.clicks) || 0;
    const norm = normalizeText(r.term);
    const padded = ` ${norm} `;
    const isProtected = o.brandWhitelist.some((b) => padded.includes(` ${b} `));
    const intents = matchIntents(r.term);
    const t = {
      key: `${i}`,
      term: str(r.term),
      norm,
      campaign: str(r.campaign),
      adGroup: str(r.adGroup),
      matchType: str(r.matchType),
      impressions: Number(r.impressions) || 0,
      clicks,
      cost,
      conversions,
      value: Number(r.value) || 0,
      cpa: conversions > 0 ? cost / conversions : null,
      intents,
      intent: intents[0] || null,
      protected: isProtected,
      flagged: false,
      reason: null,
      waste: 0,
      rawWaste: 0
    };
    totals.spend += cost;
    totals.clicks += clicks;
    totals.impressions += t.impressions;
    totals.conversions += conversions;
    totals.value += t.value;

    if (isProtected) {
      totals.protectedSpend += cost;
      totals.protectedTerms++;
    } else if (conversions <= 0) {
      zeroConvSpendAll += cost;
      t.rawWaste = cost;
      if (cost > 0 && (intents.length > 0 || cost >= o.minWasteSpend)) {
        t.flagged = true;
        t.reason = "zero-conv";
        t.waste = cost;
        if (!t.intent) t.intent = OUTLIER_BUCKET.id;
        zeroConvBleed += cost;
      } else watchlistSpend += cost;
    } else if (ceiling > 0 && t.cpa > ceiling) {
      const excess = cost - conversions * ceiling;
      t.rawWaste = excess;
      if (excess > 0) {
        t.flagged = true;
        t.reason = "over-cpa";
        t.waste = excess;
        overCpaBleed += excess;
        overageRows.push(t);
      }
    }
    if (!isProtected) {
      const b = t.intent ? bucketMap.get(t.intent) : null;
      if (b) {
        b.spend += cost;
        if (t.flagged && t.reason === "zero-conv") {
          b.terms++;
          b.waste += t.waste;
        }
      }
    }
    terms.push(t);
  });

  let remainingCents = Math.round(round2(overCpaBleed) * 100);
  for (const t of overageRows) {
    const cents = Math.floor(t.rawWaste * 100);
    remainingCents -= cents;
    t.waste = cents / 100;
  }
  const fraction = (t) => t.rawWaste - t.waste;
  overageRows.sort((a, b) => fraction(b) - fraction(a) || a.term.localeCompare(b.term));
  for (const t of overageRows) {
    if (remainingCents > 0) {
      t.waste = round2(t.waste + 0.01);
      remainingCents--;
    }
    if (!t.waste) t.flagged = false;
  }

  // Brand fragments cannot be recommended as negatives even in unprotected queries.
  const brandGrams = new Set(o.brandWhitelist.flatMap((brand) => [...ngramsOf(brand.split(" "))]));
  // ── n-gram aggregation over every non-brand term ──
  const ngramMaps = { 1: new Map(), 2: new Map(), 3: new Map() };
  for (const t of terms) {
    if (t.protected) continue;
    for (const gram of ngramsOf(t.norm.split(" ").filter(Boolean))) {
      if (brandGrams.has(gram)) continue;
      const n = gram.split(" ").length;
      let g = ngramMaps[n].get(gram);
      if (!g) {
        g = { ngram: gram, n, terms: 0, spend: 0, clicks: 0, impressions: 0, conversions: 0, value: 0, waste: 0, convTerms: 0, topWaste: 0 };
        ngramMaps[n].set(gram, g);
      }
      g.terms++;
      g.spend += t.cost;
      g.clicks += t.clicks;
      g.impressions += t.impressions;
      g.conversions += t.conversions;
      g.value += t.value;
      g.waste += t.waste;
      if (t.waste > g.topWaste) g.topWaste = t.waste;
      if (t.conversions > 0) g.convTerms++;
    }
  }
  const ngrams = { 1: [], 2: [], 3: [] };
  for (const n of [1, 2, 3]) {
    const bleeding = [];
    for (const g of ngramMaps[n].values()) {
      const share = g.spend > 0 ? g.waste / g.spend : 0;
      // An n-gram only counts as a leak when several terms bleed: one dominant term is just that term (see Bleeders).
      if (g.terms < 2 || g.waste <= 0 || g.waste < o.minWasteSpend || share < o.minNgramWasteShare || g.topWaste > g.waste * 0.85) continue;
      bleeding.push({
        ngram: g.ngram,
        n,
        terms: g.terms,
        spend: round2(g.spend),
        clicks: g.clicks,
        impressions: g.impressions,
        conversions: roundConv(g.conversions),
        cpa: g.conversions > 0 ? round2(g.spend / g.conversions) : null,
        waste: round2(g.waste),
        wasteShare: share,
        convTerms: g.convTerms,
        status: g.conversions > 0 ? "mixed" : "pure",
        intent: matchIntents(g.ngram)[0] || null
      });
    }
    bleeding.sort((a, b) => b.waste - a.waste || b.spend - a.spend || a.ngram.localeCompare(b.ngram));
    ngrams[n] = bleeding.slice(0, o.maxNgramsPerSize);
  }

  const bleeders = terms.filter((t) => t.flagged).sort((a, b) => b.waste - a.waste || b.cost - a.cost || a.term.localeCompare(b.term));
  const recoverable = round2(round2(zeroConvBleed) + round2(overCpaBleed));
  const buckets = [...bucketMap.values()].map((b) => ({ ...b, spend: round2(b.spend), waste: round2(b.waste) }));

  return {
    opts: o,
    effectiveCpa: round2(ceiling),
    cpaMode,
    totals: { ...totals, spend: round2(totals.spend), value: round2(totals.value), conversions: roundConv(totals.conversions), protectedSpend: round2(totals.protectedSpend), avgCpa: round2(avgCpa) },
    zeroConvSpendAll: round2(zeroConvSpendAll),
    zeroConvBleed: round2(zeroConvBleed),
    overCpaBleed: round2(overCpaBleed),
    recoverableWaste: round2(recoverable),
    wastePct: totalSpend > 0 ? recoverable / totalSpend : 0,
    projectedMonthlySavings: round2((recoverable * 30) / o.periodDays),
    watchlistSpend: round2(watchlistSpend),
    buckets,
    ngrams,
    bleeders,
    terms
  };
}

/** Merge 1/2/3-gram lists into one ranked list, dropping phrases already covered by a higher-ranked sub-phrase. */
export function topNgrams(analysis, limit = 10) {
  const all = [...analysis.ngrams[1], ...analysis.ngrams[2], ...analysis.ngrams[3]].sort((a, b) => b.waste - a.waste || a.n - b.n);
  const picked = [];
  for (const g of all) {
    if (picked.some((p) => containsPhrase(g.ngram, p.ngram))) continue;
    picked.push(g);
    if (picked.length >= limit) break;
  }
  return picked;
}

// Negatives
// ─────────────────────────────────────────────────────────────

/**
 * Suggest negatives: pure (zero-conversion) bleeding n-grams as Phrase, then any remaining
 * zero-conversion bleeders as Exact. Converting terms are never suggested (those need bid changes).
 */
export function suggestNegatives(analysis, { maxPhrases = 40 } = {}) {
  const phrases = [];
  const all = [...analysis.ngrams[1], ...analysis.ngrams[2], ...analysis.ngrams[3]].sort((a, b) => b.waste - a.waste || a.n - b.n);
  for (const g of all) {
    if (g.status !== "pure" || g.spend < analysis.opts.minWasteSpend) continue;
    if (phrases.some((p) => containsPhrase(g.ngram, p))) continue;
    phrases.push(g.ngram);
    if (phrases.length >= maxPhrases) break;
  }
  const exactKeys = analysis.bleeders.filter((t) => t.reason === "zero-conv" && !phrases.some((p) => containsPhrase(t.term, p))).map((t) => t.key);
  return { phrases, exactKeys };
}

/**
 * Turn a queue into negative-keyword rows.
 *   level "adgroup"  → Criterion Type "Negative Exact" / "Negative Phrase" scoped to Campaign + Ad Group
 *   level "campaign" → "Campaign Negative Exact" / "Campaign Negative Phrase", Ad Group left blank
 * Phrase rows expand to every (campaign, ad group) where the phrase wasted zero-conversion spend.
 */
export function buildNegatives(analysis, queue = {}, { level = "adgroup" } = {}) {
  const exactKeys = new Set(queue.exactKeys || []);
  const phrases = [...new Set((queue.phrases || []).map(normalizeText).filter(Boolean))]
    .filter((phrase) => !analysis.opts.brandWhitelist.some((brand) => containsPhrase(brand, phrase)));
  const campaignLevel = level === "campaign";
  const scope = (t) => (campaignLevel ? t.campaign : `${t.campaign}\u0001${t.adGroup}`);
  const rows = new Map();

  const add = (t, keyword, matchType, savings, reason, convTerms = 0) => {
    const id = `${scope(t)}\u0002${matchType}\u0002${keyword}`;
    const existing = rows.get(id);
    if (existing) {
      existing.savings += savings;
      return;
    }
    rows.set(id, { campaign: t.campaign, adGroup: campaignLevel ? "" : t.adGroup, keyword, matchType, savings, reason, convTerms });
  };

  const phraseCovered = new Set();
  const exactScope = (t) => JSON.stringify([scope(t).toLowerCase(), t.norm]);
  const converting = new Set(analysis.terms.filter((t) => t.conversions > 0).map(exactScope));
  for (const phrase of phrases) {
    const groups = new Map();
    for (const t of analysis.terms) {
      if (!` ${t.norm} `.includes(` ${phrase} `)) continue;
      const g = groups.get(scope(t)) || { sample: t, zero: [], protected: false, convTerms: 0, conversions: 0 };
      if (t.protected) g.protected = true;
      else if (t.conversions > 0) {
        g.convTerms++;
        g.conversions += t.conversions;
      } else if (t.reason === "zero-conv" && !phraseCovered.has(t.key)) g.zero.push(t);
      groups.set(scope(t), g);
    }
    for (const g of groups.values()) {
      if (!g.zero.length) continue;
      // A phrase can also block a protected query in the same scope. Narrow it to exacts.
      if (g.protected) {
        for (const t of g.zero) exactKeys.add(t.key);
        continue;
      }
      let savings = 0;
      for (const t of g.zero) {
        phraseCovered.add(t.key);
        savings += t.waste;
      }
      let reason = `n-gram "${phrase}": ${g.zero.length} zero-conversion ${g.zero.length === 1 ? "term" : "terms"}`;
      if (g.convTerms > 0) reason += `; review: also in ${g.convTerms} converting ${g.convTerms === 1 ? "term" : "terms"} (${roundConv(g.conversions)} conv)`;
      add(g.sample, phrase, "Phrase", savings, reason, g.convTerms);
    }
  }
  for (const t of analysis.terms) {
    if (!exactKeys.has(t.key) || t.reason !== "zero-conv" || t.protected || converting.has(exactScope(t))) continue;
    if (phraseCovered.has(t.key)) continue;
    const label = t.intent && BUCKET_LABELS[t.intent] ? BUCKET_LABELS[t.intent] : "Zero conversions";
    add(t, bareKeyword(t.term), "Exact", t.waste, `${label}: ${t.clicks} clicks, 0 conv`);
  }

  return [...rows.values()]
    .map((r) => ({
      ...r,
      savings: round2(r.savings),
      criterionType: `${campaignLevel ? "Campaign " : ""}Negative ${r.matchType}`
    }))
    .sort((a, b) => b.savings - a.savings || a.keyword.localeCompare(b.keyword));
}

/** Google Ads Editor bulk-import CSV. Every text cell is formula-neutralized. */
export function exportGoogleAdsNegativesCsv(rows) {
  const header = ["Campaign", "Ad group", "Keyword", "Criterion Type"];
  const body = rows.map((n) => {
    const term = neutralizeCell(bareKeyword(n.keyword));
    const phrase = n.matchType === "Phrase" || /phrase$/i.test(n.criterionType);
    const keyword = phrase ? `"${term}"` : `[${term}]`;
    return [n.campaign, n.adGroup, keyword, n.criterionType || (phrase ? "Negative Phrase" : "Negative Exact")];
  });
  return toCsv(header, body);
}

// ─────────────────────────────────────────────────────────────
// Sample data — 60 fictional rows for a fictional invoicing product ("LedgerLoop")
// [term, campaign, ad group, match type, impressions, clicks, cost, conversions, conv. value]
// ─────────────────────────────────────────────────────────────

const CA = "Search | Invoicing Software";
const CB = "Search | Small Biz Accounting";
const A1 = "Invoice Software";
const A2 = "Billing Automation";
const B1 = "Bookkeeping Tools";
const B2 = "Expense Tracking";

const SAMPLE_TUPLES = [
  // converting core terms
  ["invoicing software for small business", CA, A1, "Phrase match", 5200, 340, 812.4, 15, 2250],
  ["best invoice software", CA, A1, "Exact match", 3100, 205, 512.5, 9, 1260],
  ["online invoicing software", CA, A1, "Broad match", 4400, 262, 640.2, 11, 1540],
  ["invoice software for freelancers", CA, A1, "Phrase match", 1800, 120, 288, 6, 840],
  ["recurring billing software", CA, A2, "Phrase match", 2100, 141, 423, 8, 1120],
  ["automated invoice reminders", CA, A2, "Exact match", 640, 52, 114.4, 3, 420],
  ["bookkeeping software for small business", CB, B1, "Phrase match", 3800, 228, 570, 10, 1400],
  ["small business accounting software", CB, B1, "Exact match", 2600, 174, 435, 8, 1120],
  ["expense tracking app for business", CB, B2, "Phrase match", 1500, 96, 240, 5, 700],
  ["receipt scanner for expenses", CB, B2, "Broad match", 900, 61, 112.5, 3, 400],
  ["ledgerloop pricing", CA, A1, "Exact match", 210, 64, 38.4, 5, 700],
  ["ledgerloop invoice software", CA, A1, "Exact match", 180, 51, 30.6, 4, 560],
  ["time tracking and invoicing", CA, A2, "Phrase match", 380, 29, 58, 2, 260],
  ["client billing portal", CA, A2, "Phrase match", 410, 31, 96, 2, 270],
  // converting but over the CPA ceiling
  ["invoice generator", CA, A1, "Broad match", 6100, 310, 465, 4, 560],
  ["bookkeeping app", CB, B1, "Broad match", 3300, 198, 356.4, 3, 420],
  ["billing software", CA, A2, "Phrase match", 2400, 131, 262, 3, 390],
  // high-spend zero-conversion outliers
  ["accounting software", CB, B1, "Broad match", 8800, 118, 176.2, 0, 0],
  ["small business software", CB, B1, "Broad match", 5200, 87, 132.75, 0, 0],
  ["invoice app", CA, A1, "Broad match", 3100, 64, 98.3, 0, 0],
  ["billing system", CA, A2, "Phrase match", 1900, 52, 87.1, 0, 0],
  ["payroll software", CB, B1, "Broad match", 4100, 75, 118.45, 0, 0],
  ["quote software", CA, A2, "Broad match", 1200, 31, 52.6, 0, 0],
  // freebie seekers: death by a thousand $4 clicks
  ["free invoice template", CA, A1, "Broad match", 1400, 14, 4.6, 0, 0],
  ["free invoice software", CA, A1, "Phrase match", 1100, 12, 4.75, 0, 0],
  ["free invoicing app", CA, A1, "Broad match", 900, 10, 4.1, 0, 0],
  ["free invoice maker", CA, A1, "Broad match", 800, 9, 4.25, 0, 0],
  ["free billing software", CA, A2, "Phrase match", 700, 8, 4.6, 0, 0],
  ["invoice generator free download", CA, A1, "Broad match", 650, 7, 3.95, 0, 0],
  ["free bookkeeping software", CB, B1, "Broad match", 1000, 11, 5.0, 0, 0],
  ["free accounting software for small business", CB, B1, "Phrase match", 1200, 13, 5.4, 0, 0],
  ["free expense tracker", CB, B2, "Broad match", 850, 9, 4.3, 0, 0],
  ["free receipt scanner app", CB, B2, "Broad match", 600, 7, 3.85, 0, 0],
  ["free quote template", CA, A2, "Broad match", 520, 6, 3.4, 0, 0],
  ["free invoice template download", CA, A1, "Broad match", 780, 9, 4.45, 0, 0],
  ["free invoice software download", CA, A1, "Broad match", 560, 6, 4.35, 0, 0],
  ["free invoice software trial", CA, A1, "Phrase match", 400, 22, 24, 1, 140],
  // job seekers
  ["invoicing jobs near me", CA, A1, "Broad match", 700, 9, 5.4, 0, 0],
  ["accounting jobs remote", CB, B1, "Broad match", 1500, 17, 6.8, 0, 0],
  ["bookkeeper salary", CB, B1, "Broad match", 1300, 14, 5.95, 0, 0],
  ["accounts payable clerk jobs", CA, A2, "Broad match", 600, 8, 4.7, 0, 0],
  ["accounting careers", CB, B1, "Broad match", 800, 9, 5.1, 0, 0],
  ["billing specialist hiring", CA, A2, "Broad match", 450, 6, 4.25, 0, 0],
  // support / cancel / login
  ["invoice software login", CA, A1, "Broad match", 900, 15, 7.2, 0, 0],
  ["cancel invoicing subscription", CA, A1, "Broad match", 400, 7, 5.6, 0, 0],
  ["invoice customer service phone number", CA, A1, "Broad match", 350, 6, 6.1, 0, 0],
  ["billing software refund", CA, A2, "Broad match", 300, 5, 4.9, 0, 0],
  // DIY / info / tutorial
  ["what is an invoice", CA, A1, "Broad match", 2400, 21, 8.4, 0, 0],
  ["invoice template pdf", CA, A1, "Broad match", 1700, 18, 7.65, 0, 0],
  ["invoicing course online", CB, B1, "Broad match", 500, 6, 5.3, 0, 0],
  ["reddit best invoicing software", CA, A1, "Broad match", 640, 8, 6.2, 0, 0],
  ["youtube invoicing tutorial", CA, A1, "Broad match", 410, 5, 4.0, 0, 0],
  ["accounts receivable definition", CA, A2, "Broad match", 520, 6, 4.55, 0, 0],
  // B2C / cheap / wrong geo
  ["cheap invoicing software", CA, A1, "Broad match", 700, 8, 5.8, 0, 0],
  ["used accounting software", CB, B1, "Broad match", 350, 4, 3.9, 0, 0],
  ["invoice software coupon", CA, A1, "Broad match", 480, 7, 4.65, 0, 0],
  ["accounting jobs near me", CB, B1, "Broad match", 620, 9, 6.3, 0, 0],
  // watchlist: zero conversions but below the waste threshold
  ["invoice", CA, A1, "Broad match", 900, 3, 1.85, 0, 0],
  ["billing", CA, A2, "Broad match", 600, 2, 1.2, 0, 0],
  ["accounting", CB, B1, "Broad match", 700, 3, 2.4, 0, 0]
];

export const SAMPLE_TERMS = SAMPLE_TUPLES.map(([term, campaign, adGroup, matchType, impressions, clicks, cost, conversions, value]) => ({
  term, campaign, adGroup, matchType, impressions, clicks, cost, conversions, value, duplicates: 0
}));

const csvNum = (n, decimals = 0) => {
  const text = decimals ? n.toFixed(decimals) : String(n);
  return Math.abs(n) >= 1000 ? `"${text.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}"` : text;
};

/** The 60 sample rows as a real Google Ads export: 2-line preamble, header, rows and trailing Total rows. */
export const SAMPLE_TERMS_CSV = (() => {
  const total = SAMPLE_TUPLES.reduce((acc, t) => ({ impr: acc.impr + t[4], clicks: acc.clicks + t[5], cost: acc.cost + t[6], conv: acc.conv + t[7], value: acc.value + t[8] }), { impr: 0, clicks: 0, cost: 0, conv: 0, value: 0 });
  const lines = [
    "Search terms report",
    '"January 1, 2026 - January 31, 2026"',
    "Search term,Match type,Added/Excluded,Campaign,Ad group,Currency code,Impr.,Clicks,Cost,Conversions,Conv. value,Cost / conv.",
    ...SAMPLE_TUPLES.map(([term, campaign, adGroup, matchType, impr, clicks, cost, conv, value]) =>
      [term, matchType, "None", campaign, adGroup, "USD", csvNum(impr), csvNum(clicks), csvNum(cost, 2), conv.toFixed(2), value.toFixed(2), conv > 0 ? (cost / conv).toFixed(2) : "--"].join(",")
    ),
    `Total: Search terms,--,--,--,--,--,${csvNum(total.impr)},${csvNum(total.clicks)},${csvNum(total.cost, 2)},${total.conv.toFixed(2)},${total.value.toFixed(2)},--`,
    `Total: Account,--,--,--,--,--,${csvNum(total.impr)},${csvNum(total.clicks)},${csvNum(total.cost, 2)},${total.conv.toFixed(2)},${total.value.toFixed(2)},--`
  ];
  return lines.join("\n") + "\n";
})();

export function run({ csvText = SAMPLE_TERMS_CSV, minSpend = 5, brandTerms = [], maxNgrams = 20 }) {
  const parsed = parseSearchTermsCsv(csvText);
  if (!parsed.ok) throw new RangeError(parsed.error);
  const analysis = analyzeSearchTerms(parsed.rows, {
    minWasteSpend: minSpend, brandWhitelist: brandTerms, periodDays: parsed.meta.periodDays ?? 30
  });
  const { totals, recoverableWaste, zeroConvBleed, overCpaBleed, effectiveCpa, wastePct, bleeders } = analysis;
  const negatives = buildNegatives(analysis, suggestNegatives(analysis, { maxPhrases: maxNgrams }));
  const uploadReady = negatives.length > 0 && negatives.every(n => n.campaign && n.adGroup);
  return {
    totals, recoverableWaste, zeroConvBleed, overCpaBleed, effectiveCpa, wastePct,
    currency: parsed.meta.currency || null, periodDays: parsed.meta.periodDays,
    ngrams: topNgrams(analysis, maxNgrams),
    exactTerms: bleeders.map(({ term, campaign, adGroup, cost, conversions, waste, reason }) =>
      ({ term, campaign, adGroup, cost, conversions, waste, reason })),
    negatives, bulkCsv: exportGoogleAdsNegativesCsv(negatives), uploadReady,
    warnings: negatives.length && !uploadReady ? ["Fill missing campaign and ad group names before importing."] : []
  };
}
