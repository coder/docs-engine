import assert from "node:assert/strict";
import { test } from "node:test";
import { isWcagViolation } from "./a11y-axe-helpers.mjs";
import {
  DEFAULT_LIVE_BASE,
  bypassHeaders,
  bypassRoute,
  fetchWithBypass,
  liveRuns,
  liveTags,
  parseLiveArgs,
  parseSitemap,
  pool,
  rebase,
  renderMarkdown,
  summarize,
} from "./a11y-live-helpers.mjs";

const SITEMAP = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://coder.com/beta-docs/</loc></url>
  <url><loc>https://coder.com/beta-docs/admin/external-auth/</loc></url>
  <url><loc> https://coder.com/beta-docs/user-guides/shared-workspaces/ </loc></url>
</urlset>`;

test("parseSitemap returns every loc in order, trimmed", () => {
  assert.deepEqual(parseSitemap(SITEMAP), [
    "https://coder.com/beta-docs/",
    "https://coder.com/beta-docs/admin/external-auth/",
    "https://coder.com/beta-docs/user-guides/shared-workspaces/",
  ]);
});

test("parseSitemap rejects an HTML 404 page served in place of the sitemap", () => {
  assert.throws(() =>
    parseSitemap("<!DOCTYPE html><html><head><meta charSet='utf-8'></head></html>"),
  );
});

test("rebase maps one version's sitemap onto another base and drops foreign URLs", () => {
  const sitemap = "https://coder.com/beta-docs/sitemap.xml";
  assert.equal(
    rebase("https://coder.com/beta-docs/admin/", sitemap, "https://coder.com/beta-docs/@main"),
    "https://coder.com/beta-docs/@main/admin/",
  );
  assert.equal(
    rebase("https://coder.com/beta-docs/", sitemap, "https://coder.com/beta-docs"),
    "https://coder.com/beta-docs/",
  );
  assert.equal(
    rebase("https://example.com/admin/", sitemap, "https://coder.com/beta-docs"),
    undefined,
  );
});

test("parseLiveArgs defaults to production, reads the env, and derives the sitemap", () => {
  assert.equal(parseLiveArgs([]).base, DEFAULT_LIVE_BASE);
  assert.equal(parseLiveArgs([]).sitemap, `${DEFAULT_LIVE_BASE}/sitemap.xml`);
  const fromEnv = parseLiveArgs([], { A11Y_LIVE_BASE: "https://preview.example/" });
  assert.equal(fromEnv.base, "https://preview.example");
  assert.equal(fromEnv.sitemap, "https://preview.example/sitemap.xml");
  const main = parseLiveArgs([
    "--base",
    "https://coder.com/beta-docs/@main",
    "--sitemap",
    "https://coder.com/beta-docs/sitemap.xml",
    "--concurrency",
    "2",
    "--modes",
    "light,dark",
  ]);
  assert.equal(main.sitemap, "https://coder.com/beta-docs/sitemap.xml");
  assert.equal(main.concurrency, 2);
  assert.deepEqual(main.modes, ["light", "dark"]);
  assert.throws(() => parseLiveArgs(["--concurrency", "0"]));
  assert.throws(() => parseLiveArgs(["--modes", "sepia"]));
  assert.throws(() => parseLiveArgs(["--bogus"]));
});

const violation = (rule, targets, tags = ["wcag2a"]) => ({
  rule,
  tags,
  impact: "serious",
  help: `${rule} help`,
  helpUrl: `https://dequeuniversity.com/rules/axe/${rule}`,
  nodes: targets.map((t) => ({ target: [t], html: `<a class="${t}">` })),
});

test("summarize ranks rules by pages affected and keeps one example per page", () => {
  const rules = summarize([
    {
      url: "a",
      mode: "light",
      violations: [violation("link-name", ["x", "y"]), violation("image-alt", ["i"])],
    },
    { url: "b", mode: "light", violations: [violation("link-name", ["z"])] },
    { url: "c", mode: "light", error: "HTTP 500" },
  ]);
  assert.deepEqual(
    rules.map((r) => [r.rule, r.pages, r.nodes]),
    [
      ["link-name", ["a", "b"], 3],
      ["image-alt", ["a"], 1],
    ],
  );
  assert.deepEqual(
    rules[0].examples.map((e) => [e.url, e.target]),
    [
      ["a", ["x"]],
      ["b", ["z"]],
    ],
  );
});

