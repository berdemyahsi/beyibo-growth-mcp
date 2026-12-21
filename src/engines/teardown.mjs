import { run as cluster } from "./reviews.mjs";

const inline = text => text.replace(/\s+/g, " ").replace(/[\\*_`<>[\]#|]/g, "\\$&");

export function run({ reviews, appName = "App", platform }) {
  const { total, focusCount, avgRating, unmatched, themes } = cluster({ reviews });
  const top = themes[0];
  const qualified = focusCount >= 3 && top?.count >= 2;
  const summary = { sampleSize: total, lowStarCount: focusCount, avgRating, unmatched,
    topThemeName: top?.name ?? null, topThemeCount: top?.count ?? 0 };
  const ranked = themes.slice(0, 5);
  const topIssues = ranked.map(({ fixBrief, ...issue }, i) => ({
    rank: i + 1, ...issue, share: issue.count / focusCount
  }));
  const fixExperiments = ranked.map(t => ({ issueId: t.id, ...t.fixBrief }));
  const lines = [`# ${inline(appName)} review teardown${platform ? " · " + inline(platform) : ""}`,
    "", `${focusCount} of ${total} reviews rated 1–2 stars. Themes can overlap.`];
  if (!qualified) lines.push("", "Limited evidence. Look for at least three low ratings and two reports of the leading issue.");
  for (const issue of topIssues) {
    const { task, fix, metric } = fixExperiments[issue.rank - 1];
    lines.push("", `## ${issue.rank}. ${issue.name}`, "",
      `${issue.severity} · ${issue.count} complaints (${Math.round(issue.share * 100)}% of low ratings)`);
    if (issue.spike) lines.push("", `Spike in ${inline(issue.spike.version)} (${issue.spike.count} reports)`);
    for (const q of issue.quotes.slice(0, 2)) lines.push("", "> " + inline(q.text));
    lines.push("", `**Experiment** — ${task}`, "", fix, "", `**Measure** — ${metric}`);
  }
  return { qualified, summary, topIssues, fixExperiments, markdownReport: lines.join("\n") };
}
