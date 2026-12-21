// Adapted from Beyibo Growth Studio / onestar.
// Design D — Full-Stack Holistic Engine:
//   1. Sound regex-AST 2-group conjunction Aho-Corasick pattern router (Int32Array
//      stride-32 automaton, bitwise case-folding, boundary + plural-optional guards,
//      single-scan fast path for 1-sentence reviews, clause-level wedge scoping).
//   2. Fast-path review normalization, ISO date parsing, lazy sentence/clause prep.
//   3. Hoisted dismissal/scoring regexes, O(N) quote dedupe, single-pass experimentFor().
import { experimentFor } from "./experiments.mjs";

const DAY_MS = 86400000;

// ─────────────────────────────────────────────────────────────
// Hoisted text & normalization regexes
// ─────────────────────────────────────────────────────────────

const CR_RE = /\r\n?/g;
const CTRL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const HAS_CR_OR_CTRL = /[\r\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const NON_ALNUM_RE = /[^a-z0-9]/g;
const NON_DIGIT_RE = /[^\d]/g;
const ISO_DATE_PREFIX_RE = /^\d{4}-\d{2}-\d{2}/;
const ISO_DATE_EXACT_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const EPOCH_RE = /^\d{9,13}$/;
const HAS_TIME_RE = /[:T]/;
const LEADING_DIGIT_RE = /^\d/;
const DIGITS_G_RE = /\d+/g;
const NUM_RE = /(\d+(?:\.\d+)?)/;
const STAR_G_RE = /★/g;

// Fast gate for normalizeForMatch — skips 7 regex replace passes on clean text.
const NORM_NEEDED_RE = /[‘’ʼ`´“”]|\b(?:can\s?not|will\s+not|(?:does|do|did|is|are|was|were|has|have|had|could|would|should)\s+not|cant|wont|isnt|didnt|doesnt|wasnt|couldnt|wouldnt|havent|hasnt|dont)\b|\s{2,}|[\t\n\r\f\v]/i;
const CURLY_SINGLE_RE = /[‘’ʼ`´]/g;
const CURLY_DOUBLE_RE = /[“”]/g;
const CANNOT_RE = /\bcan\s?not\b/gi;
const WILL_NOT_RE = /\bwill\s+not\b/gi;
const AUX_NOT_RE = /\b(does|do|did|is|are|was|were|has|have|had|could|would|should)\s+not\b/gi;
const BARE_CONTR_RE = /\b(cant|wont|isnt|didnt|doesnt|wasnt|couldnt|wouldnt|havent|hasnt|dont)\b/gi;
const MULTI_WS_RE = /\s+/g;

// Sentence & clause splitters.
const SENT_BOUNDARIES_RE = /(?:[!?]+|\.+(?![\d.]))[.!?]*["”’]*|\n+|$/g;
const NL_CONT_RE = /\b(?:of|to|the|my|for|or|with|and|on|at|a|an|from|is|was|were|can’t|won’t|can't|won't|\d+)$/i;
const HAS_SENT_BREAK_RE = /[!?\n]|\.(?![\d.])/;
const CLAUSE_SPLIT_RE = /[;:]\s+|,\s+(?=(?:I[’' ]|we |it |the |and |but |now |they ))|(?<=\s)[—–-]\s+/i;

// ─────────────────────────────────────────────────────────────
// Text helpers
// ─────────────────────────────────────────────────────────────

function cleanStr(value, max = 4000) {
  let text = value === null || value === undefined ? "" : String(value);
  if (HAS_CR_OR_CTRL.test(text)) text = text.replace(CR_RE, "\n").replace(CTRL_RE, "");
  text = text.trim();
  return text.length > max ? text.slice(0, max) : text;
}

const CANON_CACHE = new Map();
function canon(key) {
  const s = String(key);
  let cached = CANON_CACHE.get(s);
  if (cached !== undefined) return cached;
  cached = s.toLowerCase().replace(NON_ALNUM_RE, "");
  if (CANON_CACHE.size < 1024) CANON_CACHE.set(s, cached);
  return cached;
}

function unwrap(value) {
  if (value && typeof value === "object") {
    if (Array.isArray(value)) return unwrap(value[0]);
    if ("label" in value) return value.label;
    if ("text" in value) return value.text;
    if ("value" in value) return value.value;
    return "";
  }
  return value;
}

function normalizeForMatch(text) {
  const str = typeof text === "string" ? text : String(text);
  if (!NORM_NEEDED_RE.test(str)) return str;
  return str
    .replace(CURLY_SINGLE_RE, "'")
    .replace(CURLY_DOUBLE_RE, '"')
    .replace(CANNOT_RE, "can't")
    .replace(WILL_NOT_RE, "won't")
    .replace(AUX_NOT_RE, (_m, word) => `${word}n't`)
    .replace(BARE_CONTR_RE, (s) => s.slice(0, -1) + "'t")
    .replace(MULTI_WS_RE, " ");
}

function trimSpan(text, from, to) {
  let a = from, b = to;
  while (a < b) {
    const c = text.charCodeAt(a);
    if (c === 32 || (c >= 9 && c <= 13) || (c >= 160 && /\s/.test(text[a]))) a++;
    else break;
  }
  while (b > a) {
    const c = text.charCodeAt(b - 1);
    if (c === 32 || (c >= 9 && c <= 13) || (c >= 160 && /\s/.test(text[b - 1]))) b--;
    else break;
  }
  return [a, b];
}

function hasSignal(s) {
  if (s.sig === -1) s.sig = FRICTION.test(s.text) || DETAIL.test(s.text) ? 1 : 0;
  return s.sig === 1;
}

function splitSentences(text, title = false) {
  const len = text.length;
  if (!HAS_SENT_BREAK_RE.test(text)) {
    const [a, b] = trimSpan(text, 0, len);
    if (b - a < 3) return [];
    const piece = a === 0 && b === len ? text : text.slice(a, b);
    return [{ text: piece, title, norm: normalizeForMatch(piece), context: [], start: a, sig: -1, clauses: null }];
  }
  const out = [];
  SENT_BOUNDARIES_RE.lastIndex = 0;
  let start = 0, m;
  while ((m = SENT_BOUNDARIES_RE.exec(text)) !== null) {
    const m0 = m[0];
    const end = m.index + m0.length;
    const [a, b] = trimSpan(text, start, end);
    const pieceLen = b - a;
    if (m0 === "\n" && pieceLen > 0 && NL_CONT_RE.test(text.slice(a, b))) {
      if (end === m.index) SENT_BOUNDARIES_RE.lastIndex++;
      continue;
    }
    if (pieceLen >= 3) {
      const piece = a === 0 && b === len ? text : text.slice(a, b);
      const s = { text: piece, title, norm: normalizeForMatch(piece), context: [], start: a, sig: -1, clauses: null };
      if (out.length > 0) {
        const prior = out[out.length - 1];
        if ((pieceLen < 45 || prior.text.length < 45) && end - prior.start <= 202) {
          const pair = text.slice(prior.start, b);
          if (pair.indexOf("\n") === -1) {
            if (hasSignal(s)) prior.context.push(pair);
            if (hasSignal(prior)) s.context.push(pair);
          }
        }
      }
      out.push(s);
    }
    if (end === len && m0.length === 0) break;
    if (m0.length === 0) SENT_BOUNDARIES_RE.lastIndex++;
    start = end;
  }
  return out;
}

function hashString(text) {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

function clamp(n, lo, hi) {
  return Math.min(hi, Math.max(lo, n));
}

// ─────────────────────────────────────────────────────────────
// Review normalization (canonical fast path + cached alias path)
// ─────────────────────────────────────────────────────────────

const KEYS = {
  id: ["id", "reviewid", "uid", "guid", "reviewuid"],
  rating: ["rating", "stars", "star", "score", "starrating", "reviewrating", "ratingvalue", "imrating"],
  body: ["body", "content", "text", "review", "reviewtext", "reviewbody", "reviewcontent", "comment", "message", "reviewmessage"],
  title: ["title", "reviewtitle", "subject", "headline"],
  version: ["version", "appversion", "appversionname", "reviewversion", "imversion", "versionname"],
  date: ["date", "reviewdate", "updated", "updatedat", "at", "timestamp", "created", "createdat", "lastmodified", "submitted", "posted"],
  author: ["author", "authorname", "reviewer", "reviewername", "username", "user", "name", "nickname", "displayname"],
  helpful: ["helpful", "helpfulcount", "thumbsup", "thumbsupcount", "votes", "votesum", "votecount", "imvotesum", "likes", "usefulcount"],
  country: ["country", "storefront", "region", "countrycode", "gl"],
  appName: ["appname", "app", "apptitle", "applicationname"],
  appId: ["appid", "packageid", "package", "packagename", "bundleid", "applicationid"],
  source: ["source", "store", "platform"]
};

const CANON_FAST_KEYS = new Set([
  "id", "rating", "body", "title", "version", "date",
  "author", "helpful", "country", "appName", "appId", "source"
]);

function hasOnlyCanonicalKeys(raw) {
  for (const k in raw) {
    if (!CANON_FAST_KEYS.has(k) && Object.hasOwn(raw, k)) return false;
  }
  return true;
}

function pick(rawCanon, names) {
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    if (name in rawCanon) {
      const value = unwrap(rawCanon[name]);
      if (value !== undefined && value !== null && (typeof value === "string" ? value.trim() !== "" : String(value).trim() !== "")) return value;
    }
  }
  return "";
}

function nonEmpty(value) {
  if (value === undefined || value === null) return "";
  const u = typeof value === "object" ? unwrap(value) : value;
  if (u === undefined || u === null) return "";
  if (typeof u === "number") return Number.isNaN(u) ? "" : u;
  if (typeof u === "string") return u.trim() !== "" ? u : "";
  return String(u).trim() !== "" ? u : "";
}

export function parseRating(value) {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0.5 && value <= 5.49 ? Math.round(value) : 0;
  if (value === null || value === undefined) return 0;
  const text = String(value).trim();
  if (!text) return 0;
  const digits = NUM_RE.exec(text);
  if (digits) {
    const n = Number(digits[1]);
    return n >= 0.5 && n <= 5.49 ? Math.round(n) : 0;
  }
  const stars = text.indexOf("★") === -1 ? 0 : (text.match(STAR_G_RE) || []).length;
  return stars >= 1 && stars <= 5 ? stars : 0;
}

function parseDate(value) {
  if (value === null || value === undefined || value === "") return 0;
  if (typeof value === "number") {
    const time = value < 1e11 ? value * 1000 : value;
    return Number.isFinite(time) && Math.abs(time) <= 8.64e15 ? time : 0;
  }
  const text = String(value).trim();
  if (!text) return 0;
  if (text.length === 10 && text.charCodeAt(4) === 45 && text.charCodeAt(7) === 45) {
    const m = ISO_DATE_EXACT_RE.exec(text);
    if (m) {
      const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
      if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
        const utc = Date.UTC(y, mo - 1, d);
        if (Number.isFinite(utc)) return utc;
      }
    }
  }
  if (EPOCH_RE.test(text)) {
    const n = Number(text);
    const time = n < 1e11 ? n * 1000 : n;
    return Number.isFinite(new Date(time).getTime()) ? time : 0;
  }
  const t = Date.parse(text);
  if (Number.isNaN(t)) return 0;
  if (!ISO_DATE_EXACT_RE.test(text) && !HAS_TIME_RE.test(text)) {
    const d = new Date(t);
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  }
  return t;
}

export function canonicalVersion(value) {
  const text = cleanStr(value, 40);
  if (!text) return "";
  return LEADING_DIGIT_RE.test(text) ? `v${text}` : text;
}

export function compareVersions(a, b) {
  const sa = String(a), sb = String(b);
  if (sa === sb) return 0;
  const ma = sa.match(DIGITS_G_RE), mb = sb.match(DIGITS_G_RE);
  if (!ma && !mb) return sa.localeCompare(sb);
  if (!ma) return 1;
  if (!mb) return -1;
  const len = ma.length > mb.length ? ma.length : mb.length;
  for (let i = 0; i < len; i++) {
    const d = (i < ma.length ? Number(ma[i]) : 0) - (i < mb.length ? Number(mb[i]) : 0);
    if (d !== 0) return d;
  }
  return 0;
}

const SOURCES = new Set(["apple", "play", "import", "sample"]);

export function normalizeReview(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  let rawId, rawRating, rawBody, rawTitle, rawVersion, rawDate, rawAuthor, rawHelpful, rawCountry, rawAppName, rawAppId, rawSource;
  if (hasOnlyCanonicalKeys(raw)) {
    rawRating = nonEmpty(raw.rating);
    if (!rawRating) return null;
    rawBody = nonEmpty(raw.body);
    rawTitle = nonEmpty(raw.title);
    rawId = nonEmpty(raw.id);
    rawVersion = nonEmpty(raw.version);
    rawDate = nonEmpty(raw.date);
    rawAuthor = nonEmpty(raw.author);
    rawHelpful = nonEmpty(raw.helpful);
    rawCountry = nonEmpty(raw.country);
    rawAppName = nonEmpty(raw.appName);
    rawAppId = nonEmpty(raw.appId);
    rawSource = nonEmpty(raw.source);
  } else {
    const c = Object.create(null);
    const keys = Object.keys(raw);
    for (let i = 0; i < keys.length; i++) c[canon(keys[i])] = raw[keys[i]];
    rawRating = pick(c, KEYS.rating);
    if (!rawRating) return null;
    rawBody = pick(c, KEYS.body);
    rawTitle = pick(c, KEYS.title);
    rawId = pick(c, KEYS.id);
    rawVersion = pick(c, KEYS.version);
    rawDate = pick(c, KEYS.date);
    rawAuthor = pick(c, KEYS.author);
    rawHelpful = pick(c, KEYS.helpful);
    rawCountry = pick(c, KEYS.country);
    rawAppName = pick(c, KEYS.appName);
    rawAppId = pick(c, KEYS.appId);
    rawSource = pick(c, KEYS.source);
  }

  const rating = parseRating(rawRating);
  if (!rating) return null;
  const title = rawTitle === "" ? "" : cleanStr(rawTitle, 300);
  let body = rawBody === "" ? "" : cleanStr(rawBody, 4000);
  if (!body) body = title;
  if (!body) return null;

  const ts = parseDate(rawDate);
  let date = "";
  if (rawDate !== "") {
    const dateRaw = typeof rawDate === "string" ? rawDate : String(rawDate);
    date = ISO_DATE_PREFIX_RE.test(dateRaw) ? dateRaw.slice(0, 10) : ts ? new Date(ts).toISOString().slice(0, 10) : "";
  }
  let helpful = 0;
  if (typeof rawHelpful === "number") {
    helpful = Number.isFinite(rawHelpful) && rawHelpful >= 0 ? Math.trunc(rawHelpful) : Math.abs(Math.trunc(rawHelpful)) || 0;
  } else if (rawHelpful !== "") {
    const parsed = parseInt(String(rawHelpful).replace(NON_DIGIT_RE, ""), 10);
    helpful = Number.isFinite(parsed) ? parsed : 0;
  }
  const sourceRaw = rawSource === "" ? "" : cleanStr(rawSource, 20).toLowerCase();
  const source = SOURCES.has(sourceRaw) ? sourceRaw : "import";
  const author = rawAuthor === "" ? "" : cleanStr(rawAuthor, 80);
  const idRaw = rawId === "" ? "" : cleanStr(rawId, 120);

  return {
    id: idRaw || `r_${hashString(`${source}|${author}|${date}|${rating}|${body}`)}`,
    source,
    appId: rawAppId === "" ? "" : cleanStr(rawAppId, 120),
    appName: rawAppName === "" ? "" : cleanStr(rawAppName, 120),
    country: rawCountry === "" ? "" : cleanStr(rawCountry, 8).toLowerCase(),
    author,
    rating,
    version: rawVersion === "" ? "" : canonicalVersion(rawVersion),
    title,
    body,
    date,
    ts,
    helpful
  };
}

export function dedupeReviews(list) {
  const seenIds = new Set();
  const seenContent = new Set();
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const review = list[i];
    if (!review || seenIds.has(review.id)) continue;
    const ck = `${review.author}|${review.date}|${review.rating}|${review.body}`;
    if (seenContent.has(ck)) continue;
    seenIds.add(review.id);
    seenContent.add(ck);
    out.push(review);
  }
  return out;
}

// ─────────────────────────────────────────────────────────────
// The 16 wedges (verbatim definitions & patterns)
// ─────────────────────────────────────────────────────────────

const NEG = String.raw`(?:not|never|no longer|isn't|aren't|wasn't|weren't|doesn't|don't|didn't|won't|wouldn't|can't|couldn't|hasn't|haven't)`;
const CANT = String.raw`(?:can't|couldn't|unable to|won't let me|doesn't let me|impossible to|no way to|hard to|difficult to)`;
const GAP = (n) => String.raw`[^.!?\n]{0,${n}}`;
const LOGIN = String.raw`(?:log[\s-]?in|login|sign[\s-]?in|signin|log[\s-]?out|logout|sign[\s-]?out|logged\s+(?:in|out)|signed\s+(?:in|out)|logging\s+(?:me\s+)?(?:in|out))`;

const rx = (source) => new RegExp(source, "gi");

// A dead control can leave the rest of the app usable.
const CONTROL_PREFIX = String.raw`\b(?:menu|button|link|tab|control|icon)\b[^\n.!?]{0,56}`;
const CONTROL_BEFORE = new RegExp(CONTROL_PREFIX + "$", "i");
const NO_RESPONSE = String.raw`(?:unresponsive|not responding|isn't responding|doesn't respond)`;
const DEAD_CONTROL = CONTROL_PREFIX + "\\b" + NO_RESPONSE + "\\b";
const CONTROL_HIT = new RegExp("^" + DEAD_CONTROL + "$", "i");
const DEVICE_BEFORE = /\b(?:app|phone|screen|device)\s+(?:is |was |became |went |becomes |completely |now )*$/i;
const RESPONSE_END = new RegExp(NO_RESPONSE + "$", "i");
const BAD_LAYOUT = String.raw`\b(?:interface|layout|navigation|ui)\b[^\n.!?]{0,25}\b(?:jacked up|messed up|unusable|scrambled|mangled|ruined)\b`;

/* Every pattern is anchored with \b so "ads" can never match "loads", "ai" never matches "said", etc. */
export const WEDGES = [
  {
    id: "paywall",
    name: "Paywall Trap & Bait-and-Switch",
    weight: 1.15,
    patterns: [
      rx(String.raw`\b(?:locked|blocked|unavailable) (?:until|unless) (?:they |i |you |we )?(?:pay|paid|subscrib\w*|buy|bought)\b`),
      rx(String.raw`\b(?:no access|can't (?:use|do|see|open|access)|nothing works|can't get past)\b[^.!?\n]{0,48}\b(?:unless (?:you|i) (?:buy|pay|subscribe)|without (?:spending|buying|a membership)|without pop[ -]?ups? asking)\b`),
      rx(String.raw`\b(?:spam\w*|pop[ -]?ups?|constantly (?:asked|asking|pushing)|forced)\b[^.!?\n]{0,48}\b(?:subscribe|upgrade to premium|push to premium|buy premium)\b`),
      rx(String.raw`\b(?:taking away|removed|moving|moved|took away)\b[^.!?\n]{0,46}\b(?:as premium features?|to (?:the )?paid tier|into paid features?|to members? only)\b`),
      rx(String.raw`\b(?:everything|all the features|every feature)\s+(?:costs?|is locked|requires payment) now\b`),
      rx(String.raw`\b(?:redirected|sent|directed|taken|forced)\b[^.!?\n]{0,38}\b(?:purchase|buy|start|renew) (?:a |the )?(?:new |paid )?(?:plan|subscription|membership)\b`),
      rx(String.raw`\b(?:lost|removed|took away) (?:the |my )?ability to\b[^.!?\n]{0,48}\bfor free\b`),
      rx(String.raw`\b(?:make|makes|force|forces|forcing|require|requires|making)\s+(?:people|users?|you|me|us)\s+(?:to\s+)?(?:pay|subscribe|upgrade|buy\s+premium)\b`),
      rx(String.raw`\b(?:must|have to|had to|need to|forced to|making me)\s+(?:pay(?:\s+extra)?|subscribe|upgrade|get premium)\b`),
      rx(String.raw`\b(?:premium|upgrade|subscription|trial)\s+(?:paywall|pop[\s-]?ups?|screen)\b[^.!?\n]{0,45}\b(?:can't|blocked|skip|locked|forced|again|every)\b`),
      rx(String.raw`\b(?:everything|every feature|(?:nearly |almost )?all (?:the )?features|basic features|the whole app)\s+(?:now |is |are |has |a )*(?:costs? (?:money|[$£€])|paid|locked|premium only|requires? payment)`),
      rx(String.raw`\b(?:put|made|moved|locked)\b[^.!?\n]{0,44}\b(?:a premium feature|premium only|paid only|behind premium)\b`),
      rx(String.raw`\b(?:won't|can't|couldn't|unable to|no way to)\s+(?:even )?(?:use|see|access|start|continue|do|try|open|finish)\b[^.!?\n]{0,55}\b(?:until|unless|without|before)\b[^.!?\n]{0,20}\b(?:pay\w*|buy\w*|subscrib\w*|premium|subscription|trial)\b`),
      rx(String.raw`\b(?:unskippable|mandatory|compulsory|forced)\s+(?:paid |premium |free )?(?:subscription|trial|upgrade)\b`),
      rx(String.raw`\bpay\s?wall(?:ed|s)?\b`),
      rx(String.raw`\bbait[\s-]+(?:and|&|n)[\s-]+switch\b`),
      rx(String.raw`\bbehind\s+(?:a\s+|an\s+|the\s+|their\s+)?(?:pay\s?wall|subscription|premium|pro\s+plan|paid\s+plan)\b`),
      rx(String.raw`\b(?:not|never|isn't|wasn't|aren't)\s+(?:really\s+|actually\s+|truly\s+|even\s+)?free\b`),
      rx(String.raw`\badvertised\s+as\s+(?:a\s+)?free\b`),
      rx(String.raw`\bforced\s+(?:me\s+)?(?:to\s+)?(?:subscribe|subscription|upgrade|premium|pay|trial)\b`),
      rx(String.raw`\b(?:must|have\s+to|has\s+to|need\s+to)\s+(?:subscribe|pay|upgrade|buy\s+premium)\s+(?:just\s+)?(?:to|for|before)\b`),
      rx(String.raw`\b(?:requires?|requiring|needs?)\s+(?:a\s+|an\s+)?(?:paid\s+|premium\s+|pro\s+)?(?:subscription|premium|pro|membership|payment)\b`),
      rx(String.raw`\bpay(?:ing)?\s+(?:just\s+)?to\s+(?:use|unlock|access|see|view|open)\b`),
      rx(String.raw`\b(?:nothing|impossible|no access|unusable|useless|locked out)\b[^.!?\n]{0,35}\bwithout\s+(?:paying|a\s+subscription|subscribing)\b`)
    ]
  },
  {
    id: "billing",
    name: "Billing, Cancellation & Paid Access",
    weight: 1.15,
    patterns: [
      rx(String.raw`\b(?:subscription|membership|paid plan|family plan) (?:still |just )?(?:didn't|doesn't|won't|stopped) (?:ever |even )?work(?:ing)?\b`),
      rx(String.raw`\b(?:premium|subscription|membership)\b[^.!?\n]{0,28}\b(?:says?|saying|tells? me|claims?) (?:that )?i (?:don't|no longer) have it\b`),
      rx(String.raw`\b(?:subscriptions?|membership|premium|payment|purchases?)\b[^.!?\n]{0,52}\b(?:never|not|hasn't|isn't|wasn't|won't|didn't)\s+(?:been |get |being )?activat(?:e[ds]?|ing)\b`),
      rx(String.raw`\b(?:charged|billed|debited)\s+(?:me |us )?(?:(?:on )?(?:the )?same day|before (?:the |my )?(?:free )?trial|without (?:a |the )?(?:advertised |promised )?trial)\b`),
      rx(String.raw`\b(?:asks?|asking|demand\w*|prompt\w*) (?:me |us |you )?(?:for (?:another )?payment|to pay)\W+(?:all over )?again\b`),
      rx(String.raw`\b(?:no access to|locked (?:me |us |you )?out of|can't access|couldn't access|can't restore|lost access to|doesn't recogni[sz]e|isn't recogni[sz]ing|don't have|no longer have)\s+(?:(?:an?|my|the|our|that|i|have|paid|premium|active|yearly|annual) ){0,6}(?:subscription|premium|membership|paid plan|pro features?|purchases?)\b`),
      rx(String.raw`\b(?:access to )?(?:premium|paid|annual|yearly) (?:membership|plan|subscription|access)\b[^.!?\n]{0,20}\b(?:gone|lost|expired early|not active|missing|isn't active)\b`),
      rx(String.raw`\b(?:unauthori[sz]ed debits?|payments? i (?:never|didn't) authori[sz]e|charged (?:my |the )?bank)\b`),
      rx(String.raw`\b(?:paid for|paying for|take (?:your|my) money for)\b[^.!?\n]{0,48}\b(?:didn't|don't|can't|never|haven't|not)\s+(?:get|use|receive|access|received|got)\b`),
      rx(String.raw`\b(?:month|monthly|monthly plan)\b[^.!?\n]{0,45}\b(?:ordered|charged|billed|bought|paid for)\b[^.!?\n]{0,14}\b(?:year|annual)\b`),
      rx(String.raw`\b(?:charg(?:ed|ing)|billed|debited)\s+(?:me|us|my (?:card|account)|my credit card)\b`),
      rx(String.raw`\b(?:charg(?:ed|ing)|billed|debited)\s+(?:immediately|right away|on day one|before (?:the|my) trial)\b`),
      rx(String.raw`\b(?:took|withdraw|withdrew|deducted|taking)\s+(?:money|[$£€]\s*\d+)\b[^.!?\n]{0,36}\b(?:out of|from|without|card|account|bank)\b`),
      rx(String.raw`\b(?:paid|charged|billed|charges)\b[^.!?\n]{0,30}\b(?:twice|three times|[2-9]\s*(?:times|x))\b`),
      rx(String.raw`\b(?:over[\s-]?charg(?:e[ds]?|ing)|unauthori[sz]ed (?:payment|transaction)|never authori[sz]ed (?:the|this|a|my))\b`),
      rx(String.raw`\b(?:can't|couldn't|wouldn't let me|won't allow me to|won't let (?:us|you)|struggling to|nowhere to|trying to|how do i)\s+(?:even |find (?:a |the )?(?:way|option|button) to )?(?:cancel|unsubscribe)\b`),
      rx(String.raw`\b(?:cancel(?:led|ed|ling|ing)?|unsubscribed)\b[^.!?\n]{0,50}\b(?:still (?:getting |being )?(?:charged|billed|paying|pay|billing)|charged (?:me|again)|took [^.!?\n]{0,12}money)\b`),
      rx(String.raw`\b(?:premium|subscription|purchase|membership|(?:paid|premium) (?:plan|account))\s+(?:is |was |has been )?(?:not recogni[sz]ed|isn't recogni[sz]ed|not activ(?:e|ated)|missing|removed|has disappeared|not restor\w*)\b`),
      rx(String.raw`\b(?:can't|couldn't|unable to)\s+(?:restore|access)\s+(?:(?:my|your|the|our|a) )?(?:subscription|purchases?|premium|paid plan)\b`),
      rx(String.raw`\b(?:paid|purchased|paying)\b[^.!?\n]{0,55}\b(?:still (?:locked|can't|no)|never (?:got|received)|didn't (?:get|receive)|couldn't access|can't access)\b`),
      rx(String.raw`\bauto[\s-]?renew\w*\b`),
      rx(String.raw`\bautomatic(?:ally)?\s+(?:renew\w*|charg\w+|bill\w+|upgrad\w+)\b`),
      rx(String.raw`\brenew(?:ed|al|als|s)?\b${GAP(30)}\b(?:without|unexpected\w*|automatic\w*|no\s+(?:warning|notice|reminder))\b`),
      rx(String.raw`\b(?:charged|billed|debited)\s+(?:me\s+|my\s+card\s+)?(?:twice|again|double|without|after|even|anyway|already|for\s+(?:a\s+|the\s+)?(?:year|month|annual|full)|\$|£|€|\d)`),
      rx(String.raw`\b(?:double|twice)[\s-]?(?:charged|billed)\b`),
      rx(String.raw`\bunexpected(?:ly)?\s+(?:charge|bill|renewal|payment|fee)s?\b`),
      rx(String.raw`\b(?:hidden|surprise|extra|unauthori[sz]ed)\s+(?:charges?|fees?|billing|payments?)\b`),
      rx(String.raw`\b${CANT}\s+(?:\w+\s+){0,2}?(?:cancel\w*|unsubscribe\w*)\b`),
      rx(String.raw`\bcancel\w*\b${GAP(30)}\b(?:impossible|hidden|buried|maze|nightmare|hard|difficult|doesn't\s+work|won't\s+work|does\s+nothing|nothing\s+happens|still\s+(?:charged|billed|active)|ignored)\b`),
      rx(String.raw`\btrial\b${GAP(40)}\b(?:charged|billed|auto\w*|converted|started\s+charging|without\s+(?:warning|notice))\b`),
      rx(String.raw`\bsubscription\b${GAP(40)}\b(?:charged|billed|renewed|still\s+(?:active|charg\w+)|won't\s+cancel|wouldn't\s+cancel)\b`)
    ]
  },
  {
    id: "crash",
    name: "Crashes, Freezes & Startup Failures",
    weight: 1.1,
    patterns: [
      rx(String.raw`\b(?:can't|couldn't|unable to|won't|doesn't)\s+(?:even )?(?:get past|go past|move past|go beyond|pass)\s+(?:the |a )?(?:loading|splash|startup|start|launch|opening|first)\s*(?:screen|page|logo)?\b`),
      rx(String.raw`\b(?:loading|splash|startup|launch)\s+(?:screen|page|loop|wheel)\b[^.!?\n]{0,28}\b(?:forever|never ends|stuck|hangs?|froze|freezes?|won't go away)\b`),
      rx(String.raw`\b(?:keeps? (?:on )?)?(?:kick\w*|throw\w*|boot\w*|send\w*) (?:me|us|you) (?:out |back )*(?:of (?:the |this )?app|to (?:my |the )?home screen)\b`),
      rx(String.raw`\b(?:app|game|it)\s+(?:just )?(?:won't|doesn't|can't|fails? to)\s+(?:even )?(?:download|install|open up|load up)\b`),
      rx(String.raw`\b(?:keeps? |just )?(?:dropping out and resetting|stuck (?:in|on) (?:a |the )?(?:load|launch|startup) loop|frozen (?:on|at) (?:the )?(?:loading|splash|start|launch))\b`),
      rx(String.raw`\b(?:crash(?:es|ed|ing)?(?![\s-]*(?:diets?|course|courses|test|tests|landing))|freez(?:e|es|ing)(?![\s-]*(?:dried|dry|frame|ray))|froze|hangs|bootloop|unresponsive)\b`),
      rx(String.raw`\b(?:screen|app|phone)\s+(?:is\s+|keeps\s+|gets\s+)?(?:frozen|freezing|crashing)\b`),
      rx(String.raw`\bfrozen\s+(?:screen|app|up)\b`),
      rx(String.raw`\bkeeps?\s+(?:hanging|closing|quitting|exiting|shutting|restarting|crashing|freezing)\b`),
      rx(String.raw`\bforce[\s-]?(?:clos\w+|quit\w*|stop\w*)\b`),
      rx(String.raw`\b(?:app|it|this|game)\s+(?:still\s+|just\s+|even\s+|also\s+)*${NEG}\s+(?:even\s+)?(?:open|launch|start|load)\b`),
      rx(String.raw`\b(?:fails?|failed|failing|unable)\s+to\s+(?:open|launch|start|load)\b`),
      rx(String.raw`\bstuck\s+(?:on|at|in)\s+(?:the\s+|a\s+)?(?:loading|splash|launch|startup|start-up|white|black|blank)\b`),
      rx(String.raw`\b(?:black|white|blank|grey|gray)\s+screen\b`),
      rx(String.raw`\b(?:instantly|immediately|right\s+away|straight\s+away)\s+(?:closes|quits|exits|crashes|shuts)\b`),
      rx(String.raw`\bopens?\s+(?:and\s+)?(?:then\s+)?(?:immediately\s+)?clos\w+\b`),
      rx(String.raw`\b(?:not|isn't)\s+responding\b`)
    ]
  },
  {
    id: "login",
    name: "Login, Account & Sync Loss",
    weight: 1.1,
    patterns: [
      rx(String.raw`\b(?:no account (?:was )?found|no (?:such )?account (?:exists|on file))\b`),
      rx(String.raw`\b(?:keeps? (?:on )?(?:deleting|erasing|wiping) (?:all )?(?:my |our |the )?(?:entries|data|progress|history|logs?|notes?)|(?:deletes|wipes|erases) (?:everything|all the (?:entries|data)) (?:i|we|you)(?:'ve| have)? (?:saved|logged|entered|recorded))\b`),
      rx(String.raw`\b(?:broke|reset|ended|ruined) (?:my|our|a|the) (?:consecutive |[\d,]+[ -]day )?streak\b`),
      rx(String.raw`\b(?:won't|doesn't|can't|no longer|unable to) (?:re)?connect (?:with|to) (?:my |the )?(?:watch|tracker|fitness tracker|health app|health data|fitness app|wearable|\w+ connect)\b`),
      rx(String.raw`\b(?:can't|couldn't|unable to|takes? forever to|took forever to)\b[^.!?\n]{0,30}\b(?:link|connect|pair|unlink) (?:my|an?|the|our) (?:\w+ )?account\b`),
      rx(String.raw`\b(?:kick\w*|boot\w*|log\w*|throw\w*|lock\w*) (?:me |us |you )?out (?:of (?:my|the|our|your) (?:account|profile)|and told (?:me )?(?:i|we) don't have)\b`),
      rx(String.raw`\b(?:disappeared|gone|missing|vanished) from (?:my |the )?(?:recently played|history|log|journal|library|diary|favorites|favourites)\b`),
      rx(String.raw`\b(?:not|aren't|isn't|never show\w*) (?:in|on) (?:my |the )?[\x27\x22]?(?:play |watch )?history\b`),
      rx(String.raw`\b(?:streak|history|progress|entries|logs?|data|account|workouts?|recipes?|journal|saved meals?|habit history)\s+(?:(?:has|have|is|was|got|gets?|keeps?|been|all|just|completely|now|suddenly) )*(?:lost|gone|wiped|disappeared|vanished|deleted|reset|erased|missing|disappearing)\b`),
      rx(String.raw`\b(?:log(?:s|ged|ging)?|sign(?:s|ed|ing)?)\s+(?:me|us|you|u)\s+(?:back )?out\b`),
      rx(String.raw`\b(?:won't|can't|couldn't|doesn't|didn't|stopped|isn't|aren't|no longer|never|don't|unable to|fails? to)\s+(?:even |properly |automatically )?(?:sync\w*|connect (?:to|with) (?:my |the )?(?:watch|health|fitbit))\b`),
      rx(String.raw`\b(?:locked out of|can't get (?:back )?into|can't (?:delete|recover|restore)|unable to recover)\s+(?:my |the |this )?account\b`),
      rx(String.raw`\b(?:forc(?:e[ds]?|ing) (?:me |you |us )?(?:to )?(?:sign[\s-]?in|log[\s-]?in|create an account)|account not found)\b`),
      rx(String.raw`\b${LOGIN}\b${GAP(40)}\b(?:fail\w*|broken|error|issues?|problems?|loop|stuck|won't|doesn't|can't|couldn't|impossible|keeps?|forced|forever|bug\w*|glitch\w*|again|every\s+time)\b`),
      rx(String.raw`\b(?:can't|couldn't|unable\s+to|won't\s+let\s+me|doesn't\s+let\s+me|impossible\s+to|fails?\s+to)\s+(?:\w+\s+){0,2}?(?:log[\s-]?in|login|sign[\s-]?in|log\s+into|sign\s+into|access\s+my\s+account)\b`),
      rx(String.raw`\bkeeps?\s+(?:logging|signing)\s+(?:me\s+)?out\b`),
      rx(String.raw`\b(?:lost|lose|losing|disappeared|deleted|vanished|wiped|erased)\b${GAP(30)}\b(?:all\s+|every\s+|entire\s+)?(?:of\s+)?(?:my\s+|the\s+)?(?:\w+\s+)?(?:data|progress|history|entries|logs|account|streaks?|workouts?|meals?|habits?|plans?|recipes?|photos|notes)\b`),
      rx(String.raw`\b(?:sync|syncing|synced|synchroni[sz]\w*)\b${GAP(40)}\b(?:fail\w*|broken|errors?|issues?|problems?|stopped|doesn't|won't|isn't|not|never|lost|bug\w*|glitch\w*)\b`),
      rx(String.raw`\b(?:no|broken|failed|failing|bad)\s+(?:cloud\s+|icloud\s+|data\s+)?sync\b`),
      rx(String.raw`\b(?:password|passcode)\s+reset\b${GAP(30)}\b(?:doesn't|never|not|broken|fail\w*|isn't|won't|arrives?)\b`),
      rx(String.raw`\baccount\s+(?:locked|suspended|banned|disabled|deleted|lost)\b`),
      rx(String.raw`\bverification\s+(?:code|email|link)\b${GAP(30)}\b(?:never|not|doesn't|didn't|won't)\b`)
    ]
  },
  {
    id: "ads",
    name: "Forced Ads & Interstitial Spam",
    weight: 1.0,
    patterns: [
      rx(String.raw`\b(?:way )?to many (?:video )?adds? (?:for|after|while|between|every|in)\b`),
      rx(String.raw`\b(?:ads?|advertis(?:ing|ement)s?)\b[^.!?\n]{0,50}\b(?:distort\w*|shift\w*|cuts? off|cutting off|logs? me out|logging me out|every time i|blocks? my)\b`),
      rx(String.raw`\b(?:cut off|obscured|covered|blocked|hidden|distorted)\s+by (?:an? |the |full[ -]screen )?(?:ads?|advertisements?)\b`),
      rx(String.raw`\b(?:ads?|adverts?)\s+(?:that )?(?:get thrown|pushed|shoved) (?:right )?in (?:my|your|our) face\b`),
      rx(String.raw`\b(?:watch\w*|sit through|so many|too many|why (?:are|is) there)\s+(?:(?:another|these|horrible|stupid|unwanted|annoying|irrelevant|video|unskippable) ){0,3}(?:ads?|adverts?|commercials?)\b[^.!?\n]{0,25}\b(?:after|every|before|to continue|to (?:use|play|read|learn))\b`),
      rx(String.raw`\b(?:too many|so many|why (?:are|is) there|forced to watch) adds (?:in|inside|every|before|after)\b`),
      rx(String.raw`\b(?:large|huge|banner|video|full screen|intrusive) (?:ads?|adverts?)\b[^.!?\n]{0,28}\b(?:push\w*|block\w*|prevent\w*|cover\w*|can'?t|hide\w*)\b`),
      rx(String.raw`\b(?:ads?|adverts?|commercials?|advertisements?|pop[\s-]?ups?)\s+(?:keeps? |now |that )?(?:block\w*|cover\w*|obstruct\w*|interrupt\w*|tak(?:e|es|ing) (?:up |half)|pop\w* (?:out|up)|push\w*|repeat\w*|ruin\w*|everywhere|constantly)\b`),
      rx(String.raw`\b(?:have to|must|forced to|making me|makes? (?:me|you)|won't let me skip|can't skip)\s+(?:sit through |watch )?(?:a |an |another |\d+ )?(?:video )?(?:ads?|adverts?|commercials?)\b`),
      rx(String.raw`\b(?:adverts?|ads?|advertisements?)\s+(?:are |is )?(?:nonstop|non-stop|excessive|relentless|too frequent|ridiculous|unskippable)\b`),
      rx(String.raw`\b(?:too\s+many|so\s+many|constant|constantly|endless|nonstop|non-stop|full[\s-]?screen|forced|unskippable|intrusive|annoying|excessive|tons\s+of|loads\s+of|nothing\s+but|more)\s+(?:\w+\s+){0,2}?(?:ads?|adverts?|advertisements?|advertising|commercials?|pop[\s-]?ups?|interstitials?)\b`),
      rx(String.raw`\b(?:ads?|adverts?|advertisements?|commercials?)\s+(?:every|after|between|before|keep|constantly|pop|are\s+(?:everywhere|insane|unbearable|ridiculous|annoying|intrusive|out\s+of\s+control)|all\s+over)\b`),

      rx(String.raw`\b(?:video|banner|popup|pop-up|interstitial)\s+ads?\b`),
      rx(String.raw`\bads(?:[,! ]+ads){2,}\b`),
      rx(String.raw`\bad[\s-]+(?:spam|overload|heavy|infested|ridden)\b`)
    ]
  },
  {
    id: "regression",
    name: "Broken Core Feature / Update Regression",
    weight: 1.05,
    patterns: [
      rx(String.raw`\b(?:tap(?:ped|ping)?|press(?:ed|ing)?|click(?:ed|ing)?|touch(?:ed|ing)?|buttons?|menu|controls?|icons?)\b[^.!?\n]{0,50}\b(?:no response|(?:does|did) nothing|(?:never|doesn't|didn't|no longer) (?:do|does) anything)\b`),
      rx(String.raw`\bno response (?:when|after|to|on|from) (?:i |you |the |a )?(?:button|taps?|tapped|tapping|click\w*|press\w*|touch\w*)\b`),
      rx(String.raw`\b(?:updates?|redesign|upgrade|new version) (?:is |was |looks? |seems? )?(?:really |so |just |very )?(?:bad|horrible|unusable|a disaster|pointless)\b`),
      rx(String.raw`\b(?:update|upgrade|redesign)\b[^.!?\n]{0,36}\b(?:took away (?:all |my )?(?:shortcuts?|options?|features?)|(?:signing|logging|logs?|signs?|logged|signed) (?:me|us|you) out|clutters? the (?:screen|view|dashboard))\b`),
      rx(String.raw`\b(?:can't|unable to|no longer(?: able to| can)?) use (?:the |a |my )?(?:\w+ ){0,2}(?:function|feature|button|shortcut|scanner|tracker)\b`),
      rx(DEAD_CONTROL),
      rx(String.raw`\b(?:app|it|feature|game|sync|timer|camera|scanner) only works (?:half|some|part) (?:of )?the time\b`),
      rx(String.raw`\b(?:watch|sync|app|tracker|device|account|it)\b[^.!?\n]{0,25}\b(?:won't|doesn't|can't|no longer) (?:re)?connect\b[^.!?\n]{0,45}\b(?:since|after|following) (?:its |the |a |new |latest |last ){0,3}(?:updated? version|update|upgrade|patch)\b`),
      rx(String.raw`\b(?:shuffle|playback|playlist|music|songs?|tracks?|audio|sounds?|album\w*)\b[^.!?\n]{0,55}\b(?:no sound (?:at all )?after|(?:they |it )?(?:don't|doesn't) work)\b`),
      rx(String.raw`\b(?:no sound (?:at all )?after (?:a |the |each |every |one )?(?:track|song|video|chapter)|(?:useless|broken) (?:shuffle|playback|timer|scanner|sync) (?:feature|mode))\b`),
      rx(String.raw`\b(?:updates?|updated|redesign|new version)\b[^.!?\n]{0,36}\b(?:layout|interface|ui|navigation)\b[^.!?\n]{0,25}\b(?:messed up|jacked up|unusable|scrambled|mangled|ruined)\b`),
      rx(String.raw`\b(?:layout|interface|ui|navigation)\b[^.!?\n]{0,25}\b(?:messed up|jacked up|unusable|scrambled|mangled|ruined) (?:since|after|following) (?:the |a |new |last |latest ){0,2}(?:update|upgrade|patch|redesign)\b`),
      rx(String.raw`\b(?:updates?|updated|updating|redesign|changes? to (?:this|the) app)\b[^.!?\n]{0,48}\b(?:sucks?|ruined|ridiculously slow|broke|breaks?|terrible|(?:won't|no longer|doesn't) (?:even )?(?:load|open|work)|so many clicks)\b`),
      rx(String.raw`\b(?:why (?:did (?:they|you) )?(?:remove|delete)|(?:remove[ds]?|eliminated|lost|took away) the (?:ability|option))\b[^.!?\n]{0,42}\b(?:copy|add|record|move|log|share|edit|search|see|send|download|track|view|export|save)\b`),
      rx(String.raw`\b(?:app|menu|diary|button|screen|it|feature)\s+(?:just )?(?:never works|doesn't respond|no longer responds|stopped responding)\b`),
      rx(String.raw`\b(?:can't|couldn't|unable to)\s+(?:even )?(?:save|edit|log|change|remove|move|delete|update)\s+(?:it|anything|the (?:date|entries|time)|my (?:meal|entry|progress))\b`),
      rx(String.raw`\b(?:screen|layout|column|diary|entries|text)\b[^.!?\n]{0,45}\b(?:shift\w*|distort\w*|cut off|cutting off|unviewable)\b`),
      rx(String.raw`\b(?:posts?[\s-]?update|after (?:an? |the |my )?(?:ios |android |apple )?update)\b[^.!?\n]{0,66}\b(?:lock\w* out|doesn't recogni[sz]e|denied|lost|denying|can no longer)\b`),
      rx(String.raw`\b(?:kicked|logged|signed|locked)\b[^.!?\n]{0,25}\bout\b[^.!?\n]{0,45}\b(?:update|upgrade|patch)\b`),
      rx(String.raw`\b(?:audio|sound\w*|music|video|recording|player|stories)\b[^.!?\n]{0,26}\b(?:doesn't|won't|stops?|won't let me)\s+(?:even |randomly )?play\w*\b`),
      rx(String.raw`\b(?:updates?|upgrades?|patches?) (?:that |which )?(?:don't work|didn't work|keep failing|made it worse)\b`),
      rx(String.raw`\b(?:changed? (?:over )?to|switched to|recent change|changed the)\b[^.!?\n]{0,60}\b(?:worse|poorly|ruin\w*|terrible|horrible|broken|unusable|no longer)\b`),
      rx(String.raw`\b(?:app|game|feature|experience|account|subscription|membership)\b[^.!?\n]{0,38}\b(?:ruined by|(?:removed|lost|missing|gone|broken) (?:since|after|following) (?:the |an? |my )?(?:ios |android )?update)\b`),
      rx(String.raw`\b(?:ruin(?:s|ed|ing)|broke|destroyed|wrecked|killed)\s+(?:this |the |my |an )?(?:app|game|experience|feature|update)\b`),
      rx(String.raw`\b(?:updates?|upgrades?|updating|upgraded|redesign|new (?:version|feature|changes?))\b[^.!?\n]{0,85}\b(?:ruining|rubbish|horrendous|terrible|awful|worse|buggy|broke|removed|gone|missing|can't|unable to|no longer|haven't been able to)\b`),
      rx(String.raw`\b(?:bad|awful|terrible|horrible|worst|hate|ruined|broken|can't stand|don't like|dislike|worse)\b[^.!?\n]{0,24}\b(?:update|upgrade|redesign|new (?:feature|changes?|version))\b`),
      rx(String.raw`\b(?:no longer|not able to|not being able to|can't|couldn't|unable to|haven't been able to|won't let (?:me|us|you)|could not)\s+(?:even |just )?(?:copy|save|add|edit|update|share|create|log|record|track|enter|view|see|scan|search for|write|click on|select|change)\b[^.!?\n]{0,45}\b(?:meals?|recipes?|friends?|diary|foods?|logs?|entries|workouts?|steps|calories|information|nutrition|lessons?|daily|charts?|readings?|photos?|barcodes?|appointments?|tasks?|notes?|playlists?|dates?|events?|habits?)\b`),
      rx(String.raw`\b(?:nothing happens when (?:i|you) (?:tap|click)|(?:tapping|clicking|pressing)\b[^.!?\n]{0,42}\b(?:does nothing|nothing happens|doesn't work)|(?:features?|options?|ability|function\w*) (?:is |are |was |were |has been )?(?:gone|missing|removed|stripped)|(?:removed|lost|took away) (?:the |my )?ability to)\b`),
      rx(String.raw`\b(?:not|isn't|no longer)\s+(?:compatible with|supported on)\b`),
      rx(String.raw`\b(?:hasn't|haven't|never)\s+(?:worked|been working)\b`),
      rx(String.raw`\b(?:since|after|latest|last|new|recent|this)\s+(?:the\s+)?(?:\w+\s+){0,2}?(?:update|updated|upgrade|version|release|redesign|patch|v\d+(?:\.\d+)*)\b${GAP(60)}\b(?:broke\w*|broken|worse|useless|unusable|doesn't\s+work|won't\s+work|stopped\s+working|not\s+working|bug\w*|glitch\w*|ruined|missing|gone|removed|terrible|horrible|awful|garbage|trash|crash\w*|mess)\b`),
      rx(String.raw`\b(?:update|updated|upgrade|upgraded|redesign|new\s+version|latest\s+version)\b${GAP(30)}\b(?:ruined|broke|broken|killed|destroyed|messed|screwed|wrecked|made\s+(?:it|the\s+app|everything)\s+(?:unusable|useless|worse|slower|buggy))\b`),
      rx(String.raw`\b(?:used\s+to\s+work|worked\s+(?:fine|great|perfectly|well)\s+(?:before|until))\b`),
      rx(String.raw`\b(?:stopped|stops|quit|ceased)\s+working\b`),
      rx(String.raw`\b${NEG}\s+(?:even\s+)?working\b`),
      rx(String.raw`\b(?:doesn't|won't|didn't)\s+(?:even\s+)?work\b`),
      rx(String.raw`\b(?:feature|features|button|buttons|tracking|scan|scanner|scanning|search|timer|camera|barcode|filter|tracker)\b${GAP(30)}\b(?:broken|bugged|useless|stopped\s+working|removed|gone)\b`),
      rx(String.raw`\b(?:bug|bugs|buggy|glitch|glitches|glitchy)\b`),
      rx(String.raw`\bregress(?:ion|ed|ions)\b`),
      rx(String.raw`\b(?:unusable|useless)\s+(?:after|since)\b`),
      rx(String.raw`\bworse\s+(?:than\s+before|after|since|with\s+every)\b`),
      rx(String.raw`\b(?:removed|took\s+away|taking\s+away|gutted)\s+(?:the\s+|my\s+|our\s+)?(?:best|main|core|only|favorite|favourite|useful)\b`)
    ]
  },
  {
    id: "performance",
    name: "Battery, Storage & Slow Performance",
    weight: 0.95,
    patterns: [
      rx(String.raw`\b(?:ridiculously|excessively|unbearably|absurdly|slower than)\s+slow\b|\b(?:moving|running|responding|scrolling) sluggishly\b`),
      rx(String.raw`\btakes? \d+ (?:minutes?|hours?) to (?:get|make) (?!to work\b)(?:\w+ ){1,7}(?:work|respond|load|open)\b`),
      rx(String.raw`\b(?:loads?|opens?|runs?|responds?|scrolls?)\s+(?:painfully |so |really )?slow(?:ly)?\b`),
      rx(String.raw`\b(?:takes?|taking)\b[^.!?\n]{0,15}\b(?:forever|ages|\d+ (?:seconds?|minutes?))\s+(?:just )?to (?:load|open|start|respond|sync)\b`),
      rx(String.raw`\b(?:battery|batteries)\b${GAP(40)}\b(?:drain\w*|dies|dead|kill\w*|hog\w*|eats?|eating|burn\w*|overheat\w*|gone|suck\w*|horrible|terrible|awful|bad)\b`),
      rx(String.raw`\b(?:drains?|draining|drained|hogs?|hogging|eats?|eating|sucks?|sucking|burns?|burning)\s+(?:up\s+)?(?:my\s+|the\s+|all\s+my\s+)?(?:\w+\s+)?(?:battery|memory|ram|storage|data|cpu)\b`),
      rx(String.raw`\b(?:overheat(?:s|ing|ed)?|(?:phone|device|iphone|ipad)\s+(?:gets?|getting|becomes?|became|got)\s+(?:very\s+|so\s+|really\s+|extremely\s+)?(?:hot|warm))\b`),
      rx(String.raw`\b(?:laggy|lags|lagging|sluggish|stutter(?:s|ing)?|janky|choppy)\b`),
      rx(String.raw`\b(?:very|so|too|super|painfully|extremely|incredibly|really|unbelievably|insanely)\s+slow\b`),
      rx(String.raw`\bslow(?:s|ed)?\s+(?:down|to\s+(?:load|open|respond|sync|start))\b`),
      rx(String.raw`\bslow\s+(?:loading|performance|app|response|startup|launch)\b`),
      rx(String.raw`\bslowdowns?\b`),
      rx(String.raw`\btakes?\s+(?:forever|ages|too\s+long|so\s+long|minutes)\s+to\s+(?:load|open|start|sync|respond)\b`),
      rx(String.raw`\btakes?\s+up\s+(?:so\s+much|too\s+much|a\s+lot\s+of|tons\s+of|gigabytes\s+of)\s+(?:space|storage|memory|ram)\b`),
      rx(String.raw`\b(?:memory|ram)\s+(?:leak\w*|hog\w*)\b`),
      rx(String.raw`\b(?:huge|massive|bloated|enormous|gigantic|\d+(?:\.\d+)?\s?gb)\b${GAP(30)}\b(?:storage|space|app\s+size|cache|download)\b`),
      rx(String.raw`\bstorage\b${GAP(30)}\b(?:full|filled|huge|bloat\w*|hog\w*)\b`)
    ]
  },
  {
    id: "export",
    name: "Missing Export / Lock-In",
    weight: 0.9,
    patterns: [
      rx(String.raw`\b(?:can't|unable to|no way to|won't let me)\s+(?:back up|download|transfer)\s+(?:my|our|the) (?:data|files|history|logs?|entries|photos?|recipes?)\b`),
      rx(String.raw`\bexport(?:s|ing|ed)?\b${GAP(40)}\b(?:missing|not working|can't|impossible|unavailable|locked|paid only|premium only|disabled|broken|fail\w*)\b`),
      rx(String.raw`\b(?:no|missing|can't|unable\s+to|won't\s+let\s+me|doesn't\s+let\s+me|lack(?:s|ing)?(?:\s+of)?|without|need|needs|want|wish\s+(?:there\s+was|for))\s+(?:an?\s+|any\s+|the\s+|(?:a\s+)?(?:way|option|ability)\s+to\s+)?(?:data\s+|csv\s+|pdf\s+)?(?:export|backup|download\s+my\s+data)\b`),
      rx(String.raw`\b(?:export|backup)\s+(?:option|feature|function(?:ality)?|button|tool)s?\b${GAP(22)}\b(?:gone|removed|doesn't work|broken|not available|fails?)\b`),
      rx(String.raw`\block(?:ed)?[\s-]?in\b`),
      rx(String.raw`\b(?:trapped|stuck|locked)\s+(?:in|inside|into)\s+(?:the\s+|your\s+|their\s+)?(?:app|ecosystem|platform|system)\b`),
      rx(String.raw`\b(?:can't|couldn't)\s+(?:get|take|move|transfer|download|save)\s+(?:my\s+)?(?:data|history|entries|recipes|logs|files)\s+(?:out|elsewhere|anywhere|to\s+another)\b`),
      rx(String.raw`\b(?:hostage|data\s+portability)\b`)
    ]
  },
  {
    id: "ai",
    name: "AI Objections & Output Quality",
    weight: 0.95,
    patterns: [
      rx(String.raw`\b(?:calories|totals?|counts?|results?) (?:vary|differ) (?:so (?:widely|much) |wildly )?for (?:the )?(?:same|identical) (?:food|meal|items?|input|photo|recipe|question|scan)\b`),
      rx(String.raw`\b(?:unwanted|infiltrated by|infested with|garbage|pointless|creepy|useless|dreadful|unreliable|forced|unnecessary|unhelpful) ai\b`),
      rx(String.raw`\bai (?:coach|assistant|bot|system|tools?|features?)\b[^.!?\n]{0,65}\b(?:no opt[ -]?out|can't (?:turn|disable|opt)|no way to|didn't ask|no one asked|(?:doesn't|isn't) (?:seem to )?(?:be of )?(?:any )?(?:help|helpful))\b`),
      rx(String.raw`\b(?:false (?:data|information)|(?:figures|calculations|counts|measurements|calorie totals|numbers) (?:are |were |look )?(?:completely |always )?(?:wrong|off|incorrect|inaccurate)|(?:data|information) is (?:user entered )?(?:but )?not vetted)\b`),
      rx(String.raw`\b(?:sold (?:itself )?(?:out )?to|selling out to|caved to|better before|deleted (?:it )?(?:due to|because of)|shame (?:on )?\w+ for using|blatant|lifeless|painfully|irresponsible (?:to )?(?:give|feed) (?:them|us|me))\s+(?:an? |generative |now |using )?(?:ai|artificial intelligence|chatgpt)\b`),
      rx(String.raw`\b(?:ai|generative ai|chatgpt)\b[^.!?\n]{0,40}\b(?:has no place|sell[\s-]?outs?|overlords?|slop|ruined|garbage|nonsense|shame|disappoint\w*|unethical|is a deal[\s-]?breaker)\b`),
      rx(String.raw`\b(?:hate|dislike|disappointed|sick|shame|upset|delet\w*|disgusted)\b[^.!?\n]{0,66}\b(?:using|use of|bought by|switched to|sold to|support) (?:an? )?(?:ai|chatgpt|artificial intelligence)\b`),
      rx(String.raw`\b(?:written|created|generated) (?:with|by) (?:an? )?(?:ai|chatgpt)\b[^.!?\n]{0,32}\b(?:obvious|bad|lazy|low[\s-]?effort)\b`),
      rx(String.raw`^(?:no (?:generative )?ai\b(?: please)?[!]+|ai\b\s*(?:🤮|👎)|ai,? really[?]+)$`),
      rx(String.raw`\b(?:mostly ai|all ai|ai generated)\b[^.!?\n]{0,30}\b(?:not worth|isn't worth|trash|awful|terrible|horrible|slop|repetitive)\b`),
      rx(String.raw`\b(?:sounds?|reads?|feels?|looks?) (?:like|as if) (?:it was |they were |this was )?(?:written by |generated by |made by )?(?:an? )?(?:ai|chatgpt|robot)\b`),
      rx(String.raw`\b(?:predictions?|horoscopes?|readings?|answers?|daily insights?|daily (?:outlooks?|messages?)|content)\b[^.!?\n]{0,50}\b(?:confusing|negative|pessimistic|gloomy|depressing|disheartening|lack\w* (?:detail|quality|depth)|all ai|clearly ai|obviously ai)\b`),
      rx(String.raw`\b(?:low|reduced|awful|worse|poor) quality\b[^.!?\n]{0,25}\b(?:predictions?|readings?|horoscopes?|writing|responses?|answers?|advice|content)\b`),
      rx(String.raw`\b(?:stop using|hate|greedy|rid (?:of|us of)|ruined by|riddled with|don't want|don't use|disappointed (?:in|by)|sick of)\s+(?:all (?:the )?|the |this )?(?:ai|artificial intelligence|chatgpt)\b`),
      rx(String.raw`\b(?:wrong|incorrect|inaccurate)\s+(?:most|all|half) (?:of )?the time\b`),
      rx(String.raw`\b(?:ai|chat\s?gpt|artificial intelligence|algorithm|chatbot)\b[^.!?\n]{0,65}\b(?:slop|poorly written|repetitive|robotic|worse|making up|invent\w*|makes? up|fabricat\w*|word salad|nonsens\w*|ruin\w*|degrad\w*|fear[\s-]?monger\w*|off[\s-]putting|embarrassing|disappoint\w*|soulless|too generic|inaccurate|impersonal|lazy)\b`),
      rx(String.raw`\b(?:soulless|useless|hate|hating|ruined by|riddled with|replaced [^.!?\n]{0,15}with|way+\s+too much|too much|sick of|sold out to|turn off|disable|force\w*|get rid of|stop using|remove|unwanted|stupid|random [^.!?\n]{0,36}using)\s+(?:the |this |all |generative |your |more )*(?:ai|chat\s?gpt|artificial intelligence)\b`),
      rx(String.raw`\b(?:answers?|recommendations?|results?|predictions?|suggestions?|readings?|advice|horoscopes?|messages?|responses?|reports?|macros?|values|output|estimates?|information|insights?)\b[^.!?\n]{0,48}\b(?:wrong|incorrect|inaccurate|inconsistent|nonsens\w*|repetitive|generic|random|never relate|don't make (?:any )?sense|doesn't make (?:any )?sense|impersonal|not (?:really )?(?:all that )?accurate|way off)\b`),
      rx(String.raw`\b(?:wrong|misleading|false|generic|repetitive|random|negative|vague|inaccurate|terrible|worst|useless|nonsensical)\s+(?:daily |ai |personalized |food )?(?:recommendations?|results?|predictions?|readings?|advice|horoscopes?|messages?|reports?|answers?|information|info|suggestions?|estimates?|insights?|output|nonsense)\b`),
      rx(String.raw`\b(?:not|isn't|hasn't|never)\s+(?:really |been |all that |very |even )+accurate\b`),
      rx(String.raw`\b(?:spouting|generated|generating|gives? me|spitting out)\s+(?:generic |complete |pure )?(?:nonsense|garbage|random (?:stuff|answers|words))\b`),
      rx(String.raw`\bhallucinat\w*\b`),
      rx(String.raw`\b(?:ai|a\.i\.|chat\s?gpt|gpt|chatbot|algorithm|machine\s+learning|artificial\s+intelligence)\b${GAP(50)}\b(?:wrong|inaccura\w+|incorrect|nonsense|made\s+up|makes?\s+up|useless|garbage|dumb|stupid|random|gibberish|fake|lies|lying|misleading|unreliable|laughable|(?:isn't|not|never)\s+(?:\w+\s+)?accurate|way\s+off|bad|terrible|awful)\b`),
      rx(String.raw`\b(?:inaccurate|incorrect|wrong|unreliable|useless|made[\s-]?up|nonsense|garbage)\s+(?:ai\s+)?(?:results?|answers?|output|suggestions?|recommendations?|responses?|scans?|estimates?|calories|identification|predictions?|transcripts?|transcriptions?|summar(?:y|ies)|advice|data)\b`),
      rx(String.raw`\b(?:ai|artificial\s+intelligence)[\s-]?(?:generated|powered|scan(?:ner)?|coach|assistant|feature|photo|recognition|suggestions?)\b${GAP(40)}\b(?:wrong|inaccura\w+|off|bad|useless|fails?|misidentif\w+|nonsense|incorrect)\b`),
      rx(String.raw`\b(?:misidentif\w+|mislabel\w*|misread\w*|misclassif\w+)\b`),
      rx(String.raw`\b(?:calorie|calories|macros?|nutrition|estimates?)\b${GAP(30)}\b(?:wrong|off|inaccura\w+|incorrect|way\s+off|(?:isn't|not)\s+accurate)\b`),
      rx(String.raw`\b(?:totally|completely|way|wildly|always|often|usually|pretty|very)\s+(?:off|wrong|inaccurate)\b`),
      rx(String.raw`\b(?:isn't|not|never|barely)\s+(?:\w+\s+)?accurate\b`),
      rx(String.raw`\binaccura(?:te|cy|cies)\b`)
    ]
  },
  {
    id: "notifications",
    name: "Notification / Widget / Reminder Failures",
    weight: 0.95,
    patterns: [
      rx(String.raw`\b(?:stop (?:asking|requesting|prompting|nagging)|keeps? (?:asking|prompting|nagging))\b[^.!?\n]{0,26}\b(?:reviews?|to rate|to update)\b`),
      rx(String.raw`\b(?:disabled|turned off|switched off|muted)\b[^.!?\n]{0,85}\b(?:still|yet|continue to)\s+(?:get|receive|getting|receiving)\b[^.!?\n]{0,23}\b(?:notifications?|alerts?|reminders?)\b`),
      rx(String.raw`\b(?:too many|so many|constant\w*|endless|excessive|annoying|unwanted|irritating|stupid|bombarded with|spam\w* (?:me )?with)\s+(?:\w+\s+){0,3}(?:notifications?|notifs?|reminders?|alerts?|pop[\s-]?up reminders?)\b`),
      rx(String.raw`\b(?:notifications?|reminders?|alerts?)\b[^.!?\n]{0,36}\b(?:won't stop|every (?:minute|hour|few|time)|nonstop|too (?:many|often)|driving me|despite|even (?:though|after))\b`),
      rx(String.raw`\b(?:notifications?|notifs?|reminders?|alerts?|widgets?|alarms?)\b${GAP(40)}\b(?:don't|doesn't|didn't|never|not|stopped|fail\w*|broken|missing|late|delayed|useless|won't|wouldn't|glitch\w*|bug\w*|gone|disappear\w*|blank|empty|duplicat\w+|spam\w*|random\w*|wrong|keeps?|unreliable|inconsistent|stale|outdated)\b`),
      rx(String.raw`\b(?:no|missing|zero|without|never\s+(?:got|get|received|receive|see|seen))\s+(?:any\s+)?(?:push\s+)?(?:notifications?|notifs?|reminders?|alerts?|widgets?)\b`),
      rx(String.raw`\b(?:never|didn't|doesn't|don't|won't|stopped|fails?\s+to)\s+(?:even\s+)?(?:notify|remind|alert|ping|buzz)\b`),
      rx(String.raw`\b(?:notifications?|reminders?|widgets?)\s+(?:are|is|were|was)\s+(?:so\s+|very\s+|too\s+)?(?:annoying|useless|broken|unreliable|late)\b`)
    ]
  },
  {
    id: "privacy",
    name: "Privacy & Data Creepiness",
    weight: 1.0,
    patterns: [
      rx(String.raw`\b(?:no (?:idea|clue)|don't know|can't tell|worried (?:about )?)\b[^.!?\n]{0,45}\b(?:doing with|happens to|use of|using|sharing|sells?) (?:all )?(?:my|our) (?:personal )?data\b`),
      rx(String.raw`\b(?:terrifies|scares|worries) me\b[^.!?\n]{0,25}\b(?:data protection|data security|privacy)\b`),
      rx(String.raw`\b(?:steal\w*|scrap(?:e|es|ing)|harvest\w*|mining) (?:all )?(?:my |your |our |users?['’]s? )?(?:personal |private )?(?:data|information|info|location|contacts)\b`),
      rx(String.raw`\b(?:microphone|camera|mic)\s+(?:is )?(?:on|recording|listening|active) (?:before|without|even when)\b`),
      rx(String.raw`\b(?:can't|cannot|no way to|unable to|won't let me)\s+delete (?:my |the )?(?:personal )?(?:account|data|information)\b`),
      rx(String.raw`\b(?:force\w* (?:you |me |us )?to send (?:my )?data|don't want (?:my )?(?:personal )?data (?:shared|sent|sold|tracked)|unblocks? (?:users?|people) (?:that |who )?(?:i |were )?blocked)\b`),
      rx(String.raw`\bprivacy\b${GAP(40)}\b(?:concern\w*|violat\w*|invasion|nightmare|issues?|terrible|horrible|bad|worr\w+|problems?|red\s+flags?|risk\w*|breach\w*|leak\w*)\b`),
      rx(String.raw`\b(?:invasion\s+of\s+privacy|no\s+privacy(?!\s+(?:concerns?|issues?|problems?|violations?|breaches?|risks?)))\b`),
      rx(String.raw`\b(?:tracks?|tracked|tracking|monitors?|monitoring|records?|recording|collects?|collecting|harvest(?:s|ing)?)\s+(?:all\s+)?(?:my|our|your)\s+(?:location|data|activity|every\w*|usage|contacts|photos|microphone|camera|personal|information|behavior|behaviour)\b`),
      rx(String.raw`\b(?:spy(?:ing|ware)?|spies|stalk(?:s|ed|ing|er|ware)?|creepy|creepily|invasive|sketchy|shady|surveillance)\b`),
      rx(String.raw`\b(?:sells?|selling|sold|shar(?:es|ing|ed))\s+(?:\w+\s+){0,2}?(?:my\s+|your\s+|our\s+|user\s+|users'\s+)?(?:data|info(?:rmation)?|personal)\b`),
      rx(String.raw`\b(?:data|personal\s+(?:data|info\w*))\s+(?:collection|harvesting|mining|leak\w*|breach\w*|selling|sold)\b`),
      rx(String.raw`\b(?:access\s+to|permission\s+(?:for|to\s+access)|permissions?\s+(?:for|to))\s+(?:all\s+)?(?:my\s+|your\s+)?(?:contacts|location|microphone|camera|photos|gallery|phone\s+number|calendar|call\s+log)\b`),
      rx(String.raw`\b(?:unnecessary|excessive|suspicious|invasive|too\s+many|weird|shady)\s+permissions?\b`)
    ]
  },
  {
    id: "support",
    name: "Support Ghosting & No Refunds",
    weight: 1.05,
    patterns: [
      rx(String.raw`\b(?:can't|couldn't|unable to)\s+(?:request|get|receive|claim|apply for)\s+(?:my |a |the )?refund\b`),
      rx(String.raw`\b(?:never|haven't|didn't|hadn't)\s+(?:even |ever )?(?:received|got|get|receive)\s+(?:an? |any |the )?(?:answer|response|reply|refund)\b`),
      rx(String.raw`\b(?:on the phone (?:with|to)|on hold (?:with|for))\b[^.!?\n]{0,28}\b(?:support|customer service)\b[^.!?\n]{0,24}\b(?:hours?|forever)\b`),
      rx(String.raw`\b(?:no (?:one|human|person) to (?:talk|speak|turn) to|can't (?:reach|get) (?:a |an )?(?:human|real person|agent)|only (?:talk|speak) to (?:a |the )?(?:useless |stupid )?(?:ai|bot|chatbot)|(?:no amount of )?(?:emails?|emailing|tickets?)\b[^.!?\n]{0,38}\b(?:isn't helping|no response|gets? no response|still waiting|no help))\b`),
      rx(String.raw`\bno amount of (?:emailing|tickets|calls|messages)\b`),
      rx(String.raw`\b(?:unfriendly|nonresponsive|unresponsive|terrible|no real|disappointing|poor|useless|awful)\s+(?:customer )?(?:support|service|help desk)\b`),
      rx(String.raw`\b(?:support|service|help desk|emails?)\b[^.!?\n]{0,60}\b(?:not (?:very )?responsive|aren't (?:very )?responsive|not had any feedback|never heard|no answer|haven't heard|auto(?:mated)? (?:response|reply))\b`),
      rx(String.raw`\b(?:contacted|emailed|messaged|wrote|reached out|sent)\b[^.!?\n]{0,70}\b(?:haven't heard|haven't (?:got|received)|still no|no (?:help|reply|response))\b`),
      rx(String.raw`\b(?:nothing but|only (?:got|received)) (?:an )?auto(?:mated)? (?:response|repl(?:y|ies))\b`),
      rx(String.raw`\b(?:won't|wouldn't|refused to|will not)\s+refund\b|\b(?:want|give me|get|requesting|requested) (?:my |the )?money back\b`),
      rx(String.raw`\b(?:no|zero|never|ignored|ghost\w*|nobody|terrible|useless|worst|poor|awful|horrible|bad|rude|unhelpful|non-?existent)\s+(?:\w+\s+)?(?:customer\s+)?(?:support|service|response|reply|help|replies)\b`),
      rx(String.raw`\b(?:support|customer\s+(?:service|support)|developers?|devs?|the\s+team|customer\s+care)\b${GAP(40)}\b(?:ignor\w+|ghost\w*|never\s+(?:replied|responded|answered|got\s+back|replies|responds|answers)|(?:doesn't|don't|didn't|won't)\s+(?:reply|respond|answer|care|help|listen)|no\s+(?:reply|response|answer)|unresponsive|useless|silent|refus\w+)\b`),
      rx(String.raw`\b(?:emailed|e-mailed|contacted|messaged|reached\s+out|wrote\s+to)\b${GAP(50)}\b(?:no\s+(?:reply|response|answer)|never\s+(?:replied|responded|answered|heard|got)|ignored|still\s+waiting|went\s+silent|nothing\s+back)\b`),
      rx(String.raw`\brefunds?\b${GAP(40)}\b(?:denied|refus\w+|rejected|impossible|no|never|won't|wouldn't|didn't|can't|declined|nope|ignored|still\s+waiting|waiting)\b`),
      rx(String.raw`\b(?:no|denied|refused|won't\s+(?:give|issue|grant)|want|demand\w*|requested|requesting|asking\s+for|asked\s+for|deserve)\s+(?:a\s+|my\s+|any\s+|full\s+|an\s+)?refunds?\b`),
      rx(String.raw`\bgot\s+no\s+(?:reply|response|answer|help)\b`)
    ]
  },
  {
    id: "onboarding",
    name: "Confusing Onboarding / Bloated UX",
    weight: 0.9,
    patterns: [
      rx(String.raw`\b(?:more (?:clicks?|taps?|steps?),? (?:and )?more (?:scrolling|taps?|menus?)|(?:clutters?|cluttering) (?:up )?(?:my |the )?(?:screen|view|dashboard|interface)|(?:old|previous|earlier) (?:app|layout|version|design|interface) (?:was |used to be )?(?:so |much |way )?easier to (?:use|navigate))\b`),
      rx(DEAD_CONTROL),
      rx(BAD_LAYOUT),
      rx(String.raw`\b(?:keep |again |frustrating (?:as a user )?to )?(?:having|have|need|forced) to relearn (?:how to (?:use|navigate)|(?:the|this) (?:app|interface|layout))\b`),
      rx(String.raw`\b(?:get rid of|hate|stop showing|please remove) (?:the |this |that |these )?(?:streak (?:pop[ -]?ups?|screen|banner)|(?:new |columnar )?layout|(?:new |changed )?interface)\b`),
      rx(String.raw`\b(?:takes?|took) (?:me )?(?:ages|forever|hours) to (?:figure out|find|locate|understand)\b`),
      rx(String.raw`\b(?:unviewable|off the (?:left|right) side|cut(?:ting)? off (?:the (?:first |last )?)?(?:column|menu|screen|text|entries))\b`),
      rx(String.raw`\b(?:awkward|terrible|clumsy|confusing)\s+(?:layout|format|navigation|interface)\b|\b(?:format|interface|layout)\b[^.!?\n]{0,86}\b(?:awkward|hard to (?:use|read))\b`),
      rx(String.raw`\b(?:too (?:many )?(?:hidden|layers)|can't find (?:anything|my (?:favorites|favourites|settings|diary|playlist))|harder to find|too (?:many )?menus deep)\b`),
      rx(String.raw`\b(?:annoyed|sick|tired|fed up)\b[^.!?\n]{0,34}\b(?:asked|prompted|reminded)\b[^.!?\n]{0,26}\b(?:rate|review)\b`),
      rx(String.raw`\b(?:(?:automatically continu\w*|advanc\w* automatically) before|(?:click|tap|go) through (?:at least )?(?:\d{2,}|so many|too many))\b`),
      rx(String.raw`\b(?:ui|ux|interface|design|layout|new (?:look|format|dashboard))\b[^.!?\n]{0,45}\b(?:disgusting|horrendous|awful|no good|ridiculous|disaster|terrible|frustrating|worse|baffling|overlapping|not good|isn't good|clutter\w*)\b`),
      rx(String.raw`\b(?:terrible|horrible|hate|awful|bad|messed up|bring back|change (?:it )?back to|revert to)\b[^.!?\n]{0,20}\b(?:ui|interface|layout|design|dashboard|menus?)\b`),
      rx(String.raw`\b(?:not|isn't|less|no longer)\s+(?:as |very |at all )?(?:user[\s-]?friendly|intuitive|easy to (?:use|navigate))\b`),
      rx(String.raw`\b(?:controls? overlapping|buried (?:inside|under|in) (?:multiple |the )?menus?|endless clicking|more click throughs|difficult to access|too many clicks|hard to see at a glance|(?:asks?|asking|prompts?) (?:me |you )?for (?:a )?reviews? too often)\b`),
      rx(String.raw`\b(?:stop auto[\s-]?completing|moves? automatically to the next|automatically moves? to the next|forces? (?:me|you) to create an account before)\b`),
      rx(String.raw`\b(?:confus\w+|cluttered|clunky|bloated|overwhelming|complicated|convoluted|unintuitive|non-?intuitive|counter-?intuitive|messy|overcomplicated|over-?complicated|bloat|bloatware)\b`),
      rx(String.raw`\b(?:hard|difficult|impossible|tough|annoying)\s+to\s+(?:use|navigate|find|understand|figure\s+out|learn|read|follow)\b`),
      rx(String.raw`\b(?:can't|couldn't)\s+(?:figure|find|tell|understand)\b${GAP(30)}\b(?:out|how|where|what)\b`),
      rx(String.raw`\b(?:too\s+many|endless|so\s+many|twenty|thirty|dozens\s+of|a\s+million|lots\s+of)\s+(?:\w+\s+)?(?:steps|screens|questions|taps|clicks|menus|options|buttons|settings|features|popups|prompts)\b`),
      rx(String.raw`\bonboarding\b${GAP(40)}\b(?:long|forever|endless|too|confus\w+|annoying|pointless|skip|tedious|unskippable|terrible|awful|bad)\b`),
      rx(String.raw`\b(?:ui|ux|interface|layout|design|navigation|menus?)\b${GAP(30)}\b(?:confus\w+|cluttered|clunky|terrible|awful|horrible|ugly|bad|unintuitive|messy|bloated|overwhelming|complicated|outdated|dated)\b`),
      rx(String.raw`\b(?:no|zero|lacks?|missing)\s+(?:tutorial|guidance|instructions|explanation|walkthrough|onboarding)\b`)
    ]
  },
  {
    id: "localization",
    name: "Localization & Currency Bugs",
    weight: 0.85,
    patterns: [
      rx(String.raw`\b(?:measurements?|unit|currency|language|translation) options? (?:are |is )?(?:inconsistent|missing|wrong|broken|unavailable)\b`),
      rx(String.raw`\b(?:currency|currencies)\b${GAP(40)}\b(?:wrong|incorrect|bug\w*|broken|can't|won't|doesn't|stuck|only|usd|dollars?|convert\w*|mismatch|not|issue|problem|fix|change|missing)\b`),
      rx(String.raw`\b(?:wrong|incorrect|bad|stuck\s+(?:on|in|with)|only\s+(?:shows?|supports?|in)|shows?|showing)\s+(?:\w+\s+)?(?:currency|dollars?|usd)\b`),
      rx(String.raw`\bprices?\b${GAP(30)}\b(?:in\s+(?:usd|dollars?)|wrong\s+currency|not\s+converted|wrong)\b`),
      rx(String.raw`\b(?:no|missing|lacks?|lack\s+of|not\s+(?:available|supported)\s+in|doesn't\s+support|needs?|add)\s+(?:\w+\s+){0,2}?(?:translations?|localization|localisation|localized|localised|languages?)\b`),
      rx(String.raw`\b(?:translation|translations|translated|localization|localisation|language|languages)\b${GAP(40)}\b(?:wrong|bad|broken|missing|terrible|machine|poor|incorrect|mixed|only\s+english|english\s+only|bug\w*|not\s+supported|untranslated|half\s+translated|partial\w*)\b`),
      rx(String.raw`\b(?:half|partly|partially|poorly|badly|barely|machine)[\s-]+(?:translated|localized|localised)\b`),
      rx(String.raw`\benglish[\s-]only\b`),
      rx(String.raw`\bonly\s+(?:available\s+)?in\s+english\b`),
      rx(String.raw`\b(?:metric|imperial|kgs?|lbs?|km|miles|celsius|fahrenheit|units)\b${GAP(30)}\b(?:wrong|can't|only|doesn't|no|missing|switch|support|bug\w*|mixed)\b`),
      rx(String.raw`\b(?:date|time)\s+formats?\b${GAP(30)}\b(?:wrong|bug\w*|broken|incorrect|off|can't|doesn't|mixed)\b`),
      rx(String.raw`\b(?:wrong|incorrect|bad|broken)\s+(?:date\s+format|time\s?zones?|currency|units|language)\b`),
      rx(String.raw`\btime\s?zones?\b${GAP(30)}\b(?:wrong|bug\w*|broken|off|messed|issues?|incorrect|problems?)\b`)
    ]
  },
  {
    id: "offline",
    name: "Offline Mode Missing",
    weight: 0.9,
    patterns: [
      rx(String.raw`\b(?:won't work|doesn't work|can't use (?:it|the app)|unusable|useless|can't open (?:it|the app))\s+(?:at all )?without (?:an? )?(?:internet|wi-?fi|connection|signal|network)\b`),
      rx(String.raw`\boffline\b${GAP(40)}\b(?:doesn't|won't|can't|not working|missing|broken|useless|unusable|fails?|unavailable|never works?|stopped working)\b`),
      rx(String.raw`\b(?:no|without|missing|lacks?|lack\s+of|doesn't\s+(?:have|support|work)|not\s+(?:work|usable)\w*)\s+(?:an?\s+|any\s+|a\s+proper\s+)?offline\b`),
      rx(String.raw`\b(?:can't|won't|doesn't|unable\s+to|useless|unusable)\b${GAP(30)}\boffline\b`),
      rx(String.raw`\b(?:without|no)\s+(?:an?\s+)?(?:internet|wi-?fi|signal|connection|network)\b${GAP(40)}\b(?:useless|unusable|doesn't|won't|can't|nothing|broken)\b`),
      rx(String.raw`\b(?:requires?|needs?|requiring)\s+(?:a\s+|an\s+)?(?:constant\s+|stable\s+|always[\s-]on\s+|active\s+|persistent\s+)?(?:internet|wi-?fi|connection|network)\b`),
      rx(String.raw`\b(?:works?|usable)\s+only\s+(?:with|when|if)\s+(?:you\s+have\s+)?(?:internet|wi-?fi|online|connected|a\s+connection)\b`),
      rx(String.raw`\bonline[\s-]only\b`),
      rx(String.raw`\b(?:on\s+(?:a\s+|the\s+)?(?:plane|flight|subway|train|metro)|airplane\s+mode)\b${GAP(40)}\b(?:useless|unusable|doesn't|can't|won't|nothing|broken)\b`)
    ]
  },
  {
    id: "price",
    name: "Price, Usage Limits & Lost Free Features",
    weight: 1.05,
    patterns: [
      rx(String.raw`\b(?:a |the )?(?:\d+|one|two|three|five|ten)[ -](?:play|scan|lesson|entry|use|download|message|export|session|recipe|credit)[ -]limit\b`),
      rx(String.raw`\b(?:energy bar (?:drains?|depletes?|runs? out)|heart system (?:actively )?punishes|bring (?:the )?hearts back|(?:have to|forced to|must) pay for everything now)\b`),
      rx(String.raw`\b(?:mis{2,}|lost|took away|losing|taking away)\b[^.!?\n]{0,22}\b(?:old free|free (?:sounds?|basics?|tools?|benefits?)|features to (?:make|mark))\b`),
      rx(String.raw`\b(?:should be free|(?:basic )?features\b[^.!?\n]{0,30}\bnow locked|(?:can't|won't|refuse to|don't want to|not going to) pay for (?:premium|(?:another |a )?subscription)|not paying for (?:yet )?another subscription)\b`),
      rx(String.raw`\b(?:without spending|costs? (?:over |almost )?)\s+(?:[$£€]\s*)?\d+\s+(?:bucks|dollars|euros|pounds)\s+(?:per |a )?(?:year|month|week)\b`),
      rx(String.raw`\b(?:don't|doesn't|never|no longer) (?:even )?(?:have|get|offer) unlimited (?:energy|hearts?|lessons?|practice|scans?)\b`),
      rx(String.raw`\b(?:chess|matches?|lessons?|questions?|practice|game|rounds?)\b[^.!?\n]{0,65}\b(?:costs?|use\w*|take\w*|lose|spend|five|ten|twenty|\d+) (?:\d+ |more )?(?:energy|hearts?)\b`),
      rx(String.raw`\b(?:supposed to|should) (?:get|earn)\b[^.!?\n]{0,18}\b(?:energy|hearts?)\b[^.!?\n]{0,30}\b(?:don't|didn't|never)\b`),
      rx(String.raw`\b(?:steep|outrageous|ridiculous|expensive|insane|absurd) (?:annual |monthly )?(?:subscription|membership|price|prices|fees?|costs?|pricing)\b`),
      rx(String.raw`\b(?:everything|all the features|every feature) costs? now\b`),
      rx(String.raw`\b(?:now|new update|this update|used to|anymore|new version)\b[^.!?\n]{0,60}\b(?:behind (?:a |the )?paywall|make (?:you|us|me) pay|everything costs?|have to pay for)\b`),
      rx(String.raw`\b(?:everything|all of it|basic features)\b[^.!?\n]{0,15}\b(?:costs?|requires?)\s+(?:money|payment|[$£€])`),
      rx(String.raw`\b(?:monthly|annual|one[ -]time|bundle|price|plan)\b[^.!?\n]{0,30}\b(?:not worth|can't afford|too much|ain't cheap)\b`),
      rx(String.raw`\b(?:once free|formerly free|previously free|used to (?:get|use|have)\b[^.!?\n]{0,32}\bfor free|(?:no longer|isn't|aren't) free (?:now|anymore)|(?:lost|removed|taking away)\b[^.!?\n]{0,55}\bfor free|made\b[^.!?\n]{0,32}\ba premium feature)\b`),
      rx(String.raw`\b(?:way too|too|really|incredibly|ridiculously|more|so|very|insanely)\s+(?:expensive|costly|pricey)\b|\b(?:upcharge\w*|money hungry|pricey|unaffordable)\b`),
      rx(String.raw`\b(?:run(?:ning)? out of|ran out of|out of|lose|losing|used up|not enough|limited|hate (?:the )?new|ridiculous|have to use|need more|bring back (?:the )?)\s+(?:my |all |all my |the |more )?(?:hearts?|energy)\b[^.!?\n]{0,54}\b(?:lessons?|practice|learn\w*|play\w*|questions?|mistakes?|minutes?|wait|pay\w*|refill\w*|system|matches|chess|continue|ads?)\b`),
      rx(String.raw`\b(?:heart|hearts|energy)\s+(?:system (?:is |has )?(?:awful|terrible|ruin\w*|stupid|ridiculous|unfair|sucks|horrible)|runs? out|ran out|refill\w*|depletes?|drains? (?:too|so) fast)\b`),
      rx(String.raw`\b(?:price|prices|pricing|cost|costs|subscription|plan|fee|fees)\b${GAP(30)}\b(?:hike|hiked|increas\w+|doubled|tripled|jump\w*|raised|went\s+up|skyrocket\w*|shot\s+up|too\s+(?:high|expensive)|insane|ridiculous|outrageous|greedy|absurd|crazy|steep|up\s+again|doubling)\b`),
      rx(String.raw`\b(?:raised|increased|hiked|doubled|tripled|jacked|bumped|hiking)\s+(?:up\s+)?(?:the\s+|their\s+|my\s+)?(?:prices?|pricing|cost|subscription|fees?)\b`),
      rx(String.raw`\b(?:used\s+to\s+be|use\s+to\s+be|formerly|previously)\s+(?:\w+\s+){0,2}?free\b`),
      rx(String.raw`\bwas\s+(?:totally\s+|completely\s+|once\s+|fully\s+)?free\s+(?:before|until|for|and\s+now)\b`),
      rx(String.raw`\b(?:now|suddenly|recently)\s+(?:\w+\s+){0,3}?(?:costs?|charges?|wants?|asks?\s+for)\s+(?:me\s+)?(?:\$|£|€|\d)`),
      rx(String.raw`\b(?:removed|took\s+away|taking\s+away|stripped|killed|dropped|gutted|nerfed|crippled|removing)\s+(?:\w+\s+){0,3}?(?:free\s+(?:features?|version|tier|plan|content|access)|(?:features?|everything)\b${GAP(25)}\b(?:behind|to)\s+(?:the\s+)?(?:pay\s?wall|premium|pro|paid|subscription))\b`),
      rx(String.raw`\bfree\s+(?:version|tier|plan)\b${GAP(40)}\b(?:useless|gutted|crippled|nerfed|limited|removed|worthless|ruined|gone|pointless|killed|joke)\b`),
      rx(String.raw`\b(?:greedy|greed|cash[\s-]?grab|money[\s-]?grab\w*|nickel[\s-]and[\s-]dim\w*|overpriced|too\s+expensive|price\s+gouging)\b`)
    ]
  }
];

// Scope negation to the actual hit. "No crashes, but it freezes" still reports
// freezing. Negatives inside "can't cancel" and "doesn't work" ARE the pain.

// ─────────────────────────────────────────────────────────────
// Sound Regex-AST -> 2-Group Mandatory Literal Anchor Compiler
// + Flat Int32Array Aho-Corasick Automaton
// ─────────────────────────────────────────────────────────────

const STOP_WORDS = new Set([
  "a","an","the","and","or","nor","but","not","no","to","of","in","on","at","by","for","with","from",
  "as","is","are","was","were","be","been","being","do","does","did","have","has","had","it","its",
  "my","our","your","you","me","us","we","i","he","she","they","them","their","this","that","these",
  "those","will","all","any","some","so","up","out","off","new","now","old","too","very","just","more",
  "even","also","only","still","ever","never","again","every","get","got","go","see","say","set","put",
  "let","try","run","use","used","one","two","way","how","why","who","what","when","if","after","before",
  "since","until","back","bad","good","well","much","many","most","like","time","make","makes","made",
  "take","takes","took","keep","keeps","really","about","into","over","then","than","there","here","same",
  "such","other"
]);

const CONTRACTION_STEMS = new Set([
  "can","cant","won","wont","don","dont","doesn","doesnt","didn","didnt",
  "isn","isnt","aren","arent","wasn","wasnt","weren","werent",
  "hasn","hasnt","haven","havent","hadn","hadnt",
  "couldn","couldnt","wouldn","wouldnt","shouldn","shouldnt"
]);

// Boundary flags: 1 = left \b, 2 = right \b, 4 = plural-optional right \b (e.g. ads?)
function termCost(t) {
  const s = t.s, f = t.f;
  const bounded = ((f & 1) ? 1 : 0) + ((f & 6) ? 1 : 0);
  if (CONTRACTION_STEMS.has(s)) return 10000;
  if (s.length <= 1) return 1000;
  if (s.length === 2) return STOP_WORDS.has(s) ? 400 : bounded === 2 ? 12 : bounded === 1 ? 45 : 140;
  if (STOP_WORDS.has(s)) return 80;
  if (s.length === 3) return bounded === 2 ? 4 : bounded === 1 ? 9 : 20;
  if (s.length === 4) return bounded >= 1 ? 2.5 : 6;
  if (s.length === 5) return 1.8;
  return 1;
}

function groupCost(g) {
  let c = 0;
  for (let i = 0; i < g.length; i++) c += termCost(g[i]);
  return c;
}

function groupHasContraction(g) {
  for (let i = 0; i < g.length; i++) if (CONTRACTION_STEMS.has(g[i].s)) return true;
  return false;
}

function dedupeTerms(arr) {
  const map = new Map();
  for (let i = 0; i < arr.length; i++) {
    const t = arr[i];
    const prev = map.get(t.s);
    if (!prev) map.set(t.s, { s: t.s, f: t.f });
    else {
      let nf = 0;
      if ((prev.f & 1) && (t.f & 1)) nf |= 1;
      if ((prev.f & 2) && (t.f & 2)) nf |= 2;
      else if ((prev.f & 6) && (t.f & 6)) nf |= 4;
      prev.f = nf;
    }
  }
  const sorted = [...map.values()].sort((a, b) => a.s.length - b.s.length || (a.s < b.s ? -1 : 1));
  const out = [];
  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i];
    let subsumed = false;
    for (let j = 0; j < out.length; j++) {
      const prev = out[j];
      if ((prev.f === 0 && cur.s.includes(prev.s)) || prev.s === cur.s) { subsumed = true; break; }
    }
    if (!subsumed) out.push(cur);
  }
  return out;
}

function extractAnchorGroups(source) {
  let i = 0;
  const n = source.length;
  function peekWB(pos = i) { return pos + 1 < n && source[pos] === "\\" && source[pos + 1] === "b"; }
  function peekOptPlural(pos = i) { return pos + 3 < n && (source[pos] === "s" || source[pos] === "S") && source[pos + 1] === "?" && peekWB(pos + 2); }
  function flushRun(state, rFlag) {
    if (state.run.length > 0) {
      state.cands.push([{ s: state.run, f: (state.runLB ? 1 : 0) | rFlag }]);
      state.run = "";
      state.runLB = false;
    }
  }
  function parseAlternation(outerLB, outerRB) {
    const branches = [parseBranch(outerLB, outerRB)];
    while (i < n && source[i] === "|") { i++; branches.push(parseBranch(outerLB, outerRB)); }
    if (branches.length === 1) return branches[0];
    const picked = [];
    for (let bi = 0; bi < branches.length; bi++) {
      const b = branches[bi];
      if (!b.cands.length) return { run: "", runLB: false, cands: [] };
      let best = b.cands[0], bestC = groupCost(best);
      for (let ci = 1; ci < b.cands.length; ci++) {
        const c = groupCost(b.cands[ci]);
        if (c < bestC) { bestC = c; best = b.cands[ci]; }
      }
      for (let ti = 0; ti < best.length; ti++) picked.push(best[ti]);
    }
    const merged = dedupeTerms(picked);
    return { run: "", runLB: false, cands: merged.length ? [merged] : [] };
  }
  function parseAtom(curLB) {
    const ch = source[i];
    if (ch === "(") {
      i++;
      let zeroWidth = false;
      if (source[i] === "?") {
        i++;
        if (source[i] === ":") i++;
        else if (source[i] === "=" || source[i] === "!") { i++; zeroWidth = true; }
        else if (source[i] === "<" && (source[i + 1] === "=" || source[i + 1] === "!")) { i += 2; zeroWidth = true; }
      }
      let depth = 1, k = i;
      while (k < n && depth > 0) {
        if (source[k] === "\\") { k += 2; continue; }
        if (source[k] === "[") { k++; if (source[k] === "^") k++; if (source[k] === "]") k++; while (k < n && source[k] !== "]") { if (source[k] === "\\") k++; k++; } k++; continue; }
        if (source[k] === "(") depth++;
        else if (source[k] === ")") depth--;
        k++;
      }
      const gRB = !zeroWidth && peekWB(k) ? 2 : !zeroWidth && peekOptPlural(k) ? 4 : 0;
      const inner = parseAlternation(zeroWidth ? false : curLB, gRB);
      if (source[i] === ")") i++;
      if (zeroWidth) return { kind: "break", lb: false };
      return { kind: "group", cands: inner.cands, lb: false };
    }
    if (ch === "[") {
      i++;
      if (source[i] === "^") i++;
      if (source[i] === "]") i++;
      while (i < n && source[i] !== "]") { if (source[i] === "\\") i++; i++; }
      if (source[i] === "]") i++;
      return { kind: "break", lb: false };
    }
    if (ch === "\\") {
      i++;
      const esc = source[i++];
      if (esc === "b") return { kind: "break", lb: true };
      if (esc === "x") { i += 2; return { kind: "break", lb: false }; }
      if (esc === "u") { i += 4; return { kind: "break", lb: false }; }
      return { kind: "break", lb: false };
    }
    if (ch === "^" || ch === "$" || ch === ".") { i++; return { kind: "break", lb: false }; }
    i++;
    const lower = ch.toLowerCase();
    if (lower >= "a" && lower <= "z") return { kind: "letter", ch: lower, lb: false, isApos: false };
    return { kind: "break", lb: false, isApos: ch === "'" };
  }
  function parseQuantifier() {
    if (i >= n) return { min: 1, max: 1 };
    const ch = source[i];
    if (ch === "?") { i++; if (source[i] === "?") i++; return { min: 0, max: 1 }; }
    if (ch === "*") { i++; if (source[i] === "?") i++; return { min: 0, max: Infinity }; }
    if (ch === "+") { i++; if (source[i] === "?") i++; return { min: 1, max: Infinity }; }
    if (ch === "{") {
      let j = i + 1, m1 = 0, hasM1 = false;
      while (j < n && source[j] >= "0" && source[j] <= "9") { m1 = m1 * 10 + (source.charCodeAt(j) - 48); hasM1 = true; j++; }
      let max = m1;
      if (hasM1 && source[j] === ",") {
        j++;
        if (source[j] === "}") max = Infinity;
        else { max = 0; while (j < n && source[j] >= "0" && source[j] <= "9") { max = max * 10 + (source.charCodeAt(j) - 48); j++; } }
      }
      if (hasM1 && source[j] === "}") { j++; if (source[j] === "?") j++; i = j; return { min: m1, max }; }
    }
    return { min: 1, max: 1 };
  }
  function parseBranch(outerLB, outerRB) {
    const state = { run: "", runLB: false, cands: [] };
    let curLB = outerLB, skipAposTail = false;
    while (i < n && source[i] !== "|" && source[i] !== ")") {
      const atom = parseAtom(curLB);
      const q = parseQuantifier();
      if (skipAposTail) {
        skipAposTail = false;
        if (atom.kind === "letter") { curLB = false; continue; }
      }
      if (q.min === 0) { flushRun(state, 0); curLB = false; continue; }
      if (atom.kind === "letter") {
        if (state.run.length === 0) state.runLB = curLB;
        state.run += atom.ch;
        if (q.max > 1) flushRun(state, 0);
        else if (peekWB()) flushRun(state, 2);
        else if (peekOptPlural()) flushRun(state, 4);
        curLB = false;
      } else {
        flushRun(state, 0);
        if (atom.kind === "group" && atom.cands.length) {
          for (let ci = 0; ci < atom.cands.length; ci++) state.cands.push(atom.cands[ci]);
        }
        skipAposTail = Boolean(atom.isApos && q.min === 1 && q.max === 1);
        curLB = atom.lb && q.min === 1 && q.max === 1;
      }
    }
    flushRun(state, outerRB);
    return state;
  }
  return parseAlternation(false, 0).cands;
}

const WEDGE_COUNT = WEDGES.length;
const WEDGE_INDEX = new Map();
const WEDGE_NAME_BY_ID = new Map();
const ALL_PATTERNS = [];
const PAT_WEDGE_IDX = [];
const PAT_WEDGE_BIT = [];
const PAT_NEED_MASK = [];
const REVIEW_ALWAYS_PATS = [];
let REVIEW_ALWAYS_MASK = 0;

const trieNext = [new Int32Array(26).fill(-1)];
const trieOut = [[]];

function insertAnchor(str, patIdx, bit, flags) {
  let state = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i) - 97;
    let nx = trieNext[state][ch];
    if (nx === -1) {
      nx = trieNext.length;
      trieNext[state][ch] = nx;
      trieNext.push(new Int32Array(26).fill(-1));
      trieOut.push([]);
    }
    state = nx;
  }
  trieOut[state].push({ patIdx, bit, len: str.length, flags });
}

