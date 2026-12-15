import { briefFor } from "./creative.mjs";
// Adapted from Beyibo Growth Studio / wedgescope.
export const SCORE_CAPS = Object.freeze({ base: 8, survival: 22, cloning: 28, depth: 28, breadth: 14 });
/* Wedge score (max 100). */
export const WEDGE_CAPS = Object.freeze({ strength: 40, survival: 12, cloning: 16, whitespace: 24, evidence: 8 });
export const VERDICTS = Object.freeze({ OPEN: "Open", CONTESTED: "Contested", CROWDED: "Crowded" });
/* Capture networks. "import" = CSV/JSON rows with no Meta or Google signal. */
export const NETWORKS = Object.freeze(["meta", "google", "import"]);

const CLONE_SIMILARITY = 0.5;
const MAX_PAIRWISE_PER_ADVERTISER = 600;
const MAX_TEXT = 5000;

const STOP_WORDS = new Set([
  "the", "and", "for", "you", "your", "with", "that", "this", "app", "free", "now", "are", "was", "but",
  "just", "can", "our", "not", "from", "have", "has", "into", "will", "what", "when", "all", "get", "its"
]);

/* ───────────────────────── Angle taxonomy (20) ─────────────────────────
   Term syntax:
     "plain words" → whole-word / whole-phrase match ("hard to" never matches "hardware")
     "stem*"       → word-start prefix match, only for safe stems ("frustrat*")
     "re:pattern"  → raw regex fragment, still wrapped in word boundaries            */