test("renderMarkdown reports WCAG rules apart from best-practice ones", () => {
  const rules = summarize([
    {
      url: "https://x/a/",
      mode: "light",
      violations: [
        violation("link-name", ["a|b"]),
        violation("heading-order", ["h4"], ["best-practice"]),
      ],
    },
  ]);
  const md = renderMarkdown({
    base: "https://x",
    sitemap: "https://x/sitemap.xml",
    pages: 1,
    scanned: 1,
    errors: [{ url: "https://x/b/", mode: "light", error: "HTTP 404" }],
    rules,
    tags: ["wcag2a"],
    modes: ["light"],
    date: "2026-10-15",
  });
  const wcag = md.indexOf("## WCAG violations");
  const bestPractice = md.indexOf("## Best-practice findings");
  assert.ok(wcag > 0 && bestPractice > wcag);
  assert.ok(md.indexOf("| link-name | serious | 1 | 1 |") > wcag);
  assert.ok(md.indexOf("| link-name |") < bestPractice);
  assert.ok(md.indexOf("| heading-order | serious | 1 | 1 |") > bestPractice);
  assert.ok(md.includes("`a\\|b`"));
  assert.ok(md.includes("- https://x/b/ (light): HTTP 404"));
});

test("pool caps concurrency and keeps result order", async () => {
  let active = 0;
  let peak = 0;
  const results = await pool([5, 1, 3, 2], 2, 0, async (ms, i) => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, ms));
    active--;
    return i;
  });
  assert.deepEqual(results, [0, 1, 2, 3]);
  assert.equal(peak, 2);
});

test("parseLiveArgs reads --contrast and --aaa, defaulting to standard contrast at AA", () => {
  const plain = parseLiveArgs([]);
  assert.deepEqual(plain.contrasts, ["standard"]);
  assert.equal(plain.aaa, false);
  const more = parseLiveArgs(["--contrast", "standard,more", "--aaa"]);
  assert.deepEqual(more.contrasts, ["standard", "more"]);
  assert.equal(more.aaa, true);
  assert.throws(() => parseLiveArgs(["--contrast", "high"]), /Unknown contrast high/);
});

test("liveTags adds wcag2aaa only when asked", () => {
  assert.equal(liveTags({ aaa: false }).includes("wcag2aaa"), false);
  assert.deepEqual(liveTags({ aaa: true }).slice(-2), ["wcag2aaa", "best-practice"]);
});

test("isWcagViolation counts an AAA-only rule as WCAG, not best practice", () => {
  assert.equal(
    isWcagViolation({
      rule: "color-contrast-enhanced",
      tags: ["cat.color", "wcag2aaa", "wcag146"],
    }),
    true,
  );
  assert.equal(
    isWcagViolation({ rule: "region", tags: ["cat.semantics", "best-practice"] }),
    false,
  );
});

test("liveTags checks the same WCAG and best-practice tags as the fixture pass", () => {
  assert.deepEqual(liveTags({ aaa: false }), [
    "wcag2a",
    "wcag2aa",
    "wcag21a",
    "wcag21aa",
    "wcag22a",
    "wcag22aa",
    "best-practice",
  ]);
});

test("the live report files landmark-unique under WCAG, as the fixture pass fails on it", () => {
  const rules = summarize([
    {
      url: "https://x/a/",
      mode: "light",
      violations: [violation("landmark-unique", ["div"], ["cat.semantics", "best-practice"])],
    },
  ]);
  const md = renderMarkdown({
    base: "https://x",
    sitemap: "https://x/sitemap.xml",
    pages: 1,
    scanned: 1,
    errors: [],
    rules,
    tags: ["wcag2a"],
    modes: ["light"],
    date: "2026-10-15",
  });
  const landmark = md.indexOf("| landmark-unique |");
  assert.ok(landmark > md.indexOf("## WCAG violations"));
  assert.ok(landmark < md.indexOf("## Best-practice findings"));
});

test("liveRuns crosses every page with each theme and contrast, labelling More runs", () => {
  const runs = liveRuns(["https://x.test/a/"], {
    modes: ["light", "dark"],
    contrasts: ["standard", "more"],
  });
  assert.deepEqual(
    runs.map((r) => [r.label, r.colorScheme, r.contrast]),
    [
      ["light", "light", "no-preference"],
      ["light+more", "light", "more"],
      ["dark", "dark", "no-preference"],
      ["dark+more", "dark", "more"],
    ],
  );
});

