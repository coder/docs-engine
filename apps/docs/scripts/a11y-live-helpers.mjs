import { JSDOM } from "jsdom";
import { AAA_TAG, BEST_PRACTICE_TAGS, WCAG_TAGS, isWcagViolation } from "./a11y-axe-helpers.mjs";

/** The axe tags a run checks: the fixture pass's tags, plus AAA with `--aaa`. */
export const liveTags = ({ aaa }) => [
  ...WCAG_TAGS,
  ...(aaa ? [AAA_TAG] : []),
  ...BEST_PRACTICE_TAGS,
];
export const DEFAULT_LIVE_BASE = "https://coder.com/beta-docs";

export function parseLiveArgs(argv, env = {}) {
  const options = {
    base: env.A11Y_LIVE_BASE ?? DEFAULT_LIVE_BASE,
    sitemap: undefined,
    out: undefined,
    concurrency: 4,
    delay: 250,
    limit: undefined,
    modes: ["light"],
    contrasts: ["standard"],
    aaa: false,
    chromium: undefined,
    axe: undefined,
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const next = () => {
      const value = argv[++i];
      if (value === undefined) throw new Error(`${flag} needs a value`);
      return value;
    };
    const count = (value, min) => {
      const n = Number(value);
      if (!Number.isInteger(n) || n < min) throw new Error(`${flag} needs an integer >= ${min}`);
      return n;
    };
    if (flag === "--base") options.base = next();
    else if (flag === "--sitemap") options.sitemap = next();
    else if (flag === "--out") options.out = next();
    else if (flag === "--concurrency") options.concurrency = count(next(), 1);
    else if (flag === "--delay") options.delay = count(next(), 0);
    else if (flag === "--limit") options.limit = count(next(), 1);
    else if (flag === "--modes") {
      options.modes = next().split(",").filter(Boolean);
      for (const mode of options.modes)
        if (mode !== "light" && mode !== "dark") throw new Error(`Unknown mode ${mode}`);
    } else if (flag === "--contrast") {
      options.contrasts = next().split(",").filter(Boolean);
      for (const contrast of options.contrasts)
        if (contrast !== "standard" && contrast !== "more")
          throw new Error(`Unknown contrast ${contrast}`);
    } else if (flag === "--aaa") options.aaa = true;
    else if (flag === "--chromium") options.chromium = next();
    else if (flag === "--axe") options.axe = next();
    else throw new Error(`Unknown flag ${flag}`);
  }
  options.base = options.base.replace(/\/+$/, "");
  options.sitemap ??= `${options.base}/sitemap.xml`;
  return options;
}

/**
 * Every page in each theme and contrast. More contrast is the `prefers-contrast: more` media
 * query, which the site follows while the reader's Contrast setting is System.
 */
export function liveRuns(urls, { modes, contrasts }) {
  return modes.flatMap((mode) =>
    contrasts.flatMap((contrast) =>
      urls.map((url) => ({
        url,
        label: contrast === "more" ? `${mode}+more` : mode,
        colorScheme: mode,
        contrast: contrast === "more" ? "more" : "no-preference",
      })),
    ),
  );
}

/** The Vercel protection bypass headers, for requests to the scanned site's own origin only. */
export function bypassHeaders(requestUrl, base, secret) {
  if (!secret || new URL(requestUrl).origin !== new URL(base).origin) return undefined;
  return { "x-vercel-protection-bypass": secret, "x-vercel-set-bypass-cookie": "true" };
}

const MAX_REDIRECTS = 5;

/** Fetches `url`, following redirects by hand so the bypass header is decided for each hop. */
export async function fetchWithBypass(url, { base, secret, fetch = globalThis.fetch }) {
  let next = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const response = await fetch(next, {
      headers: bypassHeaders(next, base, secret),
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
    });
    const location = response.headers.get("location");
    if (response.status < 300 || response.status >= 400 || !location) return response;
    next = new URL(location, next).href;
  }
  throw new Error(`${url}: too many redirects`);
}

// Redirects go back to the browser unfollowed, so only the site's own bypass cookie crosses them.
export function bypassRoute(base, secret) {
  return async (route) => {
    const request = route.request();
    const extra = bypassHeaders(request.url(), base, secret);
    if (!extra) return route.continue();
    const response = await route.fetch({
      headers: { ...request.headers(), ...extra },
      maxRedirects: 0,
    });
    return route.fulfill({ response });
  };
}