export const ANGLE_LIBRARY = Object.freeze([
  {
    id: "Pain Point", weight: 9,
    terms: ["tired of", "sick of", "fed up", "struggl*", "frustrat*", "overwhelm*", "annoying", "stuck", "hate",
      "hates", "exhausted", "can't stop", "nothing works", "no matter how", "dread", "hard to", "so hard",
      "stressed out", "stressing over", "stressful", "too much work", "always forgetting", "can't keep up",
      "keep forgetting", "wasting hours", "bıktın mı", "yoruldun mu", "sıkıldın mı", "zorlanıyor musun", "bıktım",
      "usandım"],
    play: "Name the exact frustration in the first 3 seconds, then show the product removing it. Quote the complaint real users write in reviews."
  },
  {
    id: "Outcome Promise", weight: 8,
    terms: ["finally", "re:in \\d+ (?:days?|weeks?|months?)", "fluent", "stay on track", "go from", "hit your",
      "reach your", "never again", "re:never (?:wonder|worry|guess|forget) [^.?!]{1,45} again", "lose weight", "gain muscle", "real results", "see results", "hit your goal",
      "achieve your", "get results", "improve your", "hedefine ulaş", "hedeflerine ulaş", "sonuç al", "re:\\d+ (?:days?|weeks?) to (?:better|build|reach|achieve|learn)"],
    play: "Lead with one measurable transformation and a believable time frame, then show the interaction that makes it plausible."
  },
  {
    id: "Social Proof", weight: 9,
    terms: ["5 star", "five star", "trusted by", "best selling", "top rated", "loved by", "re:\\d[\\d,.]*\\+? (?:\\w+ )?(?:users|people|members|athletes|customers|downloads|reviews)",
      "thousands of users", "millions of users", "millions of people", "rated by", "recommended by users",
      "re:#1 (?:app|choice|tracker|planner|brand|in|for)", "re:(?:rated |rating )?[1-5](?:[.,]\\d+)?\\s*(?:★|⭐|stars?|/\\s*5)(?! (?:hotels?|resorts?|accommodations?)\\b)",
      "re:rated [1-5](?:[.,]\\d+)?", "re:\\d[\\d,.]*(?:k|m| bin| milyon)?\\+? (?:ratings?|5 star ratings|users|reviews|downloads|members|people|runners|cooks|creators|families|customers|kullanıcı\\w*|indirme|yorum)",
      "en çok satan", "güveniyor"],
    play: "Borrow the proof structure, not the claims: real review text, rating, install counts or creator credibility on screen."
  },
  {
    id: "Expert Authority", weight: 8,
    terms: ["dermatolog*", "dietitian*", "nutritionist*", "therapist*", "psycholog*", "clinically", "scientist*",
      "certified", "approved by", "reviewed by", "phd", "doctor", "doctors", "dr.", "md explains", "a physician",
      "expert tips", "experts", "expert advice", "expert approved", "fitness coach", "health coach", "coach explains",
      "astrologer explains", "astrolog anlatıyor", "clinical trial", "clinical study", "science backed", "backed by science", "research shows", "studies show",
      "peer reviewed", "researchers", "diyetisyen*", "doktor*", "uzman onaylı", "psikolog*"],
    play: "Let a credible voice carry the claim, then hand off to the product demo."
  },
  {
    id: "Product Demo", weight: 9,
    terms: ["scan", "scans", "scanned", "scanning", "scanner", "take a photo", "snap", "see how", "step by step",
      "demo", "this is how", "screen recording", "walkthrough", "walk through", "show you", "in action", "watch how",
      "watch what", "watch this", "watch it", "watch me", "tap", "taps", "drag and drop", "upload a", "upload your",
      "upload the", "upload my", "try the demo", "here's how", "walks you through", "walk you through", "take a picture", "fotoğrafını çek", "kameranı aç",
      "tara", "nasıl çalışır", "ekrana dokun", "adım adım",
      "re:(?:one|a single) photo.{0,60} (?:appear|fills?|populates?|logged|calculates?)", "re:watch (?:the |your |our |one )?[\\p{L}]+ (?:move|change|fill|appear|update|turn|become|build|go|work|disappear|transform)"],
    play: "Let the product do the talking. A screen recording, camera scan or live interaction beats a description."
  },
  {
    id: "Switcher Comparison", weight: 8,
    terms: ["instead of", "better than", "not another", "versus", "unlike", "ditch*", "stop using", "cheaper than",
      "the old way", "other apps", "most apps", "vs", "switch to", "switch from", "switched to", "switched from",
      "switching to", "switching from", "switch apps", "replace", "replaced", "replacement for", "alternative to",
      "forget spreadsheets", "forget the old", "forget about", "stop doing", "time to switch", "re:stop (?!losing|missing|worrying|wasting)(?:[a-z]+ing)\\s+(?:[a-z0-9]+\\s+)?[a-z0-9]+",
      "yerine", "bırak", "vazgeç"],
    play: "Run a respectful switcher ad: what people do today, why it fails, what changes after your product."
  },
  {
    id: "Identity Callout", weight: 7,
    terms: ["for busy", "for women", "for men", "for moms", "for mums", "for dads", "for parents", "for students",
      "for beginners", "for founders", "for creators", "for nurses", "for teachers", "for introverts", "adhd",
      "if you're a", "if you are a", "people who", "anyone who", "over 40", "over 50", "gen z", "millennials",
      "new moms", "new dads", "for freelancers", "for runners", "for couples", "for families", "for athletes",
      "for small businesses", "busy moms", "busy dads", "yeni başlayanlar için", "öğrenciler için", "anneler için"],
    play: "Call out one audience in the first line so the right people stop scrolling. Match onboarding and price to that segment."
  },
  {
    id: "Curiosity Gap", weight: 6,
    terms: ["secret", "secrets", "mistake*", "why do", "why does", "why did", "why is", "why are", "why can",
      "why am", "what nobody", "nobody tells", "no one tells", "hidden", "surprising", "this changed", "truth about",
      "you didn't know", "weird", "the real reason", "here's why", "turns out", "nobody talks about", "no one talks about",
      "kimsenin anlatmadığı", "nobody mentions", "no one mentions", "nobody told me", "no one told me", "what if", "did you know",
      "you won't believe", "wish i knew", "kimse anlatmıyor", "kimse söylemiyor", "kimse bundan bahsetmiyor",
      "biliyor muydun", "işin sırrı"],
    play: "Open with the unexpected mechanism, then pay it off inside 10 seconds so it never feels like clickbait."
  },
  {
    id: "Free Trial Offer", weight: 6,
    terms: ["free", "discount*", "% off", "lifetime", "no credit card", "cancel anytime", "money back", "re:\\d+ days? free",
      "free trial", "start a trial", "day trial", "trial offer", "on sale", "flash sale", "launch sale", "sale ends",
      "try for free", "at no cost", "first month on us", "intro offer", "money back guarantee", "ücretsiz", "bedava", "indirim*",
      "ücretsiz dene", "re:\\d+\\s*% (?:off|discount)"],
    play: "Treat the offer as a conversion assist, not the concept. Test the same idea with and without trial framing."
  },
  {
    id: "Urgency Scarcity", weight: 5,
    terms: ["limited time", "last chance", "only today", "today only", "hurry", "expires", "before it's gone",
      "re:(?:orders?|preorders?|pre orders?|enrollment|registration|bookings?|applications?) close(?:s)? (?:today|tonight|tomorrow|soon|at midnight)",
      "re:final hours (?:to (?:order|join|shop|save|register)|of (?:the |our )?(?:sale|offer|deal))",
      "while it lasts", "now or never", "spots left", "this week only", "flash sale", "re:ends (?:today|tonight|soon|sunday|friday|monday)",
      "limited stock", "limited edition", "limited spots", "limited offer", "limited seats", "selling out",
      "offer expires", "only left", "today is the last", "while supplies last", "sadece bugün", "son şans",
      "bugüne özel", "stoklarla sınırlı", "kaçırma", "re:son \\d+ (?:gün|saat)", "re:(?:until|ends?|through|expires?|by) (?:this |next )?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|midnight|tonight|tomorrow)",
      "re:only \\d+ (?:left|seats|spots|days left|hours left)"],
    play: "Use real deadlines only (launch pricing, a seasonal event). Fake countdowns burn trust and can trigger policy flags."
  },
  {
    id: "Speed Effort", weight: 7,
    terms: ["in seconds", "re:in (?:under |less than |just |only |about )?(?:\\d+|a few|a couple of) (?:seconds?|minutes?|mins?)",
      "no typing", "one tap", "two taps", "one click", "instantly", "instant", "effortless*", "no manual",
      "fast", "no setup", "hands free", "without typing", "zero effort", "at a glance", "quickly", "quick setup",
      "re:(?:[1-9]|[12]\\d|30) (?:min|minute) (?:meals?|dinners?|recipes?|lunch(?:es)?|workouts?|routines?|lessons?|meditations?|setup|scans?|makeovers?)",
      "quick scan", "automatic", "automatically", "under a minute", "one swipe", "a single tap", "seconds flat",
      "re:(?:just |only |under |less than |takes? |done in )?\\d+\\s*(?:seconds?|secs?|saniye(?:de)?|dakika(?:da)?)",
      "tek dokunuşla", "bir dokunuşla", "saniyeler içinde", "anında", "tek tıkla", "zahmetsiz*"],
    play: "Sell the minutes saved. Show the old effort for one beat, then the new effort in real time."
  },
  {
    id: "Fear of Loss", weight: 7,
    terms: ["before it's too late", "too late", "warning", "scam*", "regret", "costing you", "cost you", "you're losing",
      "stop losing", "lose your", "killing", "ruin*", "miss out", "falling behind", "don't lose", "don't risk",
      "almost lost", "risk of", "at risk", "avoid losing", "danger of", "dangerous", "miss your", "kaybetme",
      "kaçırmadan", "riske atma"],
    play: "Frame the cost of inaction with a concrete, true consequence, then offer the fix immediately."
  },
  {
    id: "Community Belonging", weight: 6,
    terms: ["community", "together", "challenge*", "leaderboard*", "compete", "competition", "squad", "with others",
      "accountability", "buddy", "join our", "join the", "join a", "join us", "join millions", "join thousands",
      "with friends", "invite friends", "your friends", "train together", "with a friend", "accountability partner",
      "re:join \\d[\\d.,]*\\+? (?:people|members|others|users)", "arkadaşlarınla", "katıl", "birlikte", "topluluk*",
      "yarışmasına"],
    play: "Sell belonging and accountability: friends, challenges, shared progress."
  },
  {
    id: "AI Personalization", weight: 8,
    terms: ["ai", "personaliz*", "personalis*", "tailored", "custom plan", "built around", "plan around", "adapts",
      "adaptive", "just for you", "based on your", "made for you", "ai powered", "learns your", "learns from",
      "rebuilds your", "created for you", "by your preferences", "sana özel", "kişiselleştir*", "yapay zeka",
      "yapay zekâ", "sana göre", "built for you", "custom chart"],
    play: "Show that the plan is built around the user, not a template: input in, tailored output out."
  },
  {
    id: "Simplicity", weight: 6,
    terms: ["simple", "simply", "easy", "easier", "all in one", "one place", "no clutter", "no fuss", "no hassle",
      "one app", "declutter*", "re:no (?:\\w+ )?(?:gym|equipment|spreadsheets?|jargon|clutter|grammar|barcode|typing|setup|signup|sign up|account)",
      "clean interface", "clean design", "minimal design", "minimal interface", "without the hassle", "without the clutter",
      "no learning curve", "no complicated", "tek yerde", "hepsi bir arada", "kolayca", "basit", "karmaşa yok"],
    play: "Position against clutter and effort. Subtraction is the hook."
  },
  {
    id: "Daily Ritual", weight: 6,
    terms: ["every day", "everyday", "daily", "a day", "per day", "each morning", "every morning", "every night",
      "before bed", "bedtime", "routine*", "morning routine", "morning checklist", "evening routine", "habit",
      "habits", "build a streak", "daily streak", "keep your streak", "keep the streak", "on a streak", "her gün",
      "her sabah", "her akşam", "günlük", "alışkanlık*", "rutin*"],
    play: "Anchor the product to a moment in the day and a small time budget."
  },
  {
    id: "Money Saver", weight: 7,
    terms: ["savings", "save money", "cheaper", "cheap", "budget*", "payday", "paycheck", "refund*", "overpay*",
      "price of", "debt", "save on", "save big", "save more", "save cash", "save a fortune", "save hundreds",
      "saving money", "saves money", "cut costs", "cut your bills", "cut your costs", "cut your grocery costs", "no membership required", "no monthly fee", "re:save [$€£₺]\\d+(?:[.,]\\d+)?",
      "lower your bill", "no fees", "no monthly fees", "no hidden fees", "no recurring", "no subscription",
      "no subscriptions", "without a subscription", "subscription free", "cancel subscriptions", "cancel your subscriptions",
      "pay once", "one time purchase", "one time payment", "spend less", "track spending", "track your spending",
      "save up", "stop paying", "save per month", "grocery bill", "monthly bills", "abonelik yok", "abonelik gerektirmez",
      "tek ödeme", "bir kez öde", "tasarruf*", "re:(?:save|saves|saving) (?:up to |over |an average of )?[$€£₺]?\\d+(?:[.,]\\d+)?(?:%| dollars?| pounds?| bucks?| euros?)",
      "re:[$€£₺]\\d+(?:[.,]\\d+)?\\s*(?:/|per |a )(?:mo|month|year)"],
    play: "Make the savings concrete: amount, period, and a comparison to what users pay today."
  },
  {
    id: "Before After", weight: 8,
    terms: ["before and after", "before & after", "before/after", "transformation*", "transformed", "glow up",
      "re:day \\d+ vs", "then vs now", "progress photos", "before vs after", "before → after", "önce ve sonra",
      "öncesi sonrası", "re:before\\s*(?:[/:]|→|and|vs\\.?|&)\\s*.{0,95}?\\bafter", "re:(?:day|week|month) (?:one|\\d+)\\s*(?:vs\\.?|to|→|and) (?:day |week |month )?(?:[a-z]+|\\d+)",
      "re:(?:lost|lose|dropped|down|shed) \\d+(?:\\.\\d+)?\\s*(?:lbs?|pounds?|kg|inches)"],
    play: "Show the visible change over time with a real or clearly illustrative timeline."
  },
  {
    id: "First-Person Story", weight: 8,
    terms: ["i tried", "i used", "i ditched", "i replaced", "i scanned", "i stopped", "i just", "i finally", "i was", "i never", "i can't",
      "i didn't", "i tested", "i switched", "i quit", "i started", "i found", "i've", "i'm", "re:(?:(?<!watch )(?<!see )how|when|after) i \\w+",
      "re:my (?:\\w+ )?(?:first|doctor|friend|wife|husband|boyfriend|girlfriend|mom|mum|dad|boss|puppy|dog|cat|kid|kids|daughter|son|sister|brother|coach|therapist)(?!(?:'s)? (?:office|appointment|address|booking)\\b)",
      "story time", "storytime", "pov", "honest review", "day in my life", "real talk", "unpopular opinion",
      "i almost", "i spent", "i gave", "i went", "i thought", "i wish", "i downloaded", "i swapped", "i hated",
      "i couldn't", "i kept", "i challenged", "i paid", "i compared", "i asked", "i made", "denedim", "kullandım",
      "deniyorum", "benim hikayem", "ben de"],
    play: "Tell it as a short personal story in a real creator voice. The product appears as the turning point."
  },
  {
    id: "Seasonal Trend", weight: 5,
    terms: ["new year", "summer", "winter", "autumn", "valentine*", "back to school", "black friday", "cyber monday",
      "holiday*", "christmas", "ramadan", "eid", "halloween", "trending", "viral", "tax season", "new year's",
      "new year resolution", "new year's resolutions", "spring break", "festive season", "yılbaşı", "yeni yıl",
      "ramazan", "bayram", "okula dönüş"],
    play: "Piggyback a calendar moment or trend, but bind it to a real use for the product."
  }
].map((rule) => Object.freeze({ ...rule, terms: Object.freeze(rule.terms.slice()) })));