test("bypassHeaders sends the Vercel bypass only to the scanned site's own origin", () => {
  const base = "https://preview.example.app";
  const secret = "s3cret";
  assert.deepEqual(bypassHeaders("https://preview.example.app/get-started/", base, secret), {
    "x-vercel-protection-bypass": "s3cret",
  });
  assert.equal(bypassHeaders("https://www.googletagmanager.com/gtag.js", base, secret), undefined);
  assert.equal(bypassHeaders("https://preview.example.app.evil.test/", base, secret), undefined);
  assert.equal(bypassHeaders("https://preview.example.app/x", base, undefined), undefined);
});

test("renderMarkdown counts pages apart from the theme and contrast runs over them", () => {
  const md = renderMarkdown({
    base: "https://x",
    sitemap: "https://x/sitemap.xml",
    pages: 3,
    scanned: 12,
    errors: [],
    rules: [],
    tags: ["wcag2a"],
    modes: ["light", "light+more", "dark", "dark+more"],
    date: "2026-10-15",
  });
  assert.ok(md.includes("Scanned 3 pages in 12 runs"), md);
});

const SECRET = "s3cret";
const BASE = "https://preview.example.app";

// Records each request's URL and whether it carried the secret, answering from `answers`.
function fakeFetch(answers) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({
      url,
      secret: init?.headers?.["x-vercel-protection-bypass"],
      cookie: init?.headers?.["x-vercel-set-bypass-cookie"],
      redirect: init?.redirect,
    });
    const location = answers[url];
    return location
      ? new Response(null, { status: 302, headers: { location } })
      : new Response("<urlset/>", { status: 200 });
  };
  return { fetch, calls };
}

// Node's fetch keeps no cookies, so asking Vercel to set one would only add a redirect.
test("the sitemap fetch never forwards the secret across a redirect to another origin", async () => {
  const { fetch, calls } = fakeFetch({
    [`${BASE}/sitemap.xml`]: "/beta-docs/sitemap.xml",
    [`${BASE}/beta-docs/sitemap.xml`]: "https://evil.test/sitemap.xml",
  });
  const response = await fetchWithBypass(`${BASE}/sitemap.xml`, {
    base: BASE,
    secret: SECRET,
    fetch,
  });
  assert.equal(response.status, 200);
  assert.deepEqual(calls, [
    { url: `${BASE}/sitemap.xml`, secret: SECRET, cookie: undefined, redirect: "manual" },
    { url: `${BASE}/beta-docs/sitemap.xml`, secret: SECRET, cookie: undefined, redirect: "manual" },
    {
      url: "https://evil.test/sitemap.xml",
      secret: undefined,
      cookie: undefined,
      redirect: "manual",
    },
  ]);
});

test("the sitemap fetch gives up on a redirect loop", async () => {
  const { fetch } = fakeFetch({ [`${BASE}/a`]: `${BASE}/b`, [`${BASE}/b`]: `${BASE}/a` });
  await assert.rejects(
    fetchWithBypass(`${BASE}/a`, { base: BASE, secret: SECRET, fetch }),
    /too many redirects/,
  );
});

// A stand-in for Playwright's Route that records what the handler asked of it.
function fakeRoute(url) {
  const calls = [];
  const response = { status: () => 302 };
  return {
    calls,
    route: {
      request: () => ({ url: () => url, headers: () => ({ accept: "text/html" }) }),
      fetch: async (options) => {
        calls.push(["fetch", options]);
        return response;
      },
      fulfill: async (options) => calls.push(["fulfill", options.response === response]),
      continue: async (options) => calls.push(["continue", options]),
    },
  };
}

test("the browser route adds the secret per request and lets the browser follow redirects", async () => {
  const handler = bypassRoute(BASE, SECRET);
  const own = fakeRoute(`${BASE}/get-started/`);
  await handler(own.route);
  assert.deepEqual(own.calls, [
    [
      "fetch",
      {
        headers: {
          accept: "text/html",
          "x-vercel-protection-bypass": SECRET,
          "x-vercel-set-bypass-cookie": "true",
        },
        maxRedirects: 0,
      },
    ],
    ["fulfill", true],
  ]);
  const foreign = fakeRoute("https://evil.test/redirected/");
  await handler(foreign.route);
  assert.deepEqual(foreign.calls, [["continue", undefined]]);
});
