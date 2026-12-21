// Adapted from Beyibo Growth Studio / bidladder.
export const ENGINE_VERSION = "1.0.0";
export const MAX_INPUT_CHARS = 1000000;
export const MAX_INPUT_ROWS = 5000;
const HEADER_SCAN_ROWS = 60;
const DETECT_SLICE = 65536;
const DAY_MS = 86400000;

export const ACTIONS = Object.freeze(["PAUSE", "CUT", "RAISE", "HOLD"]);
const ACTION_ORDER = Object.freeze({ PAUSE: 0, CUT: 1, RAISE: 2, HOLD: 3 });

/* ───────────────────────── Rules ───────────────────────── */

export const DEFAULT_RULES = Object.freeze({
  pauseSpend: 25, // spend ≥ this with 0 trials → PAUSE
  minSpend: 8, // spend < this with < minTrialsToScale trials → HOLD (insufficient data)
  minTaps: 0, // optional for reports that include taps
  minTrialsToScale: 2,
  cutHardAbove: 15,
  cutHardPct: -50,
  cutMidAbove: 12,
  cutMidPct: -20,
  cutSoftAbove: 7,
  cutSoftPct: -10,
  raiseFrom: 4,
  raisePct: 15,
  scalePct: 30,
  minBid: 0.1,
  maxBid: 25,
  brandTerms: [],
  pltvGuard: true,
  pltvMinRatio: 1.2,
  periodDays: 0, // 0 = auto (date column or report date range, else 7)
  negativeMinSpend: 10,
  ngramMinSpend: 15,
  ngramMinTerms: 2
});

function roundTo(value, decimals) {
  const factor = 10 ** decimals;
  return Math.round(Number((value * factor).toPrecision(12))) / factor;
}

export function roundMoney(value) {
  return roundTo(value, 2);
}