/** Returns every `<loc>` in a sitemap urlset, in document order. */
export function parseSitemap(xml) {
  const doc = new JSDOM(xml, { contentType: "text/xml" }).window.document;
  if (doc.querySelector("parsererror")) throw new Error("sitemap is not well-formed XML");
  return [...doc.getElementsByTagName("loc")].map((loc) => loc.textContent.trim()).filter(Boolean);
}

/**
 * Maps a sitemap URL onto the base being scanned, so one version's sitemap can drive a scan of
 * another (the `@main` build publishes none). URLs outside the sitemap's own root are dropped.
 */
export function rebase(loc, sitemapUrl, base) {
  const root = new URL(".", sitemapUrl).href;
  if (!loc.startsWith(root)) return undefined;
  return `${base}/${loc.slice(root.length)}`;
}

/** Groups per-page violations by rule, ranked by the number of pages each rule affects. */
export function summarize(results, examplesPerRule = 5) {
  const rules = new Map();
  for (const result of results) {
    for (const v of result.violations ?? []) {
      let rule = rules.get(v.rule);
      if (!rule) {
        rule = {
          rule: v.rule,
          impact: v.impact,
          help: v.help,
          helpUrl: v.helpUrl,
          tags: v.tags,
          pages: [],
          nodes: 0,
          examples: [],
        };
        rules.set(v.rule, rule);
      }
      if (!rule.pages.includes(result.url)) rule.pages.push(result.url);
      rule.nodes += v.nodes.length;
      for (const node of v.nodes) {
        if (rule.examples.length >= examplesPerRule) break;
        if (rule.examples.some((e) => e.url === result.url)) break;
        rule.examples.push({
          url: result.url,
          mode: result.mode,
          target: node.target,
          html: node.html,
        });
      }
    }
  }
  return [...rules.values()].sort(
    (a, b) => b.pages.length - a.pages.length || b.nodes - a.nodes || a.rule.localeCompare(b.rule),
  );
}

const cell = (text) => String(text).replaceAll("|", "\\|").replaceAll("\n", " ");

function ruleTable(rules) {
  return [
    "| Rule | Impact | Pages | Nodes | Help |",
    "| ---- | ------ | ----- | ----- | ---- |",
    ...rules.map(
      (r) =>
        `| ${r.rule} | ${r.impact} | ${r.pages.length} | ${r.nodes} | [${cell(r.help)}](${r.helpUrl}) |`,
    ),
  ];
}

function ruleDetails(r) {
  const lines = [
    "",
    `### ${r.rule}`,
    "",
    `${r.help} (${r.impact}, ${r.pages.length} pages, ${r.nodes} nodes).`,
    "",
  ];
  for (const e of r.examples) {
    lines.push(`- ${e.url} (${e.mode}): \`${cell(e.target.join(" "))}\``);
    lines.push(`  \`${cell(e.html.slice(0, 200))}\``);
  }
  if (r.pages.length > r.examples.length) {
    lines.push("", "<details><summary>All pages</summary>", "");
    for (const url of r.pages) lines.push(`- ${url}`);
    lines.push("", "</details>");
  }
  return lines;
}

export function renderMarkdown({
  base,
  sitemap,
  pages,
  scanned,
  errors,
  rules,
  tags,
  modes,
  date,
}) {
  const wcag = rules.filter(isWcagViolation);
  const bestPractice = rules.filter((r) => !isWcagViolation(r));
  const lines = [
    `# Live axe sweep of ${base}`,
    "",
    `Scanned ${pages} pages in ${scanned} runs from ${sitemap} on ${date}, in ${modes.join(" and ")} mode, with the tags ${tags.join(", ")}.`,
    `${wcag.length} WCAG rules and ${bestPractice.length} best-practice rules failed; ${errors.length} runs could not be scanned.`,
  ];
  for (const [title, group] of [
    ["WCAG violations", wcag],
    ["Best-practice findings", bestPractice],
  ]) {
    lines.push("", `## ${title}`, "");
    if (group.length === 0) lines.push("None.");
    else lines.push(...ruleTable(group), ...group.flatMap(ruleDetails));
  }
  if (errors.length > 0) {
    lines.push("", "## Pages not scanned", "");
    for (const e of errors) lines.push(`- ${e.url} (${e.mode}): ${cell(e.error)}`);
  }
  return `${lines.join("\n")}\n`;
}

/** Runs `task` over `items` with at most `limit` in flight, pausing `delay` ms before each start. */
export async function pool(items, limit, delay, task) {
  const results = Array.from({ length: items.length });
  let index = 0;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function worker() {
    while (index < items.length) {
      const i = index++;
      if (delay > 0) await sleep(delay);
      results[i] = await task(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