for (let wi = 0; wi < WEDGE_COUNT; wi++) {
  const w = WEDGES[wi];
  WEDGE_INDEX.set(w.id, wi);
  WEDGE_NAME_BY_ID.set(w.id, w.name);
  const wBit = 1 << wi;
  for (let pi = 0; pi < w.patterns.length; pi++) {
    const pattern = w.patterns[pi];
    const patIdx = ALL_PATTERNS.length;
    ALL_PATTERNS.push(pattern);
    PAT_WEDGE_IDX.push(wi);
    PAT_WEDGE_BIT.push(wBit);

    const cands = extractAnchorGroups(pattern.source).filter((g) => !(g.length === 1 && g[0].s.length === 1));
    if (!cands.length) {
      PAT_NEED_MASK.push(0);
      REVIEW_ALWAYS_PATS.push(patIdx);
      REVIEW_ALWAYS_MASK |= wBit;
      continue;
    }
    cands.sort((a, b) => groupCost(a) - groupCost(b));
    const g0 = cands[0];
    if (groupHasContraction(g0)) {
      REVIEW_ALWAYS_PATS.push(patIdx);
      REVIEW_ALWAYS_MASK |= wBit;
    }
    for (let ti = 0; ti < g0.length; ti++) insertAnchor(g0[ti].s, patIdx, 1, g0[ti].f);
    let need = 1;
    if (cands.length >= 2) {
      const g1 = cands[1];
      if (groupCost(g1) < 500 && !groupHasContraction(g1)) {
        let same = g0.length === g1.length;
        if (same) {
          for (let k = 0; k < g0.length; k++) if (g0[k].s !== g1[k].s) { same = false; break; }
        }
        if (!same) {
          for (let ti = 0; ti < g1.length; ti++) insertAnchor(g1[ti].s, patIdx, 2, g1[ti].f);
          need = 3;
        }
      }
    }
    PAT_NEED_MASK.push(need);
  }
}

