const limits = {
  ios: { title: 30, subtitle: 30, keywords: 100 },
  android: { title: 30, shortDescription: 80, fullDescription: 4000 }
};
const tokens = value => value.normalize("NFC").toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu) ?? [];
const risks = [
  ["ranking or unverifiable claim", /#\s*1\b|\b(?:no\.?\s*1|best|top rated|number one|guaranteed|award[- ]winning)\b/giu],
  ["pricing or promotion", /\b(?:free|discount|sale|limited time|cheap|no ads)\b|[$€£]\s*\d+/giu],
  ["store reference", /\b(?:google play|app store|play store)\b/giu]
];

export function run(input) {
  const report = {};
  for (const [platform, spec] of Object.entries(limits)) {
    if (!input[platform]) continue;
    const fields = {}, restrictedTerms = [], words = new Map();
    let totalWords = 0;
    for (const [key, limit] of Object.entries(spec)) {
      const value = input[platform][key];
      if (value === undefined) continue;
      const length = [...value].length;
      fields[key] = { length, limit, remaining: limit - length, withinLimit: length <= limit };
      if (key === "keywords") fields[key].utf8Bytes = new TextEncoder().encode(value).length;
      for (const [reason, pattern] of risks) {
        for (const term of new Set(value.match(pattern) ?? [])) restrictedTerms.push({ field: key, term, reason });
      }
      for (const word of tokens(value)) {
        if (!words.has(word)) words.set(word, { word, count: 0, fields: new Set() });
        const item = words.get(word);
        item.count++;
        item.fields.add(key);
        totalWords++;
      }
    }
    const ranked = [...words.values()].sort((a, b) => b.count - a.count || a.word.localeCompare(b.word, "en"));
    const topKeywordDensity = ranked.slice(0, 20).map(({ word, count }) =>
      ({ word, count, percent: Number((100 * count / totalWords).toFixed(2)) }));
    report[platform] = { fields, restrictedTerms, totalWords, topKeywordDensity };
    if (platform === "ios") report.ios.duplicateWords = ranked.filter(item => item.fields.size > 1)
      .map(({ word, fields }) => ({ word, fields: [...fields] }));
  }
  return report;
}