export function fmtMoney(value, symbol = "$") {
  if (value === Infinity) return "∞";
  if (value == null || !Number.isFinite(value)) return "—";
  const abs = Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${value < 0 ? "-" : ""}${symbol}${abs}`;
}

export function fmtRatio(value) {
  return value == null || !Number.isFinite(value) ? "—" : `${value.toFixed(2)}×`;
}

export function fmtInt(value) {
  return Number.isFinite(value) ? Math.round(value).toLocaleString("en-US") : "—";
}

/* ───────────────────────── Number & text parsing ───────────────────────── */

const NULL_TOKENS = new Set(["", "-", "--", "---", "—", "–", "n/a", "na", "n.a.", "null", "none", "nan", "#n/a", "#div/0!", "undefined", "∞"]);

/**
 * Locale-tolerant number parser: $ € £ ₺ ¥ ₹ symbols, ISO codes (USD, EUR, GBP, TRY, TL),
 * thousands separators (1,234.56 · 1.234,56 · 1 234,56 · 1'234.56), %, (negatives), "--", "N/A".
 * decimalComma: a lone comma group ("1,234") reads as a decimal comma in EU files.
 */
export function parseNumber(value, { decimalComma = false } = {}) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (value == null || typeof value === "boolean" || typeof value === "object") return null;
  let text = String(value).trim().replace(/[\s\u00A0\u202F\u2009]/g, "");
  if (NULL_TOKENS.has(text.toLowerCase())) return null;
  let negative = false;
  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1);
  }
  text = text.replace(/^(?:US\$|A\$|C\$|USD|EUR|GBP|TRY|TL)/i, "").replace(/(?:USD|EUR|GBP|TRY|TL)$/i, "");
  text = text.replace(/[$€£₺¥₹%]/g, "");
  if (text.startsWith("-") || text.startsWith("\u2212")) {
    negative = !negative;
    text = text.slice(1);
  } else if (text.startsWith("+")) {
    text = text.slice(1);
  }
  text = text.replace(/'/g, "");
  if (!/^[0-9.,]+$/.test(text) || !/[0-9]/.test(text)) return null;
  const lastDot = text.lastIndexOf(".");
  const lastComma = text.lastIndexOf(",");
  if (lastDot >= 0 && lastComma >= 0) {
    text = lastComma > lastDot ? text.replace(/\./g, "").replace(",", ".") : text.replace(/,/g, "");
  } else if (lastComma >= 0) {
    if (!decimalComma && /^\d{1,3}(,\d{3})+$/.test(text)) text = text.replace(/,/g, "");
    else if ((text.match(/,/g) || []).length === 1) text = text.replace(",", ".");
    else return null;
  } else if (lastDot >= 0 && (text.match(/\./g) || []).length > 1) {
    if (/^\d{1,3}(\.\d{3})+$/.test(text)) text = text.replace(/\./g, "");
    else return null;
  } else if (lastDot >= 0 && decimalComma && /^\d{1,3}\.\d{3}$/.test(text)) {
    text = text.replace(".", "");
  }
  const n = Number(text);
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

export function cleanText(value, max = 200) {
  return String(value == null ? "" : value)
    .replace(/[\u0000-\u001F\u007F\u200B-\u200F\u2028\u2029\uFEFF]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

export function normalizeMatchType(value) {
  const text = String(value == null ? "" : value).trim().toLowerCase().replace(/[_-]+/g, " ");
  if (!text || text === "keyword" || text === "--" || text === "n/a") return "";
  if (text.includes("exact")) return "EXACT";
  if (text.includes("broad")) return "BROAD";
  if (/search\s*match|^auto|discovery/.test(text)) return "SEARCH_MATCH";
  return text.toUpperCase().replace(/\s+/g, "_").replace(/[^A-Z0-9_]/g, "").slice(0, 20);
}

function cleanKeyword(value) {
  let text = cleanText(value, 200);
  let inferred = "";
  const bracket = /^\[(.+)\]$/.exec(text);
  if (bracket) {
    text = bracket[1].trim();
    inferred = "EXACT";
  } else if (/^"(.+)"$/.test(text)) {
    text = text.slice(1, -1).trim();
  }
  if (/^(?:--+|—|–|n\/a|#n\/a)$/i.test(text)) text = "";
  return { text, inferred };
}

/* ───────────────────────── CSV / TSV parsing ───────────────────────── */

/** RFC-4180 splitter for one delimiter: quotes, "" escapes, CRLF/LF/CR, multi-line quoted cells. */
export function splitDelimited(text, delimiter = ",", maxRows = Infinity) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  const len = text.length;
  let i = 0;
  while (i < len) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && field.trim() === "") {
      field = "";
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === delimiter) {
      row.push(field);
      field = "";
      i += 1;
      continue;
    }
    if (ch === "\n" || ch === "\r") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      i += 1;
      if (rows.length >= maxRows) return rows;
      continue;
    }
    field += ch;
    i += 1;
  }
  if (inQuotes) rows.unterminated = true;
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const COLUMN_ALIASES = {
  keywordId: ["keywordid"], campaignId: ["campaignid"], adGroupId: ["adgroupid"], status: ["keywordstatus", "status"],
  keyword: ["keyword", "keywords", "keywordtext", "keywordname", "term", "terms", "query", "kw", "targetingkeyword"],
  searchTerm: ["searchterm", "searchterms", "searchtermtext", "searchquery", "searchqueries"],
  campaign: ["campaign", "campaignname", "campaigns", "campaigntitle"],
  adGroup: ["adgroup", "adgroupname", "adgroups", "adset", "adsetname"],
  matchType: ["matchtype", "match", "matchsource", "keywordmatchtype", "matchingtype"],
  avgCpt: ["avgcpt", "averagecpt", "avgcostpertap", "averagecostpertap", "avgcpc", "averagecpc"],
  currentBid: ["currentbid", "maxcpt", "maxcptbid", "bid", "bidamount", "maxbid", "cptbid", "keywordbid", "defaultmaxcptbid", "maxcptbidamount", "currentmaxcpt"],
  spend: ["spend", "cost", "totalspend", "localspend", "amountspent", "spent", "adspend", "totalcost"],
  impressions: ["impressions", "impression", "impr", "imps"],
  taps: ["taps", "tap", "clicks", "click"],
  installs: ["installs", "install", "downloads", "download", "totalinstalls", "newdownloads", "tapinstalls", "appinstalls"],
  trials: ["trials", "trial", "starttrial", "starttrials", "trialstarts", "trialstart", "trialstarted", "freetrials", "freetrial", "conversions", "conversion"],
  revenue: ["revenue", "totalrevenue", "proceeds", "sales", "iaprevenue", "purchaserevenue"],
  pltv: ["pltv", "predictedltv", "ltv", "predictedrevenue"],
  date: ["date", "day", "reportdate"]
};
const ALIAS_INDEX = new Map();
for (const [field, aliases] of Object.entries(COLUMN_ALIASES)) aliases.forEach((alias) => ALIAS_INDEX.set(alias, field));

const APPLE_HEADER_HINTS = new Set(["avgcpt", "avgcpa", "maxcptbid", "ttr", "matchsource", "adgroupname", "campaignname", "keywordstatus", "taps", "cr", "tapinstalls", "tapthroughrate", "conversionrate", "defaultmaxcptbid", "newdownloads", "redownloads"]);
const APPLE_PREAMBLE_RE = /report\s*name|date\s*range|time\s*zone|currency|organi[sz]ation|apple|search\s*ads|campaign\s*group/i;

export function normalizeHeader(cell) {
  return String(cell == null ? "" : cell).slice(0, 200)
    .toLowerCase()
    .replace(/\([^)]*\)/g, "")
    .replace(/\[[^\]]*\]/g, "")
    .replace(/[^a-z0-9]/g, "");
}

export function mapColumns(cells) {
  const map = {};
  (cells || []).forEach((cell, index) => {
    const field = ALIAS_INDEX.get(normalizeHeader(cell));
    if (field && map[field] === undefined) map[field] = index;
  });
  return map;
}

function headerScore(cells) {
  const map = mapColumns(cells);
  if (map.keyword === undefined && map.searchTerm === undefined) return 0;
  const fields = Object.keys(map).length;
  return fields >= 2 ? fields : 0;
}

function findHeader(rows) {
  let best = { index: -1, score: 0 };
  const limit = Math.min(rows.length, HEADER_SCAN_ROWS);
  for (let i = 0; i < limit; i += 1) {
    const score = headerScore(rows[i]);
    if (score > best.score) best = { index: i, score };
  }
  return best;
}

export function detectLayout(text) {
  const head = text.slice(0, DETECT_SLICE);
  let best = null;
  for (const delimiter of ["\t", ",", ";", "|"]) {
    const rows = splitDelimited(head, delimiter, HEADER_SCAN_ROWS);
    const found = findHeader(rows);
    if (found.index >= 0 && (!best || found.score > best.score)) best = { delimiter, headerIndex: found.index, score: found.score };
  }
  return best;
}

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

export function extractDates(text, max = 4) {
  const out = [];
  const re = /(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})\/(\d{1,2})\/(\d{4})|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/gi;
  let match;
  while ((match = re.exec(String(text || ""))) && out.length < max) {
    let ms;
    if (match[1]) ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    else if (match[4]) ms = Date.UTC(Number(match[6]), Number(match[4]) - 1, Number(match[5]));
    else ms = Date.UTC(Number(match[9]), MONTHS[match[7].toLowerCase().slice(0, 3)], Number(match[8]));
    if (Number.isFinite(ms)) out.push(ms);
  }
  return out;
}

function spanDays(first, last) {
  const days = Math.round(Math.abs(last - first) / DAY_MS) + 1;
  return days >= 1 && days <= 366 ? days : null;
}

const CURRENCY_CODES = { USD: "$", EUR: "€", GBP: "£", TRY: "₺", TL: "₺" };

function detectCurrency(preambleText, table, start, indices) {
  const code = /currency\W{0,3}(USD|EUR|GBP|TRY|TL)\b/i.exec(preambleText);
  if (code) return CURRENCY_CODES[code[1].toUpperCase()];
  for (let i = start; i < Math.min(table.length, start + 200); i += 1) {
    for (const index of indices) {
      const cell = String(table[i][index] ?? "");
      const symbol = /[$€£₺]/.exec(cell);
      if (symbol) return symbol[0];
      const iso = /\b(USD|EUR|GBP|TRY)\b/i.exec(cell);
      if (iso) return CURRENCY_CODES[iso[1].toUpperCase()];
    }
  }
  return "$";
}

function detectDecimalComma(table, start, indices) {
  let comma = 0;
  let dot = 0;
  for (let i = start; i < Math.min(table.length, start + 200); i += 1) {
    for (const index of indices) {
      const value = String(table[i][index] ?? "").replace(/[^\d.,]/g, "");
      if (/,\d{1,2}$/.test(value)) comma += 1;
      else if (/\.\d{1,2}$/.test(value)) dot += 1;
    }
  }
  return comma > dot;
}

function detectFormat({ delimiter, preamble, headerCells }) {
  const preambleText = preamble.map((row) => row.join(" ")).join(" ");
  const rawHeaders = headerCells.join(" ");
  if (/airbridge/i.test(preambleText) || /\((?:app|web|channel)\)/i.test(rawHeaders)) return "airbridge";
  const appleHits = headerCells.filter((cell) => APPLE_HEADER_HINTS.has(normalizeHeader(cell))).length;
  if ((preamble.length && APPLE_PREAMBLE_RE.test(preambleText)) || appleHits >= 2) return "apple-ads";
  return delimiter === "\t" ? "spreadsheet" : "csv";
}

const TOTAL_RE = /^(?:(?:grand|sub)\s*)?(?:totals?|summary)(?:\s*[:：].*)?$/i;
const isSummary = (...fields) => fields.some((value) => TOTAL_RE.test(value));

/** Apple exports may arrive as UTF-16 TSV, including BOM-less files. */
export function decodeBuffer(buffer) {
  const b = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const le = (b[0] === 0xff && b[1] === 0xfe) || (b[1] === 0 && b[3] === 0);
  const be = b[0] === 0xfe && b[1] === 0xff;
  return new TextDecoder(le ? "utf-16le" : be ? "utf-16be" : "utf-8").decode(b);
}

function rowKey(campaign, adGroup, keyword, matchType) {
  return JSON.stringify([campaign, adGroup, keyword, matchType].map((part) => String(part || "").toLowerCase()));
}

function emptyUnit(base) {
  return { ...base, currentBid: null, bidDate: null, avgCost: 0, avgTaps: 0, avgCpt: null, spend: 0, impressions: 0, taps: 0, installs: 0, trials: 0, revenue: null, pltv: null, sourceRows: 0 };
}

function addMetrics(unit, rec) {
  if (unit.ids && unit.ids.some((id, i) => id !== rec.ids[i])) unit.conflict = true;
  unit.ids = rec.ids;
  if (rec.inactive) unit.inactive = true;
  if (rec.incompleteTrials) unit.incompleteTrials = true;
  if (rec.missingKeyword) unit.missingKeyword = true;
  unit.spend += rec.spend;
  unit.impressions += rec.impressions;
  unit.taps += rec.taps;
  unit.installs += rec.installs;
  unit.trials += rec.trials;
  if (rec.revenue != null) unit.revenue = (unit.revenue || 0) + rec.revenue;
  if (rec.pltv != null) unit.pltv = (unit.pltv || 0) + rec.pltv;
  // A dated bid outranks an undated one. Last valid row breaks same-day ties.
  if (rec.currentBid > 0 && (unit.bidDate == null || (rec.bidDate != null && rec.bidDate >= unit.bidDate))) {
    unit.currentBid = rec.currentBid;
    unit.bidDate = rec.bidDate;
  }
  if (rec.avgCpt > 0) {
    unit.avgCpt = rec.avgCpt;
    unit.avgCost += rec.avgCpt * rec.taps;
    unit.avgTaps += rec.taps;
  }
  unit.sourceRows += 1;
}

function finishUnit(unit) {
  // If only some days carry an average, derive it from total spend and taps.
  if (unit.taps > 0) unit.avgCpt = unit.avgTaps === unit.taps ? unit.avgCost / unit.taps : null;
  delete unit.avgCost;
  delete unit.avgTaps;
  unit.spend = roundMoney(unit.spend);
  unit.trials = roundTo(unit.trials, 6);
  unit.installs = roundTo(unit.installs, 2);
  if (unit.revenue != null) unit.revenue = roundMoney(unit.revenue);
  if (unit.pltv != null) unit.pltv = roundMoney(unit.pltv);
  return unit;
}

/**
 * Smart Apple Ads / Airbridge / MMP / pasted-spreadsheet parser.
 * Returns { ok, rows, terms, format, delimiter, headerIndex, columns, periodDays, currency, warnings, … }
 * or { ok: false, error }.
 */
export function parseKeywordCsv(input, options = {}) {
  const fail = (error) => ({ ok: false, error, rows: [], terms: [], warnings: [] });
  let text = input instanceof ArrayBuffer || input instanceof Uint8Array ? decodeBuffer(input) : String(input ?? "");
  if (!text.trim()) return fail("The file is empty");
  if (text.length > MAX_INPUT_CHARS) return fail("CSV exceeds 1,000,000 UTF-16 units");
  text = text.replace(/^\uFEFF/, "");
  const maxRows = Math.max(1, Math.min(MAX_INPUT_ROWS, Number(options.maxRows) || MAX_INPUT_ROWS));

  const layout = detectLayout(text);
  if (!layout) return fail("No keyword or search-term column found");
  const { delimiter, headerIndex } = layout;
  const table = splitDelimited(text, delimiter, headerIndex + 1 + maxRows + 1);
  if (table.unterminated) return fail("Unclosed CSV quote.");
  const headerCells = table[headerIndex].map((cell) => cleanText(cell, 120));
  const map = mapColumns(headerCells);
  const preamble = table.slice(0, headerIndex).filter((row) => row.some((cell) => String(cell).trim()));
  const preambleText = preamble.map((row) => row.join(" ")).join(" \n ");
  const warnings = [];

  if (map.spend === undefined) return fail("No spend or cost column found");
  let conversionField = "trials";
  if (map.trials === undefined) {
    if (map.installs === undefined) return fail("No trials, conversions or installs column found");
    conversionField = "installs";
    warnings.push("No trials column — installs are used as the conversion event");
  }
  if (map.currentBid === undefined) warnings.push("No bid column — estimates use Avg CPT or spend per tap. Verify Max CPT before applying changes.");

  const start = headerIndex + 1;
  const moneyIndices = ["spend", "currentBid", "avgCpt", "revenue", "pltv"].map((field) => map[field]).filter((index) => index !== undefined);
  const decimalComma = detectDecimalComma(table, start, moneyIndices);
  const currency = detectCurrency(preambleText, table, start, moneyIndices);
  const numberOptions = { decimalComma };
  const hasKeywordColumn = map.keyword !== undefined;
  const hasSearchTerms = hasKeywordColumn && map.searchTerm !== undefined;

  const records = [];
  const dateStamps = [];
  let dataRows = 0;
  let skippedRows = 0;
  let truncated = false;
  let boundedSpend = 0;

  for (let i = start; i < table.length; i += 1) {
    const cells = table[i];
    if (!cells.some((cell) => String(cell).trim())) continue;
    if (dataRows >= maxRows) {
      truncated = true;
      break;
    }
    dataRows += 1;
    const get = (field) => (map[field] === undefined ? "" : cells[map[field]] ?? "");
    const num = (field) => parseNumber(get(field), numberOptions);
    const keyword = cleanKeyword(get("keyword"));
    const searchTerm = cleanKeyword(get("searchTerm"));
    const campaign = cleanText(get("campaign"));
    const textValue = keyword.text || searchTerm.text;
    const adGroup = cleanText(get("adGroup"));
    if (!textValue || isSummary(keyword.text, searchTerm.text, campaign, adGroup, cleanText(cells[0]))) {
      skippedRows += 1;
      continue;
    }
    if (["keyword", "searchTerm", "campaign", "adGroup"].some(k => get(k).length > 200))
      return fail("Keyword, term or account label exceeds 200 characters.");
    const nonNeg = (field) => Math.max(0, num(field) ?? 0);
    const bounded = /^<\s*0[.,]01(?:\s*[^\d]*)?$/.test(get("spend").trim());
    if (bounded) boundedSpend += 1;
    const bid = num("currentBid");
    const conversions = num(conversionField);
    if ((!bounded && num("spend") == null) || num("spend") < 0 || num("spend") > 1e10 ||
        conversions < 0 || conversions > 1e10 || /%/.test(get("spend") + get(conversionField)))
      return fail("Invalid spend or conversions on row " + (i + 1));
    const rec = {
      ids: [get("keywordId"), get("campaignId"), get("adGroupId")].map(v => v.trim()),
      inactive: Boolean(get("status") && !/^(active|enabled|running)$/i.test(get("status").trim())),
      campaign: campaign || "(no campaign)",
      adGroup,
      keyword: hasKeywordColumn ? keyword.text : searchTerm.text,
      searchTerm: hasSearchTerms ? searchTerm.text : "",
      matchType: normalizeMatchType(get("matchType")) || keyword.inferred || searchTerm.inferred,
      currentBid: bid > 0 ? roundMoney(bid) || null : null,
      avgCpt: num("avgCpt"),
      spend: nonNeg("spend"),
      impressions: nonNeg("impressions"),
      taps: nonNeg("taps"),
      installs: nonNeg("installs"),
      trials: Math.max(0, conversions ?? 0),
      incompleteTrials: conversions == null && nonNeg("spend") > 0,
      revenue: num("revenue"),
      pltv: num("pltv")
    };
    if (!rec.keyword) {
      rec.keyword = searchTerm.text;
      rec.missingKeyword = true;
    }
    if (map.date !== undefined) {
      const stamp = extractDates(get("date"), 1)[0];
      if (Number.isFinite(stamp)) {
        rec.bidDate = stamp;
        dateStamps.push(stamp);
      }
    }
    records.push(rec);
  }

  if (!records.length) return fail("No keyword rows found under the header row");
  if (boundedSpend) warnings.push(`${boundedSpend} spend values below 0.01 counted as zero`);
  if (truncated) return fail("Split reports over 5000 rows.");

  const rowMap = new Map();
  const termMap = new Map();
  for (const rec of records) {
    const key = rowKey(rec.campaign, rec.adGroup, rec.keyword, rec.matchType);
    let row = rowMap.get(key);
    if (!row) {
      row = emptyUnit({
        id: key,
        parentId: key,
        campaign: rec.campaign,
        adGroup: rec.adGroup,
        keyword: rec.keyword,
        term: rec.keyword,
        matchType: rec.matchType,
        isSearchTerm: !hasKeywordColumn || rec.matchType === "SEARCH_MATCH"
      });
      rowMap.set(key, row);
    }
    addMetrics(row, rec);
    if (hasSearchTerms && rec.searchTerm) {
      const termKey = `${rowKey(rec.campaign, rec.adGroup, rec.searchTerm, "")} | ${key}`;
      let term = termMap.get(termKey);
      if (!term) {
        term = emptyUnit({
          id: `term: ${termKey}`,
          parentId: key,
          campaign: rec.campaign,
          adGroup: rec.adGroup,
          keyword: rec.keyword,
          term: rec.searchTerm,
          matchType: rec.matchType,
          isSearchTerm: true
        });
        termMap.set(termKey, term);
      }
      addMetrics(term, rec);
    }
  }
  const rows = [...rowMap.values()].map(finishUnit);
  const terms = hasSearchTerms ? [...termMap.values()].map(finishUnit) : rows;
  if (rows.some((r) => r.incompleteTrials)) warnings.push("Missing conversion values — affected bids held for review");
  if (rows.some((r) => r.missingKeyword)) warnings.push("Missing keyword names — review search terms without changing bids");

  let periodDays = null;
  let periodSource = "default";
  if (dateStamps.length) {
    periodDays = spanDays(Math.min(...dateStamps), Math.max(...dateStamps));
    if (periodDays) periodSource = "date-column";
  }
  if (!periodDays) {
    const range = preamble.find((cells) => /date\s*range/i.test(cells.join(" ")));
    const dates = extractDates(range ? range.join(" ") : preambleText, 2);
    if (dates.length === 2) {
      periodDays = spanDays(dates[0], dates[1]);
      if (periodDays) periodSource = "report-range";
    }
  }
  if (!periodDays) periodDays = 7;

  const columns = {};
  for (const [field, index] of Object.entries(map)) columns[field] = headerCells[index];
  const merged = records.length - rows.length;
  if (merged > 0 && !hasSearchTerms && periodSource !== "date-column") warnings.push(`${merged} duplicate rows were merged`);

  return {
    ok: true,
    format: detectFormat({ delimiter, preamble, headerCells }),
    delimiter,
    headerIndex,
    preambleRows: preamble.length,
    columns,
    rows,
    terms,
    hasSearchTerms,
    conversionField,
    pltvMode: rows.some((row) => row.revenue != null || row.pltv != null),
    periodDays,
    periodSource,
    currency,
    decimalComma,
    totalDataRows: dataRows,
    recordCount: records.length,
    skippedRows,
    warnings
  };
}

function numOrNull(value) {
  const n = typeof value === "number" ? value : parseNumber(value);
  return Number.isFinite(n) ? n : null;
}

function nonNegative(value) {
  const n = numOrNull(value);
  return n == null ? 0 : Math.max(0, n);
}

/** Accepts parser rows or loose objects ({ keyword, spend, trials, current_bid, … }). */
export function coerceRow(input) {
  const o = input && typeof input === "object" ? input : {};
  const keyword = cleanText(o.keyword ?? o.search_term ?? o.searchTerm ?? o.term ?? "");
  const term = cleanText(o.term ?? o.searchTerm ?? o.search_term ?? "") || keyword;
  const campaign = cleanText(o.campaign ?? o.campaign_name ?? "");
  const adGroup = cleanText(o.adGroup ?? o.ad_group ?? "");
  const matchType = normalizeMatchType(o.matchType ?? o.match_type ?? "");
  const bid = numOrNull(o.currentBid ?? o.current_bid ?? o.maxCptBid ?? o.max_cpt_bid ?? o.max_cpt ?? o.bid);
  const id = o.id ? String(o.id).slice(0, 700) : rowKey(campaign, adGroup, keyword, matchType);
  return {
    id,
    parentId: o.parentId ? String(o.parentId).slice(0, 700) : id,
    campaign,
    adGroup,
    keyword: keyword || term,
    term,
    matchType,
    isSearchTerm: o.isSearchTerm != null ? Boolean(o.isSearchTerm) : matchType === "SEARCH_MATCH",
    currentBid: bid > 0 ? roundMoney(bid) || null : null,
    bidDate: Number.isFinite(o.bidDate) ? o.bidDate : extractDates(o.date ?? o.day, 1)[0] ?? null,
    avgCpt: numOrNull(o.avgCpt ?? o.avg_cpt ?? o.avgCpc),
    incompleteTrials: Boolean(o.incompleteTrials),
    missingKeyword: Boolean(o.missingKeyword),
    spend: roundMoney(nonNegative(o.spend ?? o.cost)),
    impressions: nonNegative(o.impressions),
    taps: nonNegative(o.taps ?? o.clicks),
    installs: nonNegative(o.installs ?? o.downloads),
    trials: nonNegative(o.trials ?? o.start_trial ?? o.conversions),
    revenue: numOrNull(o.revenue),
    pltv: numOrNull(o.pltv)
  };
}

/* ───────────────────────── Bid ladder ───────────────────────── */

function tierReason(tier, cpt, trials, spend, rules, money) {
  switch (tier) {
    case "cut-hard":
      return cpt === Infinity ? `${money(spend)} spent, 0 trials` : `Cost/trial ${money(cpt)} > ${money(rules.cutHardAbove)}`;
    case "cut-mid":
      return `Cost/trial ${money(cpt)} in ${money(rules.cutMidAbove)}–${money(rules.cutHardAbove)}`;
    case "cut-soft":
      return `Cost/trial ${money(cpt)} in ${money(rules.cutSoftAbove)}–${money(rules.cutMidAbove)}`;
    case "raise":
      return `Cost/trial ${money(cpt)} in ${money(rules.raiseFrom)}–${money(rules.cutSoftAbove)}`;
    default:
      return `Cost/trial ${money(cpt)} < ${money(rules.raiseFrom)} with ${fmtInt(trials)} trials`;
  }
}

function evaluateRow(row, rules, guard, symbol) {
  const useAverage = row.avgCpt > 0 && roundMoney(row.avgCpt) > 0;
  const estimate = useAverage ? row.avgCpt : row.taps > 0 ? row.spend / row.taps : null;
  const currentBid = row.currentBid ?? (estimate > 0 ? roundMoney(estimate) || null : null);
  const bidSource = row.currentBid ? "Max CPT" : currentBid ? (useAverage ? "Avg CPT" : "spend/taps") : null;
  const money = (value) => fmtMoney(value, symbol);
  const { spend, trials } = row;
  const cpt = trials > 0 ? spend / trials : spend > 0 ? Infinity : null;
  const value = row.pltv != null ? row.pltv : row.revenue;
  const pltvRatio = value != null && spend > 0 ? roundTo(value / spend, 4) : null;
  const base = {
    id: row.id, ids: row.ids,
    campaign: row.campaign,
    adGroup: row.adGroup,
    keyword: row.keyword,
    matchType: row.matchType,
    currentBid,
    bidSource,
    newBid: currentBid,
    impressions: row.impressions,
    deltaPct: 0,
    spend,
    taps: row.taps,
    installs: row.installs,
    trials,
    revenue: row.revenue,
    pltv: row.pltv,
    cpt: cpt === null ? null : cpt === Infinity ? Infinity : roundMoney(cpt),
    pltvRatio,
    protected: false,
    clamped: false,
    bidWaste: 0
  };
  const hold = (tier, reason, extra = {}) => ({ ...base, action: "HOLD", tier, reason, ...extra });
  if (row.brandProtected || guard(row)) return hold("protected", "Protected brand", { protected: true });
  if (row.conflict || row.inactive) return hold("inactive", "Inactive keyword or conflicting IDs");
  if (row.taps < rules.minTaps) return hold("low-taps", "Below the minimum click count");

  if (row.incompleteTrials) return hold("missing-trials", "Conversion data incomplete — check the export");
  if (row.missingKeyword) return hold("missing-keyword", "Search term without a target keyword — review manually");

  const profitable = rules.pltvGuard && pltvRatio != null && pltvRatio >= rules.pltvMinRatio;
  if (trials === 0 && spend >= rules.pauseSpend) {
    if (profitable) return hold("pltv-guard", `pLTV/Cost ${fmtRatio(pltvRatio)} ≥ ${fmtRatio(rules.pltvMinRatio)} — pause skipped`);
    return { ...base, action: "PAUSE", tier: "pause", reason: `Zero-trial bleed: ${money(spend)} spent, 0 trials`, bidWaste: spend };
  }
  if (spend <= 0) return hold("no-spend", "No spend in this window");

  if (spend < rules.minSpend && trials < rules.minTrialsToScale) {
    return hold("low-spend", `Low data: ${money(spend)} spend, ${fmtInt(trials)} ${trials === 1 ? "trial" : "trials"} (under ${money(rules.minSpend)} guard)`);
  }

  let tier;
  let pct;
  if (cpt > rules.cutHardAbove) [tier, pct] = ["cut-hard", rules.cutHardPct];
  else if (cpt > rules.cutMidAbove) [tier, pct] = ["cut-mid", rules.cutMidPct];
  else if (cpt > rules.cutSoftAbove) [tier, pct] = ["cut-soft", rules.cutSoftPct];
  else if (cpt >= rules.raiseFrom) [tier, pct] = ["raise", rules.raisePct];
  else if (trials >= rules.minTrialsToScale) [tier, pct] = ["scale", rules.scalePct];
  else return hold("scale-wait", `Cost/trial ${money(cpt)} but only ${fmtInt(trials)} trial — needs ${rules.minTrialsToScale} to scale`);

  if (currentBid > rules.maxBid && rules.tapCap) {
    if (profitable) return hold("pltv-guard", "Revenue guard overrides tap cap");
    const newBid = roundMoney(Math.min(rules.maxBid, currentBid * (1 + Math.min(0, pct) / 100)));
    return { ...base, action: "CUT", newBid, tier: "tap-cap", clamped: true,
      deltaPct: roundTo((newBid / currentBid - 1) * 100, 1), reason: "Bid above target CPT",
      bidWaste: roundMoney(Math.max(0, spend - trials * rules.cutSoftAbove)) };
  }
  const isCut = pct < 0;
  const reason = tierReason(tier, cpt, trials, spend, rules, money);
  if (isCut && profitable) return hold("pltv-guard", `pLTV/Cost ${fmtRatio(pltvRatio)} ≥ ${fmtRatio(rules.pltvMinRatio)} — cut skipped (${reason})`);
  if (currentBid == null) return hold("no-bid", `No usable Max CPT, Avg CPT or taps — ${reason}`);

  const current = currentBid;
  let next = roundMoney(current * (1 + pct / 100));
  let clamped = false;
  if (next > rules.maxBid) {
    next = rules.maxBid;
    clamped = true;
  }
  if (next < rules.minBid) {
    next = rules.minBid;
    clamped = true;
  }
  if (isCut && next > current) next = current;
  if (!isCut && next < current) next = current;
  if (roundMoney(next) === roundMoney(current)) {
    return hold(isCut ? "clamp-min" : "clamp-max", isCut ? `At ${money(rules.minBid)} min bid — ${reason}` : `At ${money(rules.maxBid)} max bid — ${reason}`, { clamped: true });
  }
  const bidWaste = isCut ? (trials > 0 ? Math.max(0, spend - trials * rules.cutSoftAbove) : spend) : 0;
  return {
    ...base,
    action: isCut ? "CUT" : "RAISE",
    tier,
    newBid: next,
    deltaPct: roundTo(((next - current) / current) * 100, 1),
    clamped,
    reason: clamped ? `${reason} · clamped to ${money(next)}` : reason,
    bidWaste: roundMoney(bidWaste)
  };
}

export function sortActions(actions) {
  return [...(actions || [])].sort((a, b) => {
    const order = (ACTION_ORDER[a.action] ?? 9) - (ACTION_ORDER[b.action] ?? 9);
    if (order) return order;
    const waste = (b.waste ?? b.bidWaste ?? 0) - (a.waste ?? a.bidWaste ?? 0);
    if (waste) return waste;
    if (a.action === "RAISE" && b.trials !== a.trials) return b.trials - a.trials;
    if (b.spend !== a.spend) return b.spend - a.spend;
    return String(a.keyword).localeCompare(String(b.keyword));
  });
}

function evaluateUnits(units, rules, currency) {
  const guard = brandGuard(rules.brandTerms);
  return sortActions(units.map((row) => {
    const action = evaluateRow(row, rules, guard, currency);
    if (action.bidSource && action.bidSource !== "Max CPT") {
      action.reason += ` · Bid estimated from ${action.bidSource}. Verify Max CPT before applying.`;
    }
    return action;
  }));
}

/* ───────────────────────── Negative keywords ───────────────────────── */

export const WRONG_INTENT_TOKENS = Object.freeze([
  "free", "mod", "apk", "hack", "crack", "buy", "fake", "cheat", "login", "delete account", "cancel", "customer service"
]);

const STOPWORDS = new Set([
  "a", "an", "the", "and", "or", "for", "to", "of", "in", "on", "at", "by", "with", "without", "my", "me", "your", "you",
  "i", "is", "it", "how", "what", "best", "top", "app", "apps", "application", "ios", "iphone", "ipad", "new", "vs",
  "like", "near", "from", "all", "one", "get", "can", "do", "that", "this", "online"
]);

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const INTENT_MATCHERS = WRONG_INTENT_TOKENS.map((token) => ({
  token,
  re: new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(token).replace(/ /g, "\\s+")}($|[^\\p{L}\\p{N}])`, "iu")
}));