const NUM_PATTERNS = ALL_PATTERNS.length;
const NUM_STATES = trieNext.length;
const acNext = new Int32Array(NUM_STATES << 5);
const acFail = new Int32Array(NUM_STATES);
const acOutStart = new Int32Array(NUM_STATES);
const acOutLen = new Int32Array(NUM_STATES);

const bfsQueue = new Int32Array(NUM_STATES);
let qHead = 0, qTail = 0;
for (let c = 0; c < 26; c++) {
  const nx = trieNext[0][c];
  if (nx !== -1) { acNext[c] = nx; acFail[nx] = 0; bfsQueue[qTail++] = nx; }
}
while (qHead < qTail) {
  const s = bfsQueue[qHead++], sBase = s << 5;
  const f = acFail[s], fBase = f << 5;
  const fOut = trieOut[f];
  if (fOut.length) {
    const sOut = trieOut[s];
    for (let k = 0; k < fOut.length; k++) sOut.push(fOut[k]);
  }
  const row = trieNext[s];
  for (let c = 0; c < 26; c++) {
    const nx = row[c];
    if (nx !== -1) { acNext[sBase | c] = nx; acFail[nx] = acNext[fBase | c]; bfsQueue[qTail++] = nx; }
    else acNext[sBase | c] = acNext[fBase | c];
  }
}

