import assert from "node:assert/strict";
import test from "node:test";
import type { StaticDocsRenderContext } from "@coder/docs-config";
import { createProcessor } from "@mdx-js/mdx";
import { remarkLLMs } from "fumadocs-core/mdx-plugins/remark-llms";
import { applyMdxPreset } from "fumadocs-mdx/config";
import { createCoderMdxOptions } from "./mdx-config.js";
import { processedMarkdownOptions, twinHref } from "./processed-markdown.js";
import { normalizeStepHeadings } from "./transform.js";

test("twinHref puts a page link under the base path with the slash the export serves", () => {
  assert.equal(twinHref("/beta-docs", "/admin"), "/beta-docs/admin/");
  assert.equal(twinHref("/beta-docs", "/admin/users"), "/beta-docs/admin/users/");
  assert.equal(twinHref("/beta-docs", "/"), "/beta-docs/");
  // Already in the served form: the slash is not doubled.
  assert.equal(twinHref("/beta-docs", "/admin/"), "/beta-docs/admin/");
  // A version prefix is just another segment.
  assert.equal(twinHref("/beta-docs", "/@2.36/admin"), "/beta-docs/@2.36/admin/");
});

test("twinHref drops a page link's trailing slash for a host built with trailingSlash: false", () => {
  assert.equal(twinHref("/docs", "/admin", false), "/docs/admin");
  assert.equal(twinHref("/docs", "/admin/", false), "/docs/admin");
  assert.equal(twinHref("/docs", "/", false), "/docs");
  assert.equal(twinHref("", "/", false), "/");
  assert.equal(twinHref("", "/admin/users/", false), "/admin/users");
  assert.equal(twinHref("/docs", "/admin/#usage", false), "/docs/admin#usage");
  assert.equal(twinHref("/docs", "/images/logo.svg", false), "/docs/images/logo.svg");
  assert.equal(twinHref("/docs", "/admin/users.md", false), "/docs/admin/users.md");
});

test("twinHref leaves a file path alone but still moves it under the base path", () => {
  // Images and the markdown twins themselves are files: a trailing slash
  // would make each one a directory that does not exist.
  assert.equal(twinHref("/beta-docs", "/images/logo.svg"), "/beta-docs/images/logo.svg");
  assert.equal(twinHref("/beta-docs", "/admin/users.md"), "/beta-docs/admin/users.md");
});

test("twinHref carries a query and a fragment through, after the slash", () => {
  assert.equal(twinHref("/beta-docs", "/admin#usage"), "/beta-docs/admin/#usage");
  assert.equal(twinHref("/beta-docs", "/admin?tab=cli"), "/beta-docs/admin/?tab=cli");
  assert.equal(twinHref("/beta-docs", "/images/a.svg#frag"), "/beta-docs/images/a.svg#frag");
});

test("twinHref never touches a URL that does not name this site", () => {
  for (const url of [
    "https://coder.com/pricing",
    "http://example.test/x",
    "mailto:support@coder.com",
    "javascript:alert(1)",
    "//evil.example/docs",
    "#usage",
    "",
    "relative/path",
    "../sibling",
  ]) {
    assert.equal(twinHref("/beta-docs", url), url, url);
  }
});

// The snapshot as fumadocs-mdx takes it: the real pipeline's remark plugins,
// then `remarkLLMs` with the options a collection would pass, exactly as
// `remarkPostprocess` calls it. Nothing here fakes a stringifier state.
async function snapshot(
  md: string,
  basePath?: string,
  renderContext?: StaticDocsRenderContext,
  trailingSlash?: boolean,
): Promise<string> {
  const resolved = await applyMdxPreset(
    createCoderMdxOptions({ basePath, renderContext, trailingSlash }),
  )("bundler");
  const options = processedMarkdownOptions();
  const processor = createProcessor({
    ...resolved,
    remarkPlugins: [...(resolved.remarkPlugins ?? []), [remarkLLMs, { ...options, _data: true }]],
    format: "md",
  });
  const file = await processor.process({ value: md, path: "twin.md", data: { frontmatter: {} } });
  return String(file.data.markdown ?? "");
}