/** Whole-word wrong-intent tokens in a search term ("free" matches "free app", never "freedom"). */
export function wrongIntentTokens(text) {
  const value = String(text || "");
  return INTENT_MATCHERS.filter(({ re }) => re.test(value)).map(({ token }) => token);
}

export function tokenize(text) {
  return String(text || "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** Unigrams (≥3 chars, not stopwords, not numbers) and bigrams of two content words. */
export function ngramsOf(text) {
  const tokens = tokenize(text);
  const out = new Set();
  const content = (token) => token.length >= 3 && !STOPWORDS.has(token) && !/^\d+$/.test(token);
  tokens.forEach((token, index) => {
    if (content(token)) out.add(token);
    const next = tokens[index + 1];
    if (next && content(token) && content(next)) out.add(`${token} ${next}`);
  });
  return [...out];
}

/**
 * Negative candidates from search terms (search-term column, Search Match rows, or a
 * search-term-only file). Owned EXACT/BROAD keywords are never negated — the ladder pauses them.
 *   term  → EXACT negative: 0 trials and (wrong-intent token or spend ≥ negativeMinSpend)
 *   ngram → BROAD negative: in ≥ ngramMinTerms terms, 0 trials, spend ≥ ngramMinSpend, never in a converting row
 */
export function detectNegativeCandidates(rows, rulesInput = DEFAULT_RULES, options = {}) {
  const rules = { ...DEFAULT_RULES, ...rulesInput };
  const guard = brandGuard(rules.brandTerms);
  const money = (value) => fmtMoney(value, options.currency || "$");
  const list = (Array.isArray(rows) ? rows : []).map(coerceRow);
  const context = Array.isArray(options.allRows) ? options.allRows.map(coerceRow) : [];

  const safe = new Set(rules.brandTerms.flatMap(ngramsOf));
  const owned = new Set();
  const converting = new Set();
  const profitable = (r) => rules.pltvGuard && r.spend > 0 && (r.pltv ?? r.revenue ?? 0) / r.spend >= rules.pltvMinRatio;
  for (const row of [...list, ...context]) {
    if (!row.isSearchTerm && ["EXACT", "BROAD"].includes(row.matchType)) {
      owned.add(rowKey(row.campaign, row.adGroup, row.keyword, ""));
    }
    if (row.incompleteTrials || row.trials > 0 || profitable(row) || guard(row)) {
      converting.add(rowKey(row.campaign, row.adGroup, row.term, ""));
      ngramsOf(row.term).forEach((gram) => safe.add(gram));
      ngramsOf(row.keyword).forEach((gram) => safe.add(gram));
    }
  }

  const eligible = list.filter((row) => {
    if (!row.isSearchTerm || row.incompleteTrials || guard(row) || isSummary(row.campaign, row.adGroup, row.keyword, row.term)) return false;
    const key = rowKey(row.campaign, row.adGroup, row.term, "");
    return !owned.has(key) && !converting.has(key) && row.taps >= rules.minTaps;
  });
  const termCandidates = [];
  for (const row of eligible) {
    if (row.trials > 0 || row.spend <= 0) continue;
    const intents = wrongIntentTokens(row.term);
    const bleed = row.spend >= rules.negativeMinSpend;
    if (!intents.length && !bleed) continue;
    const reasons = [];
    if (intents.length) reasons.push(`Wrong intent: ${intents.join(", ")}`);
    if (bleed) reasons.push(`Zero-trial bleed: ${money(row.spend)}, 0 trials`);
    termCandidates.push({
      id: `neg-term: ${row.id}`,
      kind: "term",
      text: row.term,
      matchType: "EXACT",
      campaign: row.campaign,
      adGroup: row.adGroup,
      campaigns: [row.campaign],
      spend: row.spend,
      taps: row.taps,
      trials: 0,
      termCount: 1,
      intents,
      reasons,
      termIds: [row.id]
    });
  }

  const grams = new Map();
  for (const row of eligible) {
    for (const gram of ngramsOf(row.term)) {
      const entry = grams.get(gram) || { gram, rows: [], spend: 0, taps: 0, trials: 0, campaigns: new Set() };
      entry.rows.push(row);
      entry.spend += row.spend;
      entry.taps += row.taps;
      entry.trials += row.trials;
      entry.campaigns.add(row.campaign);
      grams.set(gram, entry);
    }
  }
  const flagged = [...grams.values()].filter((entry) =>
    !safe.has(entry.gram) && entry.trials === 0 && entry.rows.length >= rules.ngramMinTerms && entry.spend >= rules.ngramMinSpend
  );
  const flaggedSet = new Set(flagged.map((entry) => entry.gram));
  const ngramCandidates = flagged
    .filter((entry) => !entry.gram.includes(" ") || !entry.gram.split(" ").some((part) => flaggedSet.has(part)))
    .map((entry) => {
      const campaigns = [...entry.campaigns].sort();
      return {
        id: `neg-ngram: ${entry.gram}`,
        kind: "ngram",
        text: entry.gram,
        matchType: "BROAD",
        campaign: campaigns.join(", "),
        adGroup: "",
        campaigns,
        spend: roundMoney(entry.spend),
        taps: entry.taps,
        trials: 0,
        termCount: entry.rows.length,
        intents: wrongIntentTokens(entry.gram),
        reasons: [`Bleeding n-gram: ${entry.rows.length} terms, ${money(entry.spend)}, 0 trials`],
        termIds: entry.rows.map((row) => row.id)
      };
    });

  const bySpend = (a, b) => b.spend - a.spend || a.text.localeCompare(b.text);
  return [...ngramCandidates.sort(bySpend), ...termCandidates.sort(bySpend)];
}

/* ───────────────────────── Analysis ───────────────────────── */

function attributeWaste(actions, negatives, terms, periodDays) {
  const factor = 7 / periodDays;
  const termById = new Map(terms.map((term) => [term.id, term]));
  const negativeByParent = new Map();
  const seen = new Set();
  for (const candidate of negatives) {
    candidate.weeklyWaste = roundMoney(candidate.spend * factor);
    for (const id of candidate.termIds) {
      if (seen.has(id)) continue;
      seen.add(id);
      const term = termById.get(id);
      if (!term) continue;
      const parent = term.parentId || term.id;
      negativeByParent.set(parent, (negativeByParent.get(parent) || 0) + (Number(term.spend) || 0));
    }
  }
  for (const action of actions) {
    const negativeSpend = negativeByParent.get(action.id) || 0;
    action.negativeWaste = roundMoney(negativeSpend);
    action.waste = roundMoney(Math.min(action.spend, action.bidWaste + negativeSpend));
    action.weeklyWaste = roundMoney(action.waste * factor);
  }
}

/** KPI block for any (filtered) slice of actions + negatives. */
export function summarizeAnalysis(actions, negatives = [], { periodDays = 7, currency = "$", pltvMode = false } = {}) {
  const counts = { PAUSE: 0, CUT: 0, RAISE: 0, HOLD: 0 };
  let totalSpend = 0;
  let totalTrials = 0;
  let totalTaps = 0;
  let totalInstalls = 0;
  let valueTotal = 0;
  let valueSpend = 0;
  let weeklyWaste = 0;
  let waste = 0;
  let protectedCount = 0;
  const campaigns = new Map();
  for (const action of actions) {
    counts[action.action] = (counts[action.action] || 0) + 1;
    totalSpend += action.spend;
    totalTrials += action.trials;
    totalTaps += action.taps;
    totalInstalls += action.installs;
    weeklyWaste += action.weeklyWaste || 0;
    waste += action.waste || 0;
    if (action.protected) protectedCount += 1;
    const value = action.pltv != null ? action.pltv : action.revenue;
    if (value != null) {
      valueTotal += value;
      valueSpend += action.spend;
    }
    const entry = campaigns.get(action.campaign) || { campaign: action.campaign, spend: 0, trials: 0, rows: 0, protectedRows: 0, weeklyWaste: 0, counts: { PAUSE: 0, CUT: 0, RAISE: 0, HOLD: 0 } };
    entry.spend += action.spend;
    entry.trials += action.trials;
    entry.rows += 1;
    entry.weeklyWaste += action.weeklyWaste || 0;
    entry.counts[action.action] += 1;
    if (action.protected) entry.protectedRows += 1;
    campaigns.set(action.campaign, entry);
  }
  const byCampaign = [...campaigns.values()]
    .map((entry) => ({
      ...entry,
      spend: roundMoney(entry.spend),
      weeklyWaste: roundMoney(entry.weeklyWaste),
      cpt: entry.trials > 0 ? roundMoney(entry.spend / entry.trials) : null,
      protected: entry.rows > 0 && entry.protectedRows === entry.rows
    }))
    .sort((a, b) => b.spend - a.spend || a.campaign.localeCompare(b.campaign));
  return {
    rowCount: actions.length,
    negativeCount: negatives.length,
    totalSpend: roundMoney(totalSpend),
    totalTrials: roundTo(totalTrials, 2),
    totalTaps,
    totalInstalls: roundTo(totalInstalls, 2),
    avgCpt: totalTrials > 0 ? roundMoney(totalSpend / totalTrials) : null,
    pltvRatio: pltvMode && valueSpend > 0 ? roundTo(valueTotal / valueSpend, 4) : null,
    weeklyWaste: roundMoney(weeklyWaste),
    waste: roundMoney(waste),
    counts,
    protectedCount,
    periodDays,
    currency,
    pltvMode,
    campaigns: byCampaign.map((entry) => entry.campaign),
    byCampaign
  };
}

/** Full analysis for a parsed dataset. */
export function analyzeKeywords(parsed, rulesInput = DEFAULT_RULES) {
  const rules = { ...DEFAULT_RULES, ...rulesInput };
  const rows = parsed.rows;
  const terms = Array.isArray(parsed?.terms) && parsed.terms !== parsed.rows ? parsed.terms : rows;
  const currency = parsed?.currency || "$";
  const periodDays = rules.periodDays > 0 ? rules.periodDays : Number(parsed?.periodDays) > 0 ? Number(parsed.periodDays) : 7;
  const actions = evaluateUnits(rows, rules, currency);
  const negatives = detectNegativeCandidates(terms, rules, { currency, allRows: terms === rows ? null : rows });
  attributeWaste(actions, negatives, terms.map(coerceRow), periodDays);
  const sorted = sortActions(actions);
  const pltvMode = sorted.some((action) => action.pltvRatio != null);
  return {
    version: ENGINE_VERSION,
    rules,
    actions: sorted,
    negatives,
    periodDays,
    currency,
    pltvMode,
    format: parsed?.format || "",
    summary: summarizeAnalysis(sorted, negatives, { periodDays, currency, pltvMode })
  };
}

/* ───────────────────────── Exports ───────────────────────── */

class CsvNumber {
  constructor(text) {
    this.text = text;
  }
}

export function csvNumber(value, decimals = 2) {
  return Number.isFinite(value) ? new CsvNumber(value.toFixed(decimals)) : "";
}

/** One CSV cell. Text that a spreadsheet could run as a formula is prefixed with ' (OWASP). */
export function csvCell(value) {
  if (value instanceof CsvNumber) return value.text;
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  let text = String(value == null ? "" : value).replace(/\r\n?|\n/g, " ");
  if (/^[\t\r]/.test(text) || /^[\s\u0000-\u001F\u200B-\u200F]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]/.test(text)) text = `'${text}`;
  if (/[",;\r\n]/.test(text) || /^\s|\s$/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function toCsv(headers, rows) {
  return [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/* ───────────────────────── Sample data ───────────────────────── */

const SAMPLE_COLUMNS = ["campaign", "ad_group", "keyword", "match_type", "max_cpt", "spend", "taps", "installs", "trials", "revenue"];
const S = (campaign, adGroup, keyword, matchType, bid, spend, taps, installs, trials, revenue = null) =>
  Object.freeze({ campaign, ad_group: adGroup, keyword, match_type: matchType, max_cpt: bid, spend, taps, installs, trials, revenue });

/** 45 fictional Apple Ads keyword & search-term rows for a fictional sleep app ("Sleepfern"). */
export const SAMPLE_KEYWORDS = Object.freeze([
  S("Generic-US", "Sleep-Exact", "sleep sounds", "EXACT", 2.4, 186.4, 96, 64, 31, 172),
  S("Generic-US", "Sleep-Exact", "white noise", "EXACT", 1.9, 142.1, 88, 61, 41, 238),
  S("Generic-US", "Sleep-Exact", "sleep tracker", "EXACT", 3.1, 210, 74, 41, 13, 96),
  S("Generic-US", "Sleep-Exact", "insomnia help", "EXACT", 2.75, 168, 66, 35, 12),
  S("Generic-US", "Sleep-Exact", "bedtime stories for adults", "EXACT", 2.2, 96, 51, 27, 9),
  S("Generic-US", "Sleep-Exact", "rain sounds", "EXACT", 1.6, 74.4, 58, 44, 24, 141),
  S("Generic-US", "Sleep-Exact", "sleep meditation", "EXACT", 2.9, 131.5, 63, 40, 19),
  S("Generic-US", "Sleep-Exact", "deep sleep music", "EXACT", 2.05, 58, 31, 17, 0),
  S("Generic-US", "Sleep-Exact", "sleep cycle alarm", "EXACT", 2.6, 6.2, 3, 2, 0),
  S("Generic-US", "Sleep-Exact", "fall asleep fast", "EXACT", 2.3, 7.1, 4, 3, 1),
  S("Generic-US", "Sleep-Exact", "snoring recorder", "EXACT", 1.85, 44.3, 24, 12, 0),
  S("Generic-US", "Sleep-Broad", "sleep app", "BROAD", 3.4, 265, 102, 58, 21, 158),
  S("Generic-US", "Sleep-Broad", "relaxing music", "BROAD", 1.7, 88.2, 49, 26, 11),
  S("Generic-US", "Sleep-Broad", "calm sleep sounds", "BROAD", 2.1, 52.4, 33, 22, 14),
  S("Generic-US", "Sleep-Broad", "sleep aid", "BROAD", 2.45, 19.6, 9, 4, 0),
  S("Generic-US", "Sleep-Broad", "nature sounds", "BROAD", 1.5, 36, 22, 15, 7),
  S("Generic-US", "Discovery", "free sleep sounds", "SEARCH_MATCH", 1.2, 31.5, 19, 11, 0),
  S("Generic-US", "Discovery", "sleep sounds apk", "SEARCH_MATCH", 1.2, 12.4, 8, 3, 0),
  S("Generic-US", "Discovery", "white noise mod", "SEARCH_MATCH", 1.2, 9.8, 6, 2, 0),
  S("Generic-US", "Discovery", "sleep app login", "SEARCH_MATCH", 1.2, 6.4, 5, 1, 0),
  S("Generic-US", "Discovery", "cancel sleep subscription", "SEARCH_MATCH", 1.2, 14.2, 9, 2, 0),
  S("Generic-US", "Discovery", "white noise for baby", "SEARCH_MATCH", 1.2, 48, 29, 21, 9, 51),
  S("Generic-US", "Discovery", "sleep sounds for dogs", "SEARCH_MATCH", 1.2, 22.6, 14, 6, 0),
  S("Generic-US", "Discovery", "calming music for dogs", "SEARCH_MATCH", 1.2, 18.3, 11, 5, 0),
  S("Generic-US", "Discovery", "sleep hypnosis download free", "SEARCH_MATCH", 1.2, 8.9, 6, 2, 0),
  S("Generic-US", "Discovery", "ocean wave sounds", "SEARCH_MATCH", 1.2, 27, 17, 12, 6),
  S("Generic-US", "Discovery", "white noise machine buy", "SEARCH_MATCH", 1.2, 16.7, 10, 3, 0),
  S("Generic-US", "Discovery", "sound machine for sleep", "SEARCH_MATCH", 1.2, 21.4, 13, 5, 0),
  S("Generic-US", "Discovery", "sleep tracker delete account", "SEARCH_MATCH", 1.2, 5.1, 4, 1, 0),
  S("Generic-US", "Discovery", "sleep app customer service", "SEARCH_MATCH", 1.2, 4.3, 3, 0, 0),
  S("Competitor-US", "Competitor-Exact", "dreamwave", "EXACT", 4.2, 238, 64, 30, 9, 120),
  S("Competitor-US", "Competitor-Exact", "slumberly", "EXACT", 3.8, 156, 52, 28, 11, 214),
  S("Competitor-US", "Competitor-Exact", "noctiva sleep", "EXACT", 3.1, 92, 38, 21, 10),
  S("Competitor-US", "Competitor-Exact", "dreamwave alternative", "EXACT", 2.9, 64, 31, 22, 12, 88),
  S("Competitor-US", "Competitor-Exact", "apps like slumberly", "EXACT", 2.5, 41, 26, 19, 13),
  S("Competitor-US", "Competitor-Exact", "noctiva premium", "EXACT", 3.3, 27.5, 12, 6, 0),
  S("Competitor-US", "Competitor-Discovery", "dreamwave hack", "SEARCH_MATCH", 1.5, 11.6, 7, 2, 0),
  S("Competitor-US", "Competitor-Discovery", "slumberly crack", "SEARCH_MATCH", 1.5, 9.4, 6, 2, 0),
  S("Competitor-US", "Competitor-Discovery", "dreamwave premium free", "SEARCH_MATCH", 1.5, 13.2, 8, 3, 0),
  S("Competitor-US", "Competitor-Discovery", "slumberly price", "SEARCH_MATCH", 1.5, 3.2, 2, 1, 0),
  S("Competitor-US", "Competitor-Discovery", "dreamwave login", "SEARCH_MATCH", 1.5, 7.8, 5, 2, 0),
  S("Competitor-US", "Competitor-Discovery", "sleep app like dreamwave", "SEARCH_MATCH", 1.5, 33, 20, 14, 8),
  S("Brand-Protected", "Brand-Exact", "sleepfern", "EXACT", 0.8, 64, 71, 58, 38, 410),
  S("Brand-Protected", "Brand-Exact", "sleepfern app", "EXACT", 0.75, 22.5, 24, 19, 9),
  S("Brand-Protected", "Brand-Exact", "sleepfern premium", "EXACT", 0.9, 31, 14, 8, 0)
]);

/** The sample as an Apple-style export (metadata preamble + header), so it runs through the real parser. */
export const SAMPLE_CSV = [
  '"Report Name: Sleepfern sample — keywords & search terms"',
  '"Date Range: 2026-11-30 - 2026-12-06"',
  '"Currency: USD"',
  "",
  toCsv(
    ["Campaign Name", "Ad Group Name", "Keyword", "Match Type", "Max CPT Bid", "Spend", "Taps", "Installs", "Trials", "Revenue"],
    SAMPLE_KEYWORDS.map((row) => SAMPLE_COLUMNS.map((key) => (row[key] == null ? "" : row[key])))
  )
].join("\r\n");

function brandGuard(terms) {
  const brands = terms.map(t => " " + tokenize(t).join(" ") + " ");
  return row => [row.keyword, row.term, row.campaign].some(value => {
    const text = " " + tokenize(value).join(" ") + " ";
    return brands.some(brand => text.includes(brand));
  });
}

export function run({ csvText = SAMPLE_CSV, brandTerms = [], minClicks = 0, targetCpt, targetCpa = 7 }) {
  if (targetCpt != null && targetCpt !== roundMoney(targetCpt)) throw new RangeError("Use at most two decimal places for targetCpt.");
  const parsed = parseKeywordCsv(csvText);
  if (!parsed.ok) throw new RangeError(parsed.error);
  // Protect the parent bid too when a branded query contributes to its performance.
  const protect = brandGuard(brandTerms);
  const protectedIds = new Set(parsed.terms.filter(protect).map(t => t.parentId));
  for (const row of parsed.rows) row.brandProtected = protectedIds.has(row.id);
  const scale = targetCpa / 7;
  const { actions, negatives, summary } = analyzeKeywords(parsed, {
    brandTerms, minTaps: minClicks, tapCap: targetCpt != null, maxBid: targetCpt ?? 25,
    minBid: Math.min(0.1, targetCpt ?? 25),
    cutSoftAbove: targetCpa, cutMidAbove: 12 * scale, cutHardAbove: 15 * scale,
    raiseFrom: 4 * scale, pauseSpend: 25 * scale, minSpend: 8 * scale
  });
  const warnings = [...parsed.warnings];
  if (minClicks && !parsed.columns.taps) warnings.push("No taps column. All bids held.");
  const recommendations = actions.map(({ id, ids, cpt, ...a }) => ({
    ...a, costPerConversion: Number.isFinite(cpt) ? cpt : null,
    costPerTap: a.taps ? roundMoney(a.spend / a.taps) : null
  }));
  const changes = actions.filter(a => a.action !== "HOLD" && a.matchType !== "SEARCH_MATCH" && parsed.columns.keyword);
  if (changes.length < actions.filter(a => a.action !== "HOLD").length)
    warnings.push("Search Match and standalone search terms have no editable keyword bid. Excluded from UPDATE rows.");
  const missing = changes.filter(a => !a.ids.every(id => /^[1-9]\d*$/.test(id)) ||
    !["EXACT", "BROAD"].includes(a.matchType) || a.bidSource !== "Max CPT" || /^[=+@＝＋－＠-]/.test(a.keyword));
  if (missing.length) warnings.push(`Verify IDs, match type, keyword and Max CPT for ${missing.length} changes before upload.`);
  const bulkCsv = toCsv(["Action", "Keyword ID", "Keyword", "Match Type", "Status", "Bid", "Campaign ID", "Ad Group ID"],
    changes.map(a => ["UPDATE", a.ids[0], a.keyword, a.matchType, a.action === "PAUSE" ? "PAUSED" : "ACTIVE",
      csvNumber(a.newBid), a.ids[1], a.ids[2]]));
  const { byCampaign, campaigns, avgCpt, ...totals } = summary;
  return {
    summary: { ...totals, avgCostPerConversion: avgCpt, conversionField: parsed.conversionField, periodSource: parsed.periodSource },
    estimatedWeeklyWaste: summary.weeklyWaste, recommendations,
    zeroTrialBleeders: parsed.conversionField === "trials" ? recommendations.filter(a => !a.trials && a.bidWaste > 0) : [],
    negativeCandidates: negatives.map(({ id, termIds, ...candidate }) => candidate),
    bulkCsv, uploadReady: changes.length > 0 && !missing.length, warnings
  };
}