let totalOut = 0;
for (let s = 0; s < NUM_STATES; s++) totalOut += trieOut[s].length;
const acOutPat = new Int32Array(totalOut);
const acOutBit = new Uint8Array(totalOut);
const acOutLenStr = new Uint8Array(totalOut);
const acOutFlags = new Uint8Array(totalOut);
const acOutWBit = new Int32Array(totalOut);
let outCursor = 0;
for (let s = 0; s < NUM_STATES; s++) {
  const list = trieOut[s];
  acOutStart[s] = outCursor;
  acOutLen[s] = list.length;
  for (let k = 0; k < list.length; k++) {
    const e = list[k];
    acOutPat[outCursor] = e.patIdx;
    acOutBit[outCursor] = e.bit;
    acOutLenStr[outCursor] = e.len;
    acOutFlags[outCursor] = e.flags;
    acOutWBit[outCursor] = PAT_WEDGE_BIT[e.patIdx];
    outCursor++;
  }
}

const PAT_WEDGE_IDX_ARR = Int32Array.from(PAT_WEDGE_IDX);
const PAT_WEDGE_BIT_ARR = Int32Array.from(PAT_WEDGE_BIT);
const PAT_NEED_ARR = Uint8Array.from(PAT_NEED_MASK);
const ALWAYS_PATS_ARR = Int32Array.from(REVIEW_ALWAYS_PATS);