export const KNOWN_CTAS = Object.freeze([
  "Start Free Trial", "Install Now", "Download Now", "Learn More", "Download", "Shop Now", "Sign Up", "Try Now",
  "Try It Free", "Get Offer", "Get Started", "Book Now", "Watch More", "Use App", "Play Game", "Subscribe",
  "Apply Now", "Contact Us", "Order Now", "Buy Now", "Send Message", "Listen Now", "Get Quote", "See Menu",
  "Hemen İndir", "İndir", "Daha Fazla Bilgi Al", "Şimdi Dene", "Ücretsiz Dene", "Satın Al", "Katıl", "Kaydol", "Hemen Al", "Hemen Başla",
  "Get App", "Open Link", "Donate Now", "Get Directions", "Request Time", "See More"
]);

/* ───────────────────────── Text matching ───────────────────────── */

const EDGE_BEFORE = "(?:^|[^\\p{L}\\p{M}\\p{N}])";
const EDGE_AFTER = "(?=$|[^\\p{L}\\p{M}\\p{N}])";

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function normalizeText(text) {
  return String(text == null ? "" : text)
    .normalize("NFC")
    .toLowerCase()
    .replace(/\u0307/g, "")
    .replace(/[‘’‛`´]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[-‐‑–—]/g, " ")
    .replace(/[\s ​]+/g, " ")
    .trim();
}

export function compileTerm(term) {
  try {
    if (term.startsWith("re:")) {
      return new RegExp(EDGE_BEFORE + "(?:" + term.slice(3) + ")" + EDGE_AFTER, "iu");
    }
    const wildcard = term.endsWith("*");
    const core = normalizeText(wildcard ? term.slice(0, -1) : term);
    const body = core.split(" ").map(escapeRegExp).join("\\s+");
    const lead = /^[\p{L}\p{N}]/u.test(core) ? EDGE_BEFORE : "";
    const tail = !wildcard && /[\p{L}\p{N}]$/u.test(core) ? EDGE_AFTER : "";
    return new RegExp(lead + body + tail, "iu");
  } catch {
    return null;
  }
}

// Plain phrases are already normalized. Literal lookup avoids compiling
// hundreds of Unicode regexes on first open. Only structured patterns use them.
const WORD_CHAR = /[\p{L}\p{M}\p{N}]/u;
function prepareTerm(term) {
  if (term.startsWith("re:")) return { term, regex: compileTerm(term) };
  const wildcard = term.endsWith("*");
  const core = normalizeText(wildcard ? term.slice(0, -1) : term);
  return { term, core, lead: WORD_CHAR.test(core[0]), tail: !wildcard && WORD_CHAR.test(core.at(-1)) };
}

const COMPILED = new Map(ANGLE_LIBRARY.map((rule) => [rule.id, rule.terms.map(prepareTerm)]));
const CTA_PATTERNS = KNOWN_CTAS.slice().sort((a, b) => b.length - a.length).map(prepareTerm);

const RULE_BY_ID = new Map(ANGLE_LIBRARY.map((rule) => [rule.id, rule]));

export function getAngleRule(id) {
  return RULE_BY_ID.get(id) || null;
}

// Context matters more than an isolated keyword. Inspect the local occurrence,
// so "gluten-free bread. Get a free trial" still gets the offer tag.
function practitionerListing(before, after) {
  return /^(?:ist|ists|s)?(?:'s|')?\s+(?:appointments?|offices?|visits?|bookings?|near|directory|finder|addresses|address|locations?|hours)\b/u.test(after) ||
    /\b(?:book|schedule|find|make) (?:an? )?(?:appointment|visit) (?:with|to) (?:an? |the |my )?$/u.test(before);
}

function quantityNotAge(_, after) {
  return /^[,.]\d|^\s+(?:[a-z]+ )?(?:users|people|members|downloads|ratings|reviews|recipes|meals|dinners|cards|ideas|workouts|options|designs|items|countries|languages|lessons|plans|templates)\b/u.test(after);
}

function physicalPart(_, after) {
  return /^\s+(?:(?:the|your|a|an|my) )?(?:water |air |coffee |phone |spare )?(?:filter|lid|batter(?:y|ies)|cap|blade|cartridge|charger|cable|bulb|strap)s?\b/u.test(after);
}

const AMBIGUOUS = {
  free: (before, after) => /\b(?:sugar|dairy|gluten|nut|egg|lactose|caffeine|grain|fat|oil|alcohol|meat|guilt|worry|stress|hands|clutter|hassle|risk|ad|ads|subscription|distraction|fragrance|cruelty|bpa|allergen|toll)\s+$/u.test(before) ||
    /^\s+(?:range|time|space|your|up|from|of|radical|will)\b/u.test(after),
  vs: (before, after) => /\b(?:(?:day|week|month) (?:\d+|one)|then|before)\s+$/u.test(before) && /^\.?\s+(?:day|week|month|\d+|now|after)\b/u.test(after),
  "community": (_, after) => /^\s+(?:cent(?:er|re)|college|hall|garden|hospital|library|park)\b/u.test(after),
  instant: (_, after) => /^\s+(?:coffee|tea|noodles?|rice|pot|oats?|pudding|yeast|soup|ramen)\b/u.test(after),
  together: (before) => /\b(?:(?:mix|blend|stir|whisk|fold|combine|beat|toss)\b.{0,30}|fit[s]?|snap[s]?|stick[s]?|put|hold[s]?|fasten[s]?)\s+$/u.test(before),
  "switch to": (_, after) => /^\s+(?:(?:a|the) )?(?:light|dark|airplane|silent|night|portrait|landscape|reader|manual|offline) (?:mode|view|orientation|theme)\b/u.test(after),
  replace: physicalPart, replaced: physicalPart, "i replaced": physicalPart,
  "over 40": quantityNotAge, "over 50": quantityNotAge,
  "people who": (_, after) => /^\s+(?:save|print|tap|click|open|download|like|share|bookmark) (?:this|the|that)\b/u.test(after),
  "5 star": (_, after) => /^\s+(?:hotels?|resorts?|accommodations?)\b/u.test(after),
  "five star": (_, after) => /^\s+(?:hotels?|resorts?|accommodations?)\b/u.test(after),
  summer: (_, after) => /^\s+(?:and (?:a )?winter )?squash\b/u.test(after),
  winter: (_, after) => /^\s+squash\b/u.test(after),
  scan: (before, after) => /\b(?:high resolution|original|archived|document|mri|ct)\s+$/u.test(before) && /^\s+of\b/u.test(after),

  tap: (_, after) => /^\s+(?:water|beer|room|filter|handle)\b/u.test(after),
  doctor: practitionerListing, doctors: practitionerListing, "a physician": practitionerListing,
  nutritionist: practitionerListing, dietitian: practitionerListing, therapist: practitionerListing,
  scientist: practitionerListing, dermatolog: practitionerListing, psycholog: practitionerListing,
  fast: (_, after) => /^\s+(?:food|fashion|asleep|forward|for \d+ hours)\b/u.test(after)
};

function matchesTerm(item, haystack) {
  if (item.regex) return item.regex.test(haystack);
  if (!item.core) return false;
  const { core, lead, tail } = item;
  for (let i = haystack.indexOf(core); i >= 0; i = haystack.indexOf(core, i + 1)) {
    const end = i + core.length;
    if (lead && i && WORD_CHAR.test(haystack[i - 1])) continue;
    if (tail && end < haystack.length && WORD_CHAR.test(haystack[end])) continue;
    const ignore = AMBIGUOUS[core];
    if (!ignore || !ignore(haystack.slice(Math.max(0, i - 42), i), haystack.slice(end, end + 48))) return true;
  }
  return false;
}


/** Returns [{ id, terms: [matched terms] }] for every angle whose terms match on word boundaries. */
export function detectAngles(text) {
  const haystack = normalizeText(text);
  if (!haystack) return [];
  const hits = [];
  for (const rule of ANGLE_LIBRARY) {
    const matched = COMPILED.get(rule.id).filter((item) => matchesTerm(item, haystack)).map((item) => item.term);
    if (matched.length) hits.push({ id: rule.id, terms: matched });
  }
  return hits;
}

/** Whole-phrase CTA inference ("budget offer" never yields "Get Offer"). */
export function inferCta(text) {
  const haystack = normalizeText(text);
  if (!haystack) return "";
  const hit = CTA_PATTERNS.find((item) => matchesTerm(item, haystack));
  return hit ? hit.term : "";
}

export function canonicalCta(label) {
  const clean = cleanString(label, 60);
  if (!clean) return "";
  const lower = normalizeText(clean);
  const known = KNOWN_CTAS.find((cta) => normalizeText(cta) === lower);
  if (known) return known;
  if (/^[A-Z0-9_]+$/.test(clean)) {
    return clean.toLowerCase().split("_").filter(Boolean).map((word) => word[0].toUpperCase() + word.slice(1)).join(" ");
  }
  return clean;
}

function cleanString(value, max = MAX_TEXT) {
  return String(value == null ? "" : value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/ /g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*\n\s*(\n\s*)*/g, "\n\n")
    .trim()
    .slice(0, max);
}

function copyLines(value) {
  return String(value || "").split(/\n+|(?<=[.!?])(?<!\b(?:vs|e\.g|Dr|Mr|Ms)\.)\s+/i)
    .map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
}

export function extractHook(text) {
  const lines = copyLines(text);
  const first = lines.findIndex((s) => /[\p{L}\p{N}]/u.test(s));
  if (first < 0) return "";
  const opener = /^(?:pov|storytime|before|after)\s*:$/i.test(lines[first]) && lines[first + 1]
    ? lines.slice(first, first + 2).join(" ") : lines[first];
  return oneLine(opener, 180);
}

function tokenSet(text) {
  return new Set(
    normalizeText(text)
      .replace(/[^\p{L}\p{N}' ]/gu, " ")
      .split(/\s+/)
      .filter((word) => word.length > 2 && !STOP_WORDS.has(word))
  );
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const item of a) if (b.has(item)) shared += 1;
  return shared / (a.size + b.size - shared);
}

function clusterNearDuplicates(ads, tokens) {
  const parent = ads.map((_, index) => index);
  const find = (index) => {
    let i = index;
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const byPage = new Map();
  ads.forEach((ad, index) => {
    const key = ad.page_name.toLowerCase();
    if (!byPage.has(key)) byPage.set(key, []);
    byPage.get(key).push(index);
  });
  for (const indexes of byPage.values()) {
    if (indexes.length > MAX_PAIRWISE_PER_ADVERTISER) continue;
    for (let i = 0; i < indexes.length; i += 1) {
      for (let j = i + 1; j < indexes.length; j += 1) {
        if (jaccard(tokens[indexes[i]], tokens[indexes[j]]) >= CLONE_SIMILARITY) {
          parent[find(indexes[i])] = find(indexes[j]);
        }
      }
    }
  }
  const groups = new Map();
  ads.forEach((_, index) => {
    const root = find(index);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(index);
  });
  return [...groups.values()];
}

/** Survival component, capped at SCORE_CAPS.survival (22). */
export function survivalScore(activeDays, active) {
  let points = 0;
  if (activeDays >= 90) points = 20;
  else if (activeDays >= 45) points = 15;
  else if (activeDays >= 21) points = 10;
  else if (activeDays >= 14) points = 5;
  if (active) points += 2;
  return Math.min(SCORE_CAPS.survival, points);
}

/** Cloning / variants component, capped at SCORE_CAPS.cloning (28). */
export function cloningScore(copies) {
  if (copies >= 5) return 28;
  if (copies >= 3) return 22;
  if (copies === 2) return 14;
  return 0;
}

function scoreAd(ad) {
  const reasons = [];
  const parts = { base: SCORE_CAPS.base, survival: 0, cloning: 0, depth: 0, breadth: 0 };

  parts.survival = ad.active_days == null ? 0 : survivalScore(ad.active_days, ad.active);
  if (ad.active_days == null) reasons.push("duration unknown");
  if (ad.active_days >= 90) reasons.push("90+ day survival");
  else if (ad.active_days >= 45) reasons.push("45+ day survival");
  else if (ad.active_days >= 21) reasons.push("21+ day survival");
  else if (ad.active && ad.active_days != null && ad.active_days < 14) reasons.push("too new to judge");
  if (ad.active) reasons.push("still active");
  if (ad.truncated) reasons.push("partial copy");

  parts.cloning = cloningScore(ad.copies);
  if (ad.copies >= 3) reasons.push(`cloned ×${ad.copies}`);
  else if (ad.copies === 2) reasons.push("repeated concept");

  const weightSum = ad.angles.reduce((sum, angle) => sum + (RULE_BY_ID.get(angle)?.weight || 0), 0);
  parts.depth = Math.min(SCORE_CAPS.depth, weightSum);
  if (ad.angles.length >= 3) reasons.push("deep angle stack");

  if (ad.platforms.length >= 3) {
    parts.breadth += 6;
    reasons.push("multi-platform");
  } else if (ad.platforms.length === 2) {
    parts.breadth += 3;
  }
  if (ad.media_type === "video" || ad.platforms.some((item) => /reel|youtube/.test(item))) {
    parts.breadth += 5;
    reasons.push("video surface");
  } else if (ad.media_type === "carousel") {
    parts.breadth += 3;
  }
  if (ad.cta) parts.breadth += 3;
  parts.breadth = Math.min(SCORE_CAPS.breadth, parts.breadth);

  ad.parts = parts;
  ad.reasons = reasons;
  ad.score = Math.min(100, Object.values(parts).reduce((sum, value) => sum + value, 0));
}

function avg(values) {
  const nums = values.filter((value) => Number.isFinite(value));
  return nums.length ? nums.reduce((sum, value) => sum + value, 0) / nums.length : 0;
}

function median(values) {
  const nums = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (!nums.length) return 0;
  const mid = Math.floor(nums.length / 2);
  return nums.length % 2 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
}

function medianDuration(ads) {
  const observed = ads.map((ad) => ad.active_days).filter(Number.isFinite);
  return observed.length ? Math.round(median(observed)) : null;
}

function countValues(values, limit = 8) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).slice(0, limit);
}

function topPlatforms(ads, limit = 3) {
  return countValues(ads.flatMap((ad) => ad.platforms), limit).map(([name]) => name);
}

function buildWedges(ads, advertiserCount) {
  const total = advertiserCount || 1;
  const wedges = [];
  for (const rule of ANGLE_LIBRARY) {
    const matching = ads.filter((ad) => ad.angles.includes(rule.id));
    if (!matching.length) continue;
    const advertisers = [...new Set(matching.map((ad) => ad.page_name))];
    const saturation = advertisers.length / total;
    const whitespace = total >= 3 ? 1 - saturation : 0.5;
    const observed = matching.map((ad) => ad.active_days).filter(Number.isFinite);
    const survivalDays = avg(observed);
    const clonedShare = matching.filter((ad) => ad.copies >= 2).length / matching.length;
    const parts = {
      strength: Math.round(avg(matching.slice(0, 3).map((ad) => ad.score)) * (WEDGE_CAPS.strength / 100)),
      survival: Math.round(Math.min(survivalDays / 120, 1) * WEDGE_CAPS.survival),
      cloning: Math.round(clonedShare * WEDGE_CAPS.cloning),
      whitespace: Math.round(whitespace * WEDGE_CAPS.whitespace),
      evidence: Math.round((Math.min(matching.length, 5) / 5) * WEDGE_CAPS.evidence)
    };
    const score = Math.max(0, Math.min(100, Object.values(parts).reduce((sum, value) => sum + value, 0)));
    const confidence = matching.length >= 4 && advertisers.length >= 2 ? "High" : matching.length >= 2 ? "Medium" : "Low";
    /* Open = proven (score + 2+ ads) AND few rivals; Crowded = most rivals already run it. */
    let verdict = VERDICTS.CONTESTED;
    if (total >= 3 && saturation >= 0.6) verdict = VERDICTS.CROWDED;
    else if (total >= 3 && saturation <= 0.3 && score >= 55 && matching.length >= 2) verdict = VERDICTS.OPEN;
    const placements = topPlatforms(matching);
    const networks = NETWORKS.filter((network) => matching.some((ad) => ad.network === network));
    wedges.push({
      angle: rule.id,
      score,
      parts,
      verdict,
      confidence,
      adCount: matching.length,
      competitorCount: advertisers.length,
      advertiserNames: advertisers,
      survival: observed.length ? Math.round(survivalDays) : null,
      datedCount: observed.length,
      longest: observed.length ? Math.max(...observed) : null,
      saturation: Number(saturation.toFixed(3)),
      clonedShare: Number(clonedShare.toFixed(3)),
      topHooks: matching.slice(0, 3).map((ad) => ad.hook).filter(Boolean),
      placements,
      networks,
      recommendation: `${rule.play}${placements.length ? ` Observed platforms: ${placements.join(", ")}.` : ""}`,
      rule: { play: rule.play, weight: rule.weight },
      adIds: matching.map((ad) => ad.ad_id),
      ads: matching
    });
  }
  return wedges.sort((a, b) => b.score - a.score || b.adCount - a.adCount || a.angle.localeCompare(b.angle));
}

function oneLine(text, max = 220) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space >= max * 0.6 ? cut.slice(0, space) : cut).replace(/[\ud800-\udbff]$/, "")}…`;
}

/* ───────────────────────── Sample dataset (fictional) ─────────────────────────
   10 invented brands, 20 invented ads. No real advertisers, IDs or URLs. */
const sample = (id, page, start, stop, body, title, cta, platforms, media, variants) => ({
  ad_id: `sample-${id}`,
  page_name: page,
  ad_delivery_start_time: start,
  ad_delivery_stop_time: stop,
  body,
  title,
  cta,
  platforms,
  media_type: media,
  variants
});

export const SAMPLE_ADS = Object.freeze([
  sample("mv-001", "Mealvane", "2026-07-14", "", "I scanned my lunch and Mealvane found the calories in 3 seconds. No typing. No barcode hunt. Just take a photo and stay in your deficit.", "Track meals with one photo", "Install Now", ["facebook", "instagram", "messenger"], "video", 6),
  sample("mv-002", "Mealvane", "2026-08-02", "", "Tired of logging every gram? Watch Mealvane scan dinner from a photo and build your meal plan automatically.", "Stop manual calorie logging", "Start Free Trial", ["instagram", "facebook"], "video", 4),
  sample("mv-003", "Mealvane", "2026-10-19", "", "I scanned my breakfast and Mealvane found the calories in 3 seconds. No typing, no barcode hunt. Take a photo and stay on track.", "Track meals with one photo", "Install Now", ["instagram", "facebook", "threads"], "video", 1),
  sample("sl-001", "Slumbrix", "2026-05-20", "", "If you wake up at 3am, try this 4 minute wind-down. Slumbrix builds a sleep plan around what keeps you awake.", "Sleep better tonight", "Start Free Trial", ["facebook", "instagram", "messenger"], "video", 3),
  sample("sl-002", "Slumbrix", "2026-09-10", "2026-11-02", "Not another generic meditation app. Tell Slumbrix what happened today and get a sleep routine that adapts with you.", "A sleep app that adapts", "Learn More", ["facebook"], "image", 1),
  sample("lg-001", "Lingolark", "2026-06-03", "", "Why can you understand Spanish but freeze when speaking? Practice real voice chats with AI until the words come out naturally.", "Speak Spanish out loud", "Try Now", ["instagram", "facebook", "audience network"], "video", 3),
  sample("lg-002", "Lingolark", "2026-10-05", "", "For busy beginners: one 7 minute conversation a day. No grammar tables, no streak guilt, just speak and get corrected.", "Daily speaking practice", "Download", ["instagram", "facebook"], "video", 1),
  sample("pw-001", "Pennywren", "2026-04-11", "", "This changed how I budget: Pennywren finds the subscriptions you forgot and shows what to cancel before payday.", "Find money leaks", "Install Now", ["facebook", "instagram", "messenger"], "image", 5),
  sample("pw-002", "Pennywren", "2026-09-25", "", "Stop guessing where your salary went. See every bill, subscription, and impulse purchase in one calm weekly plan.", "A calmer budget app", "Sign Up", ["facebook", "instagram"], "carousel", 1),
  sample("pw-003", "Pennywren", "2026-11-10", "", "You are paying for apps you forgot about. Pennywren finds hidden subscription fees and helps you cancel in two taps.", "Cancel what you forgot", "Try Now", ["instagram", "facebook", "threads"], "video", 1),
  sample("tw-001", "Thoughtwick", "2026-08-28", "", "People who journal for 5 minutes a day report feeling clearer. Thoughtwick turns messy thoughts into patterns you can act on.", "See your thought patterns", "Start Free Trial", ["facebook", "instagram", "messenger"], "video", 1),
  sample("tw-002", "Thoughtwick", "2026-03-04", "2026-07-15", "What nobody tells you about mood tracking: the note you write today becomes the signal your future self needed.", "Mood tracking with memory", "Learn More", ["instagram"], "video", 1),
  sample("nb-001", "Nudgeberry", "2026-07-22", "", "Instead of another streak counter, Nudgeberry asks why you missed the habit and rebuilds tomorrow around the real blocker.", "Habits without streak guilt", "Try Now", ["facebook", "instagram", "audience network"], "image", 2),
  sample("kb-001", "Kettlebeam", "2026-01-12", "", "Day 1 vs day 60. No gym, no equipment, 20 minutes in my living room. Kettlebeam builds the plan, you press play.", "Home workouts that fit your day", "Start Free Trial", ["instagram", "facebook", "messenger", "audience network"], "video", 8),
  sample("kb-002", "Kettlebeam", "2026-11-03", "", "Rated 4.8 by 120,000 home athletes. Join the 30 day challenge and see your first week of progress on Friday.", "Join the 30 day challenge", "Download", ["facebook", "instagram"], "image", 1),
  sample("gm-001", "Glowmint", "2026-09-02", "", "Dermatologist-reviewed routines. Scan your face, get a 3 step skin plan, and see what to stop using today.", "Scan your skin", "Try Now", ["instagram", "facebook", "threads"], "video", 1),
  sample("gm-002", "Glowmint", "2026-10-28", "", "Sick of ten-step skincare that does nothing? Glowmint trims your shelf down to what your skin really needs.", "Skincare without the clutter", "Install Now", ["facebook", "instagram"], "image", 1),
  sample("pa-001", "Pawsley", "2026-02-18", "2026-06-30", "My puppy stopped chewing the couch in 9 days. Pawsley's daily 5 minute lessons fit between meetings.", "Train your dog in minutes", "Download", ["instagram"], "video", 2),
  sample("pa-002", "Pawsley", "2026-09-30", "", "Dog trainers charge $80 an hour. Pawsley gives you the same step by step lessons for the price of a coffee a month.", "Train your dog for less", "Try Now", ["facebook", "instagram"], "image", 1),
  sample("fw-001", "Fernwick", "2026-10-14", "", "Your fern is dying because of one mistake. Fernwick tells you when to water by scanning the leaves.", "Stop killing your plants", "Try Now", ["instagram", "facebook", "threads"], "video", 1)
].map((ad) => Object.freeze({ ...ad, platforms: Object.freeze(ad.platforms.slice()) })));


export const sampleAds = SAMPLE_ADS.map(ad => ({
  advertiser: ad.page_name, copy: ad.body, hook: ad.title, format: ad.media_type, cta: ad.cta,
  daysActive: (Date.parse(ad.ad_delivery_stop_time || "2026-12-01") - Date.parse(ad.ad_delivery_start_time)) / 86400000
}));

export function run({ ads = sampleAds }) {
  const records = ads.map(({ advertiser, copy, hook, cta, format, daysActive }, i) => {
    const text = [hook, copy].filter(Boolean).join(". ");
    const button = canonicalCta(cta) || inferCta(text);
    return { ad_id: i + 1, page_name: advertiser.trim(), title: hook || "", body: copy,
      hook: hook || extractHook(copy), cta: button, media_type: format?.trim().toLowerCase() || "unknown",
      active_days: daysActive ?? null, active: null, platforms: [], network: "import",
      angles: detectAngles(text + ". " + button).map(hit => hit.id) };
  });
  const groups = clusterNearDuplicates(records, records.map(ad => tokenSet(ad.body)));
  for (const group of groups) for (const i of group) {
    records[i].copies = group.length;
    scoreAd(records[i]);
  }
  const nearDuplicates = groups.filter(group => group.length > 1).map(group => group.map(i => i + 1));
  const advertisers = new Set(records.map(ad => ad.page_name)).size;
  records.sort((a, b) => b.score - a.score || a.ad_id - b.ad_id);
  const ranked = buildWedges(records, advertisers);
  const wedges = ranked.map(({ ads, rule, placements, networks, ...detail }) => detail);
  const mix = key => Object.fromEntries(countValues(records.map(ad => ad[key] || "unknown"), records.length));
  const lead = ranked[0];
  const creativeBrief = lead ? briefFor(lead.angle, lead.ads[0]) : {
    angle: null, hypothesis: "No recognized angle. Test a concrete product demonstration against the current opener.",
    shots: ["Show the initial task", "Perform one action", "Show the saved result"], metric: "Cost per activation"
  };
  return { adCount: records.length, advertisers, wedges, hookMix: mix("hook"), ctaMix: mix("cta"),
    formatMix: mix("media_type"), nearDuplicates, creativeBrief,
    caveat: "Scores measure observed patterns. Spend and conversion performance are unknown." };
}