test("e2e: every kind of corpus link in a twin carries the base path", async () => {
  const out = await snapshot(
    [
      "[page](/admin)",
      "",
      "[deep](/admin/users)",
      "",
      "![logo](/images/logo.svg)",
      "",
      "[anchor](/admin#usage)",
      "",
      "[ref][r]",
      "",
      "[r]: /admin/licensing",
      "",
      "[out](https://coder.com/pricing)",
      "",
    ].join("\n"),
    "/beta-docs",
  );
  assert.match(out, /\(\/beta-docs\/admin\/\)/);
  assert.match(out, /\(\/beta-docs\/admin\/users\/\)/);
  assert.match(out, /\(\/beta-docs\/images\/logo\.svg\)/);
  assert.match(out, /\(\/beta-docs\/admin\/#usage\)/);
  assert.match(out, /^\[r]: \/beta-docs\/admin\/licensing\/$/m);
  assert.match(out, /\(https:\/\/coder\.com\/pricing\)/);
  // The bug this closes: not one root-relative link survives without the
  // base path, so nothing in a twin points outside the deployment.
  assert.doesNotMatch(out, /\(\/(?!beta-docs\/)/);
});

test("e2e: with trailingSlash false a twin's page links carry the base path and no slash", async () => {
  const md = "[page](/admin)\n\n[slashed](/admin/users/#roles)\n\n![logo](/images/logo.svg)\n";
  const out = await snapshot(md, "/docs", undefined, false);
  assert.match(out, /\(\/docs\/admin\)/);
  assert.match(out, /\(\/docs\/admin\/users#roles\)/);
  assert.match(out, /\(\/docs\/images\/logo\.svg\)/);
  assert.match(await snapshot("[home](/)\n", "", undefined, false), /\(\/\)/);
});

test("e2e: a cards block's links in a twin carry the base path", async () => {
  const out = await snapshot(
    ['<div class="cards">', "", "- [Tabs](/authoring/tabs): Switch.", "", "</div>"].join("\n"),
    "/beta-docs",
  );
  assert.ok(out.includes("](/beta-docs/authoring/tabs/"), out);
});

test("e2e: with no base path the snapshot is byte-identical to fumadocs' own", async () => {
  const md = "[page](/admin)\n\n![logo](/images/logo.svg)\n";
  assert.equal(await snapshot(md, ""), await snapshot(md, undefined));
  assert.match(await snapshot(md, ""), /\(\/admin\)/);
});

test("e2e: a link with a title and formatted text keeps both under the base path", async () => {
  const out = await snapshot(
    'See [the **admin** guide](/admin "Admin guide") now.\n',
    "/beta-docs",
  );
  assert.equal(out.trim(), 'See [the **admin** guide](/beta-docs/admin/ "Admin guide") now.');
});

test("e2e: the snapshot carries the corpus's raw HTML exactly as authored", async () => {
  // NOT a wish, a boundary. `remarkLLMs` runs in the remark phase, before
  // `rehype-raw` reparses raw HTML and before `rehypeSanitizeCoderDocs` sees
  // any of it, so a twin and llms-full.txt carry whatever markup a page
  // contains. That is safe for a browser — both are served as plain text with
  // `nosniff`, and the threat model's rule is "sanitized HTML or plain text" —
  // but it is NOT safe to hand to a renderer that enables raw HTML, which is
  // exactly what Copy Markdown makes easy. This test exists so the exposure
  // is visible and cannot change silently; the README section it points at
  // states the limit for readers.
  //
  // Dropping the html nodes instead is not an option: CommonMark ends an HTML
  // block at a blank line, so the corpus's reference tables arrive as
  // thousands of separate `<tr>`/`<td>` nodes, and neither dropping them nor
  // parsing each one out of its table context preserves the content.
  const out = await snapshot(
    ["<script>alert(1)</script>", "", '<img src=x onerror="alert(1)">', ""].join("\n"),
  );
  assert.match(out, /<script>alert\(1\)<\/script>/);
  assert.match(out, /onerror="alert\(1\)"/);
});

test("e2e: a raw HTML table survives the snapshot whole", async () => {
  // The other half of the same boundary: the corpus's reference tables are
  // real content, and 94% of its raw-HTML nodes are table fragments.
  const out = await snapshot("<table>\n\n<tr><td>a</td></tr>\n\n</table>\n");
  assert.match(out, /<table>/);
  assert.match(out, /<tr><td>a<\/td><\/tr>/);
});

test("e2e: a heading reads in the twin as the page shows it, without Fumadocs' id syntax", async () => {
  // coder/coder docs/get-started/index.md and docs/install/server/docker.md
  const md = normalizeStepHeadings(
    "## Step 2: Install and start Coder\n\nInstall the `coder` CLI.\n\n## Install Coder via `docker run`\n",
  );
  const lines = (await snapshot(md, "")).split("\n").map((line) => line.trim());
  const headings = lines.filter((line) => line.startsWith("#"));
  assert.deepEqual(headings, ["## Install and start Coder", "## Install Coder via `docker run`"]);
});

test("e2e: links in a CRLF page carry the base path", async () => {
  const out = await snapshot(
    "[page](/admin)\r\n\r\n![logo](/images/logo.svg)\r\n\r\n[r]: /admin/users\r\n",
    "/beta-docs",
  );
  assert.match(out, /\[page\]\(\/beta-docs\/admin\/\)/);
  assert.match(out, /\(\/beta-docs\/images\/logo\.svg\)/);
  assert.match(out, /^\[r\]: \/beta-docs\/admin\/users\/\r?$/m);
});

test("e2e: a gate's marker becomes its tags in the twin, with the gated text kept", async () => {
  const out = await snapshot(
    [
      '<div data-cond="premium">',
      "",
      "Premium body.",
      "",
      "</div>",
      "",
      "Public text.",
      "",
      '<div data-feature="mcp-server-http">',
      "",
      "Flag body.",
      "",
      "</div>",
      "",
      "After.",
      "",
    ].join("\n"),
  );
  assert.doesNotMatch(out, /data-cond|data-feature/);
  assert.match(out, /<Premium>[\s\S]*Premium body\.[\s\S]*<\/Premium>/);
  assert.match(
    out,
    /<Experimental flag="mcp-server-http"[\s\S]*Flag body\.[\s\S]*<\/Experimental>/,
  );
  assert.match(out, /Public text\./);
  assert.match(out, /After\./);
});

test("e2e: a static render context's gates are tags in the twin too", async () => {
  const context: StaticDocsRenderContext = { license: "oss", features: "all", vars: {} };
  const out = await snapshot(
    '<div data-cond="premium">\n\nPremium body.\n\n</div>\n\n<div data-feature="x">\n\nFlag body.\n\n</div>\n',
    undefined,
    context,
  );
  assert.doesNotMatch(out, /data-cond|data-feature/);
  assert.match(out, /<PremiumNote>[\s\S]*Premium body\.[\s\S]*<\/PremiumNote>/);
  assert.match(out, /<ExperimentalNote flag="x"[\s\S]*Flag body\.[\s\S]*<\/ExperimentalNote>/);
});

test("e2e: the links a gate's tags carry in the twin are under the base path", async () => {
  const out = await snapshot(
    '<div data-cond="premium">\n\nBody.\n\n</div>\n\n<div data-feature="x">\n\nFlag.\n\n</div>\n',
    "/beta-docs",
  );
  assert.match(out, /\[Learn about licensing\]\(\/beta-docs\/admin\/licensing\/\)/);
  assert.match(out, /href="\/beta-docs\/install\/releases\/feature-stages\/"/);
  assert.doesNotMatch(out, /\]\(\/(?!beta-docs\/)/);
});