// Reusable scratch buffers (zero allocations per scan).
let curStamp = 0;
const patStamp = new Int32Array(NUM_PATTERNS);
const patState = new Uint8Array(NUM_PATTERNS);
const hitPats = new Int32Array(NUM_PATTERNS);
const bestScoreArr = new Int32Array(WEDGE_COUNT);
const bestPhraseArr = new Array(WEDGE_COUNT);

function nextStamp() {
  curStamp = (curStamp + 1) | 0;
  if (curStamp === 0) { patStamp.fill(0); curStamp = 1; }
  return curStamp;
}

function isWordCode(c) {
  return (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 95;
}

function acScanPats(text, allowedMask) {
  const stamp = nextStamp();
  const len = text.length;
  let state = 0;
  let hitCount = 0;
  if (ALWAYS_PATS_ARR.length !== 0) {
    for (let k = 0; k < ALWAYS_PATS_ARR.length; k++) {
      const p = ALWAYS_PATS_ARR[k];
      if ((PAT_WEDGE_BIT_ARR[p] & allowedMask) !== 0) {
        hitPats[hitCount++] = p;
        patStamp[p] = stamp;
        patState[p] = PAT_NEED_ARR[p];
      }
    }
  }
  for (let i = 0; i < len; i++) {
    const ch = (text.charCodeAt(i) | 32) - 97;
    if (ch >= 0 && ch < 26) {
      state = acNext[(state << 5) | ch];
      const oLen = acOutLen[state];
      if (oLen !== 0) {
        const oStart = acOutStart[state];
        const oEnd = oStart + oLen;
        for (let k = oStart; k < oEnd; k++) {
          const wb = acOutWBit[k];
          if ((wb & allowedMask) === 0) continue;
          const flags = acOutFlags[k];
          if (flags !== 0) {
            if ((flags & 1) !== 0) {
              const prevIdx = i - acOutLenStr[k];
              if (prevIdx >= 0 && isWordCode(text.charCodeAt(prevIdx))) continue;
            }
            if ((flags & 2) !== 0) {
              const nextIdx = i + 1;
              if (nextIdx < len && isWordCode(text.charCodeAt(nextIdx))) continue;
            } else if ((flags & 4) !== 0) {
              const nextIdx = i + 1;
              if (nextIdx < len) {
                const nc = text.charCodeAt(nextIdx);
                if (isWordCode(nc) && ((nc !== 115 && nc !== 83) || (nextIdx + 1 < len && isWordCode(text.charCodeAt(nextIdx + 1))))) continue;
              }
            }
          }
          const p = acOutPat[k];
          const bit = acOutBit[k];
          let st;
          if (patStamp[p] !== stamp) {
            patStamp[p] = stamp;
            st = bit;
            patState[p] = st;
          } else {
            st = patState[p];
            if ((st & bit) !== 0) continue;
            st |= bit;
            patState[p] = st;
          }
          if (st === PAT_NEED_ARR[p]) hitPats[hitCount++] = p;
        }
      }
    } else {
      state = 0;
    }
  }
  return hitCount;
}

// ─────────────────────────────────────────────────────────────
// Hoisted dismissal regexes (exact parity with original rules)
// ─────────────────────────────────────────────────────────────

const DENIED = /\b(?:without|no|zero|never|not|hardly|[a-z]+n't|free of|fixed|fixes|fixing|resolved|solved|removed|stopped|gone are|no issues? with|no problems? with)\s+(?:(?:a|an|the|my|any|more|longer|once|ever|even|been|having|had|have|getting|really|constantly|too|many|forced|single|such|keep)\s+){0,4}$/i;
const RESOLVED = /^(?:[-\s]free\b|\s+(?:has |have |is |are |was |were |now |been |finally |all )*(?:fixed|resolved|gone|solved|stopped|no longer (?:happens?|occurs?))\b)/i;
const DENIED_INSIDE = /\b(?:never|no longer|not|[a-z]+n't)\s+(?:(?:been|really|ever|very|even|that|so|too|actually|still|a)\s+){0,3}(?:charg\w*|bill\w*|debit\w*|renew\w*|drain\w*|crash\w*|slow|freez\w*|incorrect|inaccurate|wrong|misleading|bad|generic|expensive|confusing|unresponsive|messed up|jacked up|broken|breaks?|broke|ruin\w*|terrible|awful|horrible|clutter\w*|problems?|issues?|buggy|glitch\w*|lost|worse|removed)\b/i;

const D_NO_ISSUES_WITH = /\b(?:no|never had|haven't had|had no|don't have) (?:an? |any )?(?:issues?|problems?|trouble) with (?:the |this |my )?(?:app |phone |timer |game )?$/i;
const D_DONT_THINK = /\b(?:don't|didn't|never) (?:think|find|feel) (?:that )?(?:the |this |it is )?$/i;
const D_COORD_NEG = /\b(?:no|never|without|not|zero|fixed|removed|resolved|[a-z]+n't)\s+(?:more |any |the )?(?:crash\w*|freez\w*|glitch\w*|bugs?|ads?|paywalls?|lag\w*|cluttered|confus\w*)\s+(?:or|and|nor)\s+$/i;
const D_NO_RESP = /\bno response\b/i;
const D_RESP_CONTACT = /\b(?:emails?|tickets?|support(?! (?:button|menu|tab|link|icon))|customer service|contacted|messaged|sent (?:a|them)|help desk|from (?:them|the team))\b/i;
const D_RESP_CONTROL = /\b(?:buttons?|menu|icons?|taps?|tapped|tapping|click\w*|press(?:ing|ed)?|touch(?:ing|ed)?)\b/i;

const D_PW_NOBODY = /\b(?:nobody|no one|nothing) (?:is |was )?$/i;
const D_PW_FORC = /^forc/i;
const D_ONB_LESS_CLUTTER = /\b(?:reduces?|fixes|removes?|clears?|less|without|no more) (?:the )?clutter\b/i;
const D_ONB_FEATURES_END = /features$/i;
const D_ONB_FEATURES_AFTER = /^\s+(?:to choose from|i love|to try|for free)\b/i;
const D_ONB_FEATURES_BEFORE = /\b(?:taking away|removing|removed|lost|took away)\s+$/i;
const D_ONB_CTRL_AFTER = /\b(?:visible|taps?|tapped|click\w*|press\w*|unresponsive)\b/i;
const D_ONB_OVERWHELM = /^overwhelming$/i;
const D_ONB_OVERWHELM_BEFORE = /\b(?:ads?|advertising|notifications?|subscription|price|fees?|charges?)\s+(?:(?:are|was|is|were|can be|really|too|so|quite) )*$/i;
const D_ONB_CONFUS = /^confus/i;
const D_ONB_CONFUS_BEFORE = /\b(?:predictions?|horoscopes?|readings?|answers?)\b/i;
const D_CTRL_FIXED_AFTER = /^,?\s+(?:but |and )?(?:now )?(?:that |it )?(?:is |was |has been )?(?:now )?(?:fixed|resolved|working|works)\b/i;

const D_REG_USE_END = /\buse (?:\w+ ){0,3}(?:function|feature|button|shortcut|scanner|tracker)$/i;
const D_REG_USE_AFTER = /^\s+(?:for free|unless|without (?:a |my |the )?(?:subscr\w*|plan|pay\w*|premium))\b/i;
const D_REG_DOESNT_WORK = /^(?:(?:doesn't|won't|didn't) (?:even )?work|stopped working)$/i;
const D_REG_SUB_BEFORE = /\b(?:membership|family plan|subscription|paid plan)\s+(?:still |just )?$/i;
const D_REG_TIER_AFTER = /^\s+as (?:a |the )?(?:free |paid )?(?:tier|plan|offering|business model)\b/i;
const D_REG_UPD_FIXED = /\b(?:update|patch|upgrade|release)\w*\s+(?:has |finally )?(?:fixed|resolved|solved|corrected)\b/i;
const D_REG_FIXED_BEFORE = /\b(?:fixed|resolved|solved|corrected)\s+(?:an? |the )?(?:terrible |annoying |major |serious )?$/i;
const D_REG_CANT_ANY = /\b(?:can't|couldn't) (?:even )?(?:log|save|use|do) anything$/i;
const D_REG_WITHOUT_ADS = /^\s+without\b.*\b(?:ads?|subscription|paying|premium)\b/i;

const D_SUP_SOCIAL_AFTER = /\b(?:invitation|dating|match|friends?|followers?|family|birthday|wedding)\b/i;
const D_SUP_NORM_CTX = /\b(?:support|ticket|service|help ?desk)\b/i;

const D_BIL_EXPECTED = /^(?:\s+(?:me|us|my card))?\s+(?:exactly (?:what|as)|the (?:right|correct|agreed) amount|as (?:expected|agreed|promised))\b/i;
const D_BIL_RENEW = /renew/i;
const D_BIL_RENEW_BEFORE = /\b(?:turned? off|cancel(?:led|ing|ling|ed)?|disabled|chose|enabled|opted (?:in|out) (?:of|to)|supports?)\s+$/i;
const D_BIL_RENEW_AFTER = /\b(?:turn (?:it|them) off|as expected|works? (?:fine|well|great))\b/i;

const D_NOTIF_WIDGET = /^widgets?\b/i;
const D_NOTIF_HOMESCREEN = /\bon my home screen and not\b/i;

const D_PRICE_ENERGY = /\benergy\b/i;
const D_PRICE_GYM = /\b(?:gym|exercise|workouts?|running|physical|jog|yoga|cycling|eating|miles?)\b/i;
const D_PRICE_LIMIT = /\b(?:refill|pay|hearts?|lessons?|limit|ads?)\b/i;

const D_PRIV_CREEPY = /^(?:creepy|creepily|sketchy|shady|invasive)$/i;
const D_PRIV_CTX = /\b(?:tracking|data|permission\w*|privacy|location|mic|listen\w*|camera|contacts|personal|access|spy\w*)\b/i;
const D_PRIV_OPTIN = /\b(?:opted in to|agreed to|i chose to|i allowed|i granted|explained why they need)\s+$/i;
const D_PRIV_TRACK = /\b(?:tracks?|records?|monitors?) (?:my|our|your) activity\b/i;
const D_PRIV_CONSENT = /\b(?:permission|consent|without|creepy|invasive|unwanted|unnecessary)\b/i;

const D_AI_SUPPORT_TALK = /(?:only (?:talk|speak) to|customer service|customer support)\b/i;
const D_AI_USELESS = /(?:useless|terrible|awful) ai/i;
const D_AI_SUPPORT_CTX = /\b(?:support|customer service|email|refund|ticket|contacted|reply|respond)\b/i;
const D_AI_ANS_RESP = /\b(?:answer|response)\b/i;

const D_ADS_STOPPED = /\b(?:stopped showing|disabled|removed|turned off)(?:\s+\w+){0,2}\s+$/i;

const D_CRASH_STREAK = /\bstreak\s+$/i;
const D_CRASH_FREEZ = /^freez\w*$/i;
const D_CRASH_FREEZ_AFTER = /^\s+(?:the|your|my|a|some|dough|food|meals|soup|fruit|credit|account)\b/i;
const D_CRASH_SUP_BEFORE = /\b(?:support|customer service|team|developer)\s+(?:is |was |has been )?$/i;
const D_CRASH_UNRESP = /^unresponsive$/i;

const D_LOG_AGAIN = /^(?:logged|signed) in again$/i;
const D_LOG_AGAIN_BEFORE = /\b(?:had to|forced|made me|keeps?|asks?|every time)\b/i;
const D_LOG_STREAK_HIT = /^(?:broke|ended|reset|ruined)\b/i;
const D_LOG_STREAK_END = /streak$/i;
const D_LOG_VOL_BEFORE = /\b(?:i|we|you|voluntarily|intentionally|manually)\s+$/i;
const D_LOG_OUT = /^(?:signed|logged) me out$/i;
const D_LOG_OUT_PERSON = /\b(?:teacher|parent|coach|manager)\s+$/i;
const D_LOG_OUT_AFTER = /^\s+(?:as (?:expected|requested)|on purpose|at my request)\b/i;
const D_LOG_PAY_AGAIN = /\b(?:payment|price|pay|subscription)\b.*\bagain$/i;
const D_LOG_LOSE = /^(?:lose|losing|lost)\b/i;
const D_LOG_IF_BEFORE = /\b(?:if|until|unless|in case|worried|afraid|don't want to|scared|might|could)(?: (?:i|we|you|they|i'll|i'd|you'll|i'm|to|ever|accidentally)){0,2} $/i;
const D_LOG_DEL_ACC = /^deleted (?:my |the )?account\b/i;
const D_LOG_DEL_AGENT = /\b(?:app|they|it|service|team|support|automatically|randomly|someone|system|without)\b/i;
const D_LOG_DEL_I_BEFORE = /\b(?:since|but|then|i)\s+$/i;
const D_LOG_USER_DEL_BEFORE = /\b(?:i|we|i've|we've|i have|we have|manually|intentionally|to)\s+(?:just |already )?$/i;
const D_LOG_USER_DEL_HIT = /^(?:deleted|erased|wiped)\b/i;
const D_LOG_FOOD = /\blog in\s+(?:food|meals?|calories|entries|steps|water|workouts?)\b/i;

const D_PERF_SLOW_DOWN = /^slow down$/i;
const D_PERF_SLOW_AFTER = /^(?:\s+(?:the|my|a|your))?\s+(?:narrat\w*|voice|audio|speech|video|playback|music|pace|reading|speed)\b/i;

function dismissed(norm, match, id) {
  const hit = match[0];
  const idx = match.index;
  const before = norm.slice(idx > 65 ? idx - 65 : 0, idx);
  const after = norm.slice(idx + hit.length, idx + hit.length + 65);
  if (DENIED.test(before) || RESOLVED.test(after) || DENIED_INSIDE.test(hit)) return true;
  if (D_NO_ISSUES_WITH.test(before) || D_DONT_THINK.test(before)) return true;

  switch (id) {
    case "paywall":
      if (D_PW_NOBODY.test(before) && D_PW_FORC.test(hit)) return true;
      break;
    case "regression":
      if (D_NO_RESP.test(hit) && D_RESP_CONTACT.test(before + hit + after)) return true;
      if (D_REG_USE_END.test(hit) && D_REG_USE_AFTER.test(after)) return true;
      if (D_REG_DOESNT_WORK.test(hit) && (D_REG_SUB_BEFORE.test(before) || D_REG_TIER_AFTER.test(after))) return true;
      if (D_REG_UPD_FIXED.test(hit) || D_REG_FIXED_BEFORE.test(before)) return true;
      if (D_REG_CANT_ANY.test(hit) && D_REG_WITHOUT_ADS.test(after)) return true;
      if (CONTROL_HIT.test(hit) && (DEVICE_BEFORE.test(hit.replace(RESPONSE_END, "")) || D_CTRL_FIXED_AFTER.test(after))) return true;
      break;
    case "support":
      if (D_NO_RESP.test(hit)) {
        const local = before + hit + after;
        if (D_RESP_CONTROL.test(local) && !D_RESP_CONTACT.test(local)) return true;
      }
      if (D_SUP_SOCIAL_AFTER.test(after) && !D_SUP_NORM_CTX.test(norm)) return true;
      break;
    case "onboarding":
      if (D_ONB_LESS_CLUTTER.test(hit)) return true;
      if (D_ONB_FEATURES_END.test(hit) && (D_ONB_FEATURES_AFTER.test(after) || D_ONB_FEATURES_BEFORE.test(before))) return true;
      if (CONTROL_HIT.test(hit)) {
        if (DEVICE_BEFORE.test(hit.replace(RESPONSE_END, "")) || D_CTRL_FIXED_AFTER.test(after) || !D_ONB_CTRL_AFTER.test(hit + after)) return true;
      }
      if (D_ONB_OVERWHELM.test(hit) && D_ONB_OVERWHELM_BEFORE.test(before)) return true;
      if (D_ONB_CONFUS.test(hit) && D_ONB_CONFUS_BEFORE.test(before)) return true;
      break;
    case "login":
      if (D_LOG_AGAIN.test(hit) && !D_LOG_AGAIN_BEFORE.test(before)) return true;
      if (D_LOG_STREAK_HIT.test(hit) && D_LOG_STREAK_END.test(hit) && D_LOG_VOL_BEFORE.test(before)) return true;
      if (D_LOG_OUT.test(hit) && (D_LOG_OUT_PERSON.test(before) || D_LOG_OUT_AFTER.test(after))) return true;
      if (D_LOG_PAY_AGAIN.test(hit)) return true;
      if (D_LOG_LOSE.test(hit) && D_LOG_IF_BEFORE.test(before)) return true;
      if (D_LOG_DEL_ACC.test(hit) && (!D_LOG_DEL_AGENT.test(before + after) || D_LOG_DEL_I_BEFORE.test(before))) return true;
      if (D_LOG_USER_DEL_BEFORE.test(before) && D_LOG_USER_DEL_HIT.test(hit)) return true;
      if (D_LOG_FOOD.test(hit + after)) return true;
      break;
    case "billing":
      if (D_BIL_EXPECTED.test(after)) return true;
      if (D_BIL_RENEW.test(hit) && (D_BIL_RENEW_BEFORE.test(before) || D_BIL_RENEW_AFTER.test(after))) return true;
      break;
    case "notifications":
      if (D_NOTIF_WIDGET.test(hit) && D_NOTIF_HOMESCREEN.test(hit)) return true;
      break;
    case "price":
      if (D_PRICE_ENERGY.test(hit) && D_PRICE_GYM.test(norm) && !D_PRICE_LIMIT.test(norm)) return true;
      break;
    case "privacy":
      if (D_PRIV_CREEPY.test(hit) && !D_PRIV_CTX.test(norm)) return true;
      if (D_PRIV_OPTIN.test(before)) return true;
      if (D_PRIV_TRACK.test(hit) && !D_PRIV_CONSENT.test(norm)) return true;
      break;
    case "ai":
      if (D_AI_SUPPORT_TALK.test(norm) && D_AI_USELESS.test(hit)) return true;
      if (D_AI_SUPPORT_CTX.test(norm) && D_AI_ANS_RESP.test(hit)) return true;
      break;
    case "ads":
      if (D_ADS_STOPPED.test(before)) return true;
      break;
    case "crash":
      if (RESPONSE_END.test(hit) && CONTROL_BEFORE.test(before) && !DEVICE_BEFORE.test(before)) return true;
      if (D_CRASH_STREAK.test(before) || (D_CRASH_FREEZ.test(hit) && D_CRASH_FREEZ_AFTER.test(after))) return true;
      if (D_CRASH_SUP_BEFORE.test(before) && D_CRASH_UNRESP.test(hit)) return true;
      break;
    case "performance":
      if (D_PERF_SLOW_DOWN.test(hit) && D_PERF_SLOW_AFTER.test(after)) return true;
      break;
  }

  return D_COORD_NEG.test(before);
}

const FRICTION = /\b(?:can['’]t|won['’]t|doesn['’]t|cannot|unable|lost|without|forced|stuck|removed|missing|unusable|broken|wrong|charge[ds]?|cancel|paywall|every time|no longer|used to|instead of|after|when|before|since|because|until|each time|now)\b/i;
const DETAIL = /[\d£$€]|\b(?:button|tap|screen|settings|account|update|version|steps?|login|lesson|streak|subscription|trial|premium|features?|history|search|scan\w*|barcode|diary|meals?|friends?|entries|menu|layout|chart|reading|predict\w*|horoscope\w*|notification\w*|email|watch|phone|ipad|mic|microphone|listening|download\w*|minutes?|seconds?|days?)\b/i;
const SPECIFIC = {
  privacy: /contacts|microphone|\bmic\b|camera|access|before|permission|data|location/i,
  paywall: /barcode|scanner|behind|locked|before|trial|without|subscription/i,
  price: /increas|raised|doubl|price|refill|limit|premium feature|energy|hearts|used to be free|[£$€]\d/i,
  billing: /after|twice|despite|before|without|annual|cancel|trial|charg\w* (?:me|my)|recogni[sz]ed/i,
  ads: /after|cover|block|push|skip|every|finish|screen/i,
  regression: /copy|tap|swipe|press|edit|scan|click|save|send|share|button|bottom|undo|delete|add\b|sync|download/i,
  onboarding: /swip|taps?|click|scroll|controls|overlap|buried|menus?|navigate|circle|screen|diary|next question/i,
  login: /sign[ -]?in|log[ -]?in|sign[ -]?out|log\w* me out|sync|streak|recover|password|lost/i,
  crash: /startup|loading|when|launch|open|screen|reinstall|home|after/i,
  ai: /repetitive|generic|wrong|inaccurate|details|identical|ingredients?|tone|calories|predictions?|repeats|negative|misidentif/i,
  support: /automated|repl(y|ied)|response|ticket|days?|weeks?|refus\w*|denied|ignored/i
};

const SPECIFIC_BY_IDX = WEDGES.map((w) => SPECIFIC[w.id] || null);
const LEADING_CONN_RE = /^(?:also|and|so|but|why|yes|no)\b/i;
const NOISE_RE = /([!?.])\1{2,}|\b[A-Z]{5,}\s+[A-Z]{4,}|(?:https?:\/\/|www\.|[\w.-]@[\w.-]+\.)/;

function phraseScoreIdx(text, wi) {
  const len = text.length;
  let score = len >= 45 && len <= 200 ? 12 : len >= 25 && len <= 260 ? 3 : -4;
  if (len >= 60 && len <= 155) score += 2;
  if (FRICTION.test(text)) score += 4;
  const spec = SPECIFIC_BY_IDX[wi];
  if (spec && spec.test(text)) score += 5;
  if (DETAIL.test(text)) score += 3;
  if (LEADING_CONN_RE.test(text)) score--;
  if (NOISE_RE.test(text)) score -= 3;
  return score;
}

function evalHitPats(norm, hitCount) {
  let matched = 0;
  for (let i = 0; i < hitCount; i++) {
    const pIdx = hitPats[i];
    const pBit = PAT_WEDGE_BIT_ARR[pIdx];
    if ((matched & pBit) !== 0) continue;
    const wId = WEDGES[PAT_WEDGE_IDX_ARR[pIdx]].id;
    const pattern = ALL_PATTERNS[pIdx];
    pattern.lastIndex = 0;
    let m;
    while ((m = pattern.exec(norm)) !== null) {
      if (!m[0]) pattern.lastIndex++;
      else if (!dismissed(norm, m, wId)) { matched |= pBit; break; }
    }
  }
  return matched;
}

function getClauses(s) {
  if (s.clauses !== null) return s.clauses;
  const raw = s.text.split(CLAUSE_SPLIT_RE);
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    const clause = raw[i].trim();
    if (clause.length >= 35 && clause.length <= 200) {
      out.push({ text: clause, norm: normalizeForMatch(clause), testedMask: 0, matchedMask: 0 });
    }
  }
  s.clauses = out;
  return out;
}

function clauseMatchesWedge(c, wi, allowedMask) {
  const bit = 1 << wi;
  if ((c.testedMask & bit) === 0) {
    const needMask = allowedMask & ~c.testedMask;
    const hc = acScanPats(c.norm, needMask);
    if (hc > 0) c.matchedMask |= evalHitPats(c.norm, hc);
    c.testedMask |= needMask;
  }
  return (c.matchedMask & bit) !== 0;
}

function matchReview(review) {
  const body = review.body;
  const hasTitle = Boolean(review.title && review.title !== body);

  let candidates;
  let preHitCount = -1;
  if (!hasTitle && !HAS_SENT_BREAK_RE.test(body)) {
    const [a, b] = trimSpan(body, 0, body.length);
    if (b - a < 3) return [];
    const piece = a === 0 && b === body.length ? body : body.slice(a, b);
    const norm = normalizeForMatch(piece);
    preHitCount = acScanPats(norm, 0xFFFF);
    if (preHitCount === 0) return [];
    candidates = [{ text: piece, title: false, norm, context: [], start: a, sig: -1, clauses: null }];
  } else {
    candidates = splitSentences(body);
    if (hasTitle) {
      const titleSents = splitSentences(review.title, true);
      for (let i = 0; i < titleSents.length; i++) candidates.push(titleSents[i]);
    }
  }

  let matchedWedgesMask = 0;
  for (let ci = 0; ci < candidates.length; ci++) {
    const s = candidates[ci];
    const norm = s.norm;
    const hitCount = preHitCount >= 0 ? preHitCount : acScanPats(norm, 0xFFFF);
    if (hitCount === 0) continue;
    const sentMask = evalHitPats(norm, hitCount);
    if (sentMask === 0) continue;

    const titlePenalty = s.title ? 2 : 0;
    const sText = s.text;
    const sLen = sText.length;

    let rem = sentMask;
    while (rem !== 0) {
      const bit = rem & -rem;
      const wi = 31 - Math.clz32(bit);
      rem ^= bit;

      const consider = (phrase, extra) => {
        const score = phraseScoreIdx(phrase, wi) + extra - titlePenalty;
        if ((matchedWedgesMask & bit) === 0 || score > bestScoreArr[wi]) {
          matchedWedgesMask |= bit;
          bestScoreArr[wi] = score;
          bestPhraseArr[wi] = phrase;
        }
      };

      consider(sText, 0);
      if (sLen < 45) {
        const ctx = s.context;
        for (let k = 0; k < ctx.length; k++) {
          const context = ctx[k];
          if (context.length <= 200 && (FRICTION.test(context) || DETAIL.test(context))) consider(context, -2);
        }
      } else if (sLen > 200) {
        const clauses = getClauses(s);
        for (let k = 0; k < clauses.length; k++) {
          if (clauseMatchesWedge(clauses[k], wi, sentMask)) consider(clauses[k].text, -1);
        }
      }
    }
  }

  if (matchedWedgesMask === 0) return [];
  const hits = [];
  for (let wi = 0; wi < WEDGE_COUNT; wi++) {
    if ((matchedWedgesMask & (1 << wi)) !== 0) {
      hits.push({ id: WEDGES[wi].id, idx: wi, phrase: bestPhraseArr[wi], score: bestScoreArr[wi] });
    }
  }
  return hits;
}

export function detectWedges(text) {
  const hits = matchReview({ body: String(text || "") });
  const out = new Array(hits.length);
  for (let i = 0; i < hits.length; i++) {
    const h = hits[i];
    out[i] = { id: h.id, name: WEDGE_NAME_BY_ID.get(h.id), phrase: h.phrase };
  }
  return out;
}

// ─────────────────────────────────────────────────────────────
// Analysis
// ─────────────────────────────────────────────────────────────

export const RATING_FOCUS = {
  "1-2": { label: "1–2★", max: 2 },
  "1-3": { label: "1–3★", max: 3 },
  all: { label: "All ratings", max: 5 }
};

export function severityLabel(score) {
  if (score >= 70) return "Critical";
  if (score >= 45) return "High";
  return "Moderate";
}

function cmpDateDesc(a, b) {
  const da = a.date || "", db = b.date || "";
  return da === db ? 0 : db > da ? 1 : -1;
}

function wedgeSpike(counts, totals, versionList) {
  let total = 0, count = 0;
  for (let i = 0; i < versionList.length; i++) {
    const v = versionList[i];
    total += totals[v];
    count += counts[v] || 0;
  }
  let best = null;
  for (let i = 0; i < versionList.length; i++) {
    const version = versionList[i];
    const n = totals[version], hits = counts[version] || 0;
    const otherTotal = total - n, otherCount = count - hits;
    if (n < 4 || hits < 3 || otherTotal < 4) continue;
    const rate = hits / n, baseline = otherCount / otherTotal;
    if (rate < 0.2 || rate < baseline * 2) continue;
    const lift = baseline ? Math.round((10 * rate) / baseline) / 10 : null;
    const difference = rate - baseline;
    if (!best || difference > best.difference || (difference === best.difference && compareVersions(version, best.version) > 0)) {
      best = { version, count: hits, total: n, rate, otherCount, otherTotal, baseline, lift, difference };
    }
  }
  return best;
}

export function analyzeReviews(reviews, opts = {}) {
  const focusKey = Object.hasOwn(RATING_FOCUS, opts.ratingFocus) ? opts.ratingFocus : "1-2";
  const focusMax = RATING_FOCUS[focusKey].max;
  const minVersionReviews = opts.minVersionReviews || 5;

  const normalized = [];
  if (reviews) {
    for (let i = 0; i < reviews.length; i++) {
      const nr = normalizeReview(reviews[i]);
      if (nr) normalized.push(nr);
    }
  }
  const all = dedupeReviews(normalized);

  const ratingDist = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let ratingSum = 0, maxTs = 0;
  const focus = [];
  const vmap = new Map();

  for (let i = 0; i < all.length; i++) {
    const r = all[i], rt = r.rating;
    ratingDist[rt] += 1;
    ratingSum += rt;
    if (r.ts > maxTs) maxTs = r.ts;
    if (rt <= focusMax) focus.push(r);
    if (r.version) {
      let v = vmap.get(r.version);
      if (!v) { v = { version: r.version, total: 0, oneStar: 0, twoStar: 0, sum: 0, focusTotal: 0 }; vmap.set(r.version, v); }
      v.total += 1;
      v.sum += rt;
      if (rt === 1) v.oneStar += 1;
      else if (rt === 2) v.twoStar += 1;
      if (rt <= focusMax) v.focusTotal += 1;
    }
  }
  const windowEnd = opts.now || maxTs || 0;

  const versions = [...vmap.values()].sort((a, b) => compareVersions(a.version, b.version));
  const spikes = [];
  let cumTotal = 0, cumOne = 0;
  const focusTotals = Object.create(null);
  const focusVersionList = [];

  for (let idx = 0; idx < versions.length; idx++) {
    const v = versions[idx];
    v.oneStarRate = v.total ? v.oneStar / v.total : 0;
    v.lowRate = v.total ? (v.oneStar + v.twoStar) / v.total : 0;
    v.avgRating = v.total ? Math.round((v.sum / v.total) * 100) / 100 : 0;
    v.baselineRate = null;
    v.lift = null;
    v.isRegression = false;
    if (idx > 0 && v.total >= minVersionReviews && cumTotal >= minVersionReviews) {
      v.priorTotal = cumTotal;
      v.priorOne = cumOne;
      v.baselineRate = cumOne / cumTotal;
      if (cumOne) v.lift = Math.round((10 * v.oneStarRate) / v.baselineRate) / 10;
      const excess = v.oneStar - v.baselineRate * v.total;
      if (v.oneStarRate >= 0.15 && v.oneStarRate >= 1.75 * v.baselineRate && excess >= 2) {
        v.isRegression = true;
        spikes.push(v);
      }
    }
    cumTotal += v.total;
    cumOne += v.oneStar;
    if (v.focusTotal) { focusTotals[v.version] = v.focusTotal; focusVersionList.push(v.version); }
  }
  spikes.sort((a, b) => (b.oneStarRate - b.baselineRate) - (a.oneStarRate - a.baselineRate));
  const latestVersion = versions.length ? versions[versions.length - 1].version : "";

  const agg = new Array(WEDGE_COUNT);
  for (let i = 0; i < WEDGE_COUNT; i++) {
    agg[i] = { count: 0, oneStar: 0, recent30: 0, prior30: 0, helpful: 0, ratingSum: 0, byVersion: Object.create(null), quotes: [] };
  }
  const matches = Object.create(null);
  let unmatched = 0, recentTotal = 0, priorTotal = 0;
  for (let i = 0; i < focus.length; i++) {
    const r = focus[i];
    const age = r.ts ? (windowEnd - r.ts) / DAY_MS : Infinity;
    const recent = age >= 0 && age < 30;
    const prior = age >= 30 && age < 60;
    if (recent) recentTotal++;
    if (prior) priorTotal++;
    const hits = matchReview(r);
    if (!hits.length) { unmatched += 1; continue; }
    const ids = new Array(hits.length);
    const rt = r.rating, help = r.helpful || 0, ver = r.version;
    const qBonus = (5 - rt) * 2 + (help < 3 ? help : 3);
    for (let j = 0; j < hits.length; j++) {
      const hit = hits[j];
      ids[j] = hit.id;
      const a = agg[hit.idx];
      a.count += 1;
      a.ratingSum += rt;
      a.helpful += help;
      if (rt === 1) a.oneStar += 1;
      if (recent) a.recent30++;
      if (prior) a.prior30++;
      if (ver) a.byVersion[ver] = (a.byVersion[ver] || 0) + 1;
      a.quotes.push({ text: hit.phrase, rating: rt, version: ver, reviewId: r.id, author: r.author, date: r.date, helpful: help, score: hit.score + qBonus });
    }
    matches[r.id] = ids;
  }

  const ranked = new Array(WEDGE_COUNT);
  for (let wi = 0; wi < WEDGE_COUNT; wi++) {
    const w = WEDGES[wi], a = agg[wi];
    const share = focus.length ? a.count / focus.length : 0;
    const spike = wedgeSpike(a.byVersion, focusTotals, focusVersionList);
    const oneStarRatio = a.count ? a.oneStar / a.count : 0;
    const comparable = recentTotal >= 4 && priorTotal >= 4 && a.recent30 + a.prior30 >= 2;
    const recentRate = comparable ? a.recent30 / recentTotal : 0;
    const priorRate = comparable ? a.prior30 / priorTotal : 0;
    const trend = comparable ? (recentRate - priorRate) / (recentRate + priorRate) : 0;
    let score = 0;
    if (a.count > 0) {
      score = 40 * Math.min(1, share / 0.3) + 20 * oneStarRatio + 15 * Math.max(0, trend);
      if (spike) score += Math.min(15, 6 + 24 * spike.difference);
      if (a.count < 2) score *= 0.6;
      score = clamp(Math.round(score * w.weight), 0, 100);
    }

    const qList = a.quotes, qLen = qList.length;
    const taskCounts = {};
    const plans = new Array(qLen);
    for (let i = 0; i < qLen; i++) {
      const plan = experimentFor(w.id, qList[i].text);
      plans[i] = plan;
      taskCounts[plan.task] = (taskCounts[plan.task] || 0) + 1;
    }

    const bestByText = new Map();
    for (let i = 0; i < qLen; i++) {
      const q = qList[i], plan = plans[i], tl = q.text.length;
      if (plan.specific && tl >= 45 && tl <= 200) {
        const bump = 2 + taskCounts[plan.task];
        q.score += bump < 5 ? bump : 5;
      }
      const key = q.text.toLowerCase();
      const prev = bestByText.get(key);
      if (!prev || q.score > prev.score || (q.score === prev.score && cmpDateDesc(prev, q) > 0)) bestByText.set(key, q);
    }
    const ordered = [...bestByText.values()].sort((x, y) => y.score - x.score || cmpDateDesc(x, y));
    const quotes = ordered.slice(0, 6);
    if (spike) {
      let example = null;
      for (let i = 0; i < ordered.length; i++) {
        if (ordered[i].version === spike.version) { example = ordered[i]; break; }
      }
      if (example && !quotes.includes(example)) quotes[5] = example;
    }
    ranked[wi] = {
      id: w.id, name: w.name, count: a.count, share, oneStarCount: a.oneStar,
      recent30: a.recent30, prior30: a.prior30, trend: Math.round(trend * 100) / 100,
      helpful: a.helpful, avgRating: a.count ? Math.round((a.ratingSum / a.count) * 100) / 100 : 0,
      spike, byVersion: a.byVersion, taskCounts, score, severity: severityLabel(score), quotes
    };
  }
  ranked.sort((x, y) => y.score - x.score || y.count - x.count || WEDGE_INDEX.get(x.id) - WEDGE_INDEX.get(y.id));
  const leadingQuotes = new Set();
  for (let i = 0; i < ranked.length; i++) {
    const w = ranked[i];
    w.rank = i + 1;
    const first = w.quotes[0];
    if (!first) continue;
    let alternative = -1;
    for (let j = 0; j < w.quotes.length; j++) {
      const q = w.quotes[j];
      if (!leadingQuotes.has(q.text) && q.score >= first.score - 4) { alternative = j; break; }
    }
    if (alternative > 0) w.quotes.unshift(...w.quotes.splice(alternative, 1));
    leadingQuotes.add(w.quotes[0].text);
  }

  for (let i = 0; i < spikes.length; i++) {
    const v = spikes[i], ver = v.version;
    v.topWedges = ranked.filter((w) => (w.byVersion[ver] || 0) >= 2).sort((x, y) => (y.byVersion[ver] || 0) - (x.byVersion[ver] || 0)).slice(0, 3).map((w) => ({ id: w.id, name: w.name, count: w.byVersion[ver] }));
  }
  for (let i = 0; i < versions.length; i++) {
    const v = versions[i];
    if (!v.topWedges) {
      const ver = v.version;
      v.topWedges = ranked.filter((w) => (w.byVersion[ver] || 0) >= 1).sort((x, y) => (y.byVersion[ver] || 0) - (x.byVersion[ver] || 0)).slice(0, 2).map((w) => ({ id: w.id, name: w.name, count: w.byVersion[ver] }));
    }
    delete v.sum;
  }

  const sources = new Set(), appIdSet = new Set();
  for (let i = 0; i < all.length; i++) {
    if (all[i].appName) sources.add(all[i].appName);
    if (all[i].appId) appIdSet.add(all[i].appId);
  }
  const appIds = [...appIdSet];
  const appId = appIds.length === 1 ? appIds[0] : "";
  return {
    app: { name: opts.appName || (sources.size === 1 ? [...sources][0] : sources.size > 1 ? [...sources].join(" + ") : appId ? "App " + appId : "Your competitor"), appId },
    total: all.length, ratingFocus: focusKey, focusLabel: RATING_FOCUS[focusKey].label, focusCount: focus.length,
    recentTotal, priorTotal, unmatched,
    avgRating: all.length ? Math.round((ratingSum / all.length) * 100) / 100 : 0,
    ratingDist, windowEnd, latestVersion, wedges: ranked, matches, versions,
    regressions: { spikes, worst: spikes[0] || null }
  };
}

// ─────────────────────────────────────────────────────────────
// Sample data — two fictional apps, three versions, a v2.5 paywall + crash spike
// ─────────────────────────────────────────────────────────────

const s = (id, app, version, rating, date, author, title, body, helpful = 0) => ({
  id,
  source: "sample",
  appName: app,
  appId: app === "TrackZen" ? "sample-trackzen" : "sample-mealpulse",
  country: "us",
  version,
  rating,
  date,
  author,
  title,
  body,
  helpful
});

const SAMPLE_RAW = [
  // TrackZen v2.3
  s("tz-001", "TrackZen", "v2.3", 3, "2026-08-20", "RunnerAnna", "Widget stuck on yesterday", "Streak tracking is solid but the home screen widget never updates until I open the app."),
  s("tz-002", "TrackZen", "v2.3", 2, "2026-08-29", "dave_k", "Sync problems", "Sync between my iPhone and iPad is broken half the time. I lost two weeks of habit history after reinstalling.", 6),
  s("tz-003", "TrackZen", "v2.3", 3, "2026-09-04", "MiaWalks", "No export", "Love the streaks but there is no way to export my data to CSV. I do not want to be locked in."),
  s("tz-004", "TrackZen", "v2.3", 2, "2026-09-12", "gymbro_88", "Too many steps", "Onboarding asks twenty questions before showing anything. The interface is cluttered and confusing."),
  s("tz-005", "TrackZen", "v2.3", 1, "2026-09-18", "nightowl", "Battery hog", "Drains my battery in a couple of hours and the phone gets hot.", 4),
  s("tz-006", "TrackZen", "v2.3", 3, "2026-09-25", "lena_fit", "AI coach is off", "The AI coach suggestions are inaccurate and sometimes pure nonsense. Streak counter is fine though."),
  // TrackZen v2.4
  s("tz-007", "TrackZen", "v2.4", 2, "2026-10-07", "habitfan", "Ads started", "Never had ads before and now there is a full screen ad every time I check off a habit. Too many ads.", 9),
  s("tz-008", "TrackZen", "v2.4", 3, "2026-10-15", "ollie_p", "Reminders late", "Reminders arrive an hour late or never show up. Notifications are unreliable."),
  s("tz-009", "TrackZen", "v2.4", 2, "2026-10-22", "sarahj", "Price went up", "Subscription price doubled this month. It used to be affordable, now it feels greedy.", 5),
  s("tz-010", "TrackZen", "v2.4", 1, "2026-10-29", "kemal_t", "Can't log in", "I can't log in since this morning and it keeps logging me out. The password reset email never arrives."),
  s("tz-011", "TrackZen", "v2.4", 2, "2026-11-01", "commuterJ", "Offline useless", "No offline mode. On the subway the app is useless because it needs a constant internet connection."),
  s("tz-012", "TrackZen", "v2.4", 3, "2026-11-03", "priya_m", "Support never replied", "Emailed support twice about a missing streak and got no response. Support seems to ghost users."),
  // TrackZen v2.5
  s("tz-013", "TrackZen", "v2.5", 1, "2026-11-11", "vera_r", "Paywall everywhere", "Everything is behind a paywall now. The free version is useless after the update. Total bait and switch.", 31),
  s("tz-014", "TrackZen", "v2.5", 1, "2026-11-14", "marcus_b", "Crashes on launch", "Since the latest update the app crashes the moment I open it. Force closes every single time.", 22),
  s("tz-015", "TrackZen", "v2.5", 1, "2026-11-18", "joanne88", "Charged after cancelling", "I cancelled but was charged again $79.99 for the year. The cancel button is buried and impossible to find.", 27),
  s("tz-016", "TrackZen", "v2.5", 1, "2026-11-24", "tomas_w", "Scam", "Forced to subscribe just to see my own habits. Total scam, they locked my streaks behind a premium paywall.", 18),
  s("tz-017", "TrackZen", "v2.5", 2, "2026-11-29", "yuki_s", "Freezes on startup", "Freezes on the loading screen and then crashes. I reinstalled and it still will not open.", 11),
  s("tz-018", "TrackZen", "v2.5", 1, "2026-12-04", "alex_d", "Refund denied", "Support refused my refund request and never replied to my second email. Awful customer service.", 14),
  // MealPulse v2.3
  s("mp-019", "MealPulse", "v2.3", 3, "2026-08-18", "chefkara", "Calories way off", "The photo scan gets calories way off. It labeled my salad as pizza. The AI estimates are inaccurate."),
  s("mp-020", "MealPulse", "v2.3", 2, "2026-08-27", "norah_l", "Creepy permissions", "Why does a meal planner want access to my contacts and location? Creepy. The reminders never fire too."),
  s("mp-021", "MealPulse", "v2.3", 3, "2026-09-05", "ahmet_y", "Dollars only", "I live in Turkey and prices only show in dollars. Currency can't be changed and the language is half translated."),
  s("mp-022", "MealPulse", "v2.3", 2, "2026-09-14", "greta_h", "Slow and heavy", "The app is very slow to open and takes up too much storage space for a simple meal planner."),
  s("mp-023", "MealPulse", "v2.3", 3, "2026-09-20", "bakerben", "Can't export recipes", "I spent months building my recipe collection and there is no export option. Feels like I am locked in."),
  s("mp-024", "MealPulse", "v2.3", 2, "2026-09-27", "tina_cook", "Needs internet", "Does not work offline at all. I cannot open my meal plan at the grocery store without a connection."),
  // MealPulse v2.4
  s("mp-025", "MealPulse", "v2.4", 2, "2026-10-06", "pavel_n", "Ads between recipes", "An ad after every recipe now. So many ads, I counted five in one session.", 7),
  s("mp-026", "MealPulse", "v2.4", 3, "2026-10-13", "olga_v", "Update broke barcode", "After the last update the barcode scanner is broken and does not find anything."),
  s("mp-027", "MealPulse", "v2.4", 1, "2026-10-20", "samir_k", "Sync lost my plan", "Lost my entire meal plan after sync failed. Customer support is useless.", 8),
  s("mp-028", "MealPulse", "v2.4", 2, "2026-10-26", "diana_f", "Hidden fees", "My free trial turned into a charge. Billed me $59 without warning and auto renew was on by default.", 10),
  s("mp-029", "MealPulse", "v2.4", 2, "2026-10-31", "rosa_m", "Pricing", "Used to be free to plan a week of meals. Now it wants $12 a month. Removed free features and the price went up again.", 12),
  s("mp-030", "MealPulse", "v2.4", 3, "2026-11-05", "ian_c", "Notification spam", "Reminders keep popping up at random times and the timezone is wrong. The widget is blank too."),
  // MealPulse v2.5
  s("mp-031", "MealPulse", "v2.5", 1, "2026-11-10", "hanna_b", "Crashes constantly", "Crashes every time I scan a barcode. The app froze twice today and I had to force close it.", 19),
  s("mp-032", "MealPulse", "v2.5", 1, "2026-11-16", "leo_g", "Paywalled my own recipes", "They put my saved recipes behind a paywall. I paid for the old version and now everything wants a subscription. Bait and switch.", 29),
  s("mp-033", "MealPulse", "v2.5", 1, "2026-11-22", "mara_t", "Stuck on loading", "Stuck on the loading screen forever. It opens then closes. Completely unusable after the update.", 13),
  s("mp-034", "MealPulse", "v2.5", 2, "2026-11-27", "felix_o", "Charged twice", "Got charged twice for the annual plan and cancelling in settings does nothing. Billing is a mess.", 16),
  s("mp-035", "MealPulse", "v2.5", 1, "2026-12-02", "ines_p", "Premium for basics", "Barcode scanning now requires a premium subscription. The free plan is gutted. Greedy, and the support team ignores every email.", 24),
  s("mp-036", "MealPulse", "v2.5", 1, "2026-12-05", "zack_r", "Worst update", "Frozen on the splash screen after the update. Uninstalled, and the paywall popped up before I even saw the home screen.", 9)
];

export const SAMPLE_REVIEWS = Object.freeze(SAMPLE_RAW.map((r) => Object.freeze(normalizeReview(r))));

export const sampleReviews = SAMPLE_REVIEWS.map(({ rating, title, body, version, date }) =>
  ({ rating, title, body, version, date }));

export function run({ reviews = sampleReviews }) {
  for (let i = 0; i < reviews.length; i++) {
    const { date } = reviews[i];
    if (date && (!Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date)) {
      throw new RangeError("Invalid review date. Use YYYY-MM-DD.");
    }
  }
  const { total, focusCount, unmatched, wedges, avgRating, ratingDist } = analyzeReviews(reviews);
  const themes = [];
  for (let i = 0; i < wedges.length; i++) {
    const w = wedges[i];
    if (!w.count) continue;
    const quotes = w.quotes.map(({ text, rating, version, date }) => ({ text, rating, version, date }));
    const { task, fix, metric } = experimentFor(w.id, quotes[0].text);
    themes.push({ id: w.id, name: w.name, count: w.count, severityScore: w.score, severity: w.severity, quotes, fixBrief: { task, fix, metric }, spike: w.spike });
  }
  return { total, focusCount, unmatched, avgRating, ratingDist, themes };
}
