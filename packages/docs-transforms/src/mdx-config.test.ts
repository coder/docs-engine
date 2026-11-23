import assert from "node:assert/strict";
import test from "node:test";
import { STATIC_DOCS_RENDER_CONTEXT } from "@coder/docs-config";
import { remarkHeading, remarkSteps } from "fumadocs-core/mdx-plugins";
import rehypeRaw from "rehype-raw";
import { coderMdxOptions, coderPageSchema, createCoderMdxOptions } from "./mdx-config.js";
import { rehypeImageSize } from "./mdx-plugins/rehype-image-size.js";
import {
  rehypeProtectTrustedIds,
  rehypeRestoreTrustedIds,
  rehypeSanitizeCoderDocs,
} from "./mdx-plugins/rehype-sanitize-coder-docs.js";
import { remarkClassicHeadingIds } from "./mdx-plugins/remark-classic-heading-ids.js";
import { remarkCoderCards } from "./mdx-plugins/remark-coder-cards.js";
import { remarkCoderTabs } from "./mdx-plugins/remark-coder-tabs.js";
import { remarkConditionalContent } from "./mdx-plugins/remark-conditional-content.js";
import { remarkDetailsAccordion } from "./mdx-plugins/remark-details-accordion.js";
import { remarkExcludeExperimentalFromSearch } from "./mdx-plugins/remark-exclude-experimental-from-search.js";
import { remarkGithubCallouts } from "./mdx-plugins/remark-github-callouts.js";
import { remarkReleasesTable } from "./mdx-plugins/remark-releases-table.js";
import { remarkSafeHeadingIds } from "./mdx-plugins/remark-safe-heading-ids.js";

// A stand-in for a caller-supplied plugin, matched by identity to assert the
// pipeline appends the caller's plugins after the Coder stack.
const callerPlugin = () => undefined;

type Resolve = (v: unknown[]) => unknown[];

test("remarkPlugins prepends the Coder remark stack, then the caller's plugins", () => {
  assert.equal(typeof coderMdxOptions.remarkPlugins, "function");
  const out = (coderMdxOptions.remarkPlugins as Resolve)([
    [remarkHeading, { customId: false }],
    callerPlugin,
  ]);
  const [conditionalContent, releasesTable, classicIds, githubCallouts, ...rest] = out.slice(
    0,
    9,
  ) as [[unknown, unknown], [unknown, unknown], unknown, [unknown, unknown], ...unknown[]];
  assert.equal(conditionalContent[0], remarkConditionalContent);
  assert.equal(releasesTable[0], remarkReleasesTable);
  assert.equal(classicIds, remarkClassicHeadingIds);
  assert.equal(githubCallouts[0], remarkGithubCallouts);
  assert.deepEqual(rest, [
    remarkCoderCards,
    remarkCoderTabs,
    remarkDetailsAccordion,
    remarkSteps,
    remarkExcludeExperimentalFromSearch,
  ]);
  assert.deepEqual(out.slice(9), [
    [remarkHeading, { customId: false }],
    remarkSafeHeadingIds,
    callerPlugin,
  ]);
});

test("remarkPlugins refuses a default list that has no remarkHeading", () => {
  assert.throws(() => (coderMdxOptions.remarkPlugins as Resolve)([callerPlugin]), /remarkHeading/);
});

test("remarkPlugins refuses another fumadocs-core copy's defaults unless replaceSource is passed", () => {
  // Same name, another identity: what a second fumadocs-core install hands fumadocs-mdx.
  const foreignHeading = { remarkHeading() {} }.remarkHeading;
  const resolve = (options: Parameters<typeof createCoderMdxOptions>[0]) =>
    (createCoderMdxOptions(options).remarkPlugins as Resolve)([foreignHeading]);
  assert.throws(() => resolve({}), /replaceSource/);
  assert.throws(() => resolve({ renderContext: STATIC_DOCS_RENDER_CONTEXT }), /replaceSource/);
  assert.doesNotThrow(() => resolve({ replaceSource: () => undefined }));
  assert.doesNotThrow(() => (coderMdxOptions.remarkPlugins as Resolve)([remarkHeading]));
});

test("remarkPlugins refuses defaults without this package's own remarkHeading unless replaceSource is passed", () => {
  // A renamed or minified copy: neither the name check nor identity matches.
  const renamedHeading = { a() {} }.a;
  const resolve = (defaults: unknown[]) => (coderMdxOptions.remarkPlugins as Resolve)(defaults);
  assert.throws(() => resolve([renamedHeading]), /replaceSource/);
  assert.throws(
    () => resolve([[renamedHeading, { customId: false }], callerPlugin]),
    /replaceSource/,
  );
  assert.doesNotThrow(() => resolve([[remarkHeading, { customId: false }], callerPlugin]));
});

test("headings take no author-chosen id", () => {
  assert.deepEqual(coderMdxOptions.remarkHeadingOptions, { customId: false });
});

test("createCoderMdxOptions threads the static context into the conditional-content plugin", () => {
  const options = createCoderMdxOptions({ renderContext: STATIC_DOCS_RENDER_CONTEXT });
  const plugins = (options.remarkPlugins as (v: unknown[]) => unknown[])([remarkHeading]);
  const first = plugins[0] as [unknown, { context?: unknown }];
  assert.equal(first[1]?.context, STATIC_DOCS_RENDER_CONTEXT);
  const runtime = (coderMdxOptions.remarkPlugins as (v: unknown[]) => unknown[])([
    remarkHeading,
  ])[0] as [unknown, { context?: unknown }];
  assert.equal(runtime[1]?.context, undefined);
});

test("rehypePlugins protects trusted ids, then runs rehype-raw (with passthrough), then sanitize, then restores trusted ids, then sizes images, then the caller's", () => {
  const out = (coderMdxOptions.rehypePlugins as Resolve)([callerPlugin]);
  assert.equal(
    out[0],
    rehypeProtectTrustedIds,
    "trusted ids are stashed before rehype-raw reparses the tree",
  );
  const second = out[1] as [unknown, { passThrough: string[] }];
  assert.ok(Array.isArray(second) && second[0] === rehypeRaw, "rehype-raw runs right after");
  assert.ok(second[1].passThrough.includes("mdxJsxFlowElement"));
  assert.equal(out[2], rehypeSanitizeCoderDocs, "sanitize runs right after rehype-raw");
  assert.equal(
    out[3],
    rehypeRestoreTrustedIds,
    "trusted ids are restored (and links fixed up) right after sanitize",
  );
  const fifth = out[4] as [unknown, unknown];
  assert.ok(
    Array.isArray(fifth) && fifth[0] === rehypeImageSize,
    "images are sized after the sanitizer, so their width/height survive",
  );
  assert.equal(out[out.length - 1], callerPlugin);
});

test("coderPageSchema keeps the sync's frontmatter keys that pageSchema would drop", () => {
  const parsed = coderPageSchema.parse({
    title: "T",
    premium_callout: "Needs **Premium**.",
    experiments: { alpha: "Alpha Flag" },
    source_url: "https://github.com/coder/coder/blob/main/docs/index.md",
    source_path: "docs/index.md",
    toc_depth: 4,
  });
  assert.equal(parsed.premium_callout, "Needs **Premium**.");
  assert.deepEqual(parsed.experiments, { alpha: "Alpha Flag" });
  assert.equal(parsed.source_url, "https://github.com/coder/coder/blob/main/docs/index.md");
  assert.equal(parsed.source_path, "docs/index.md");
  assert.equal(parsed.toc_depth, 4);
  assert.equal(coderPageSchema.parse({ title: "T" }).toc_depth, undefined, "toc_depth is optional");
});

test("coderPageSchema accepts toc_depth only as an integer from 2 to 6", () => {
  for (const depth of [2, 3, 4, 5, 6]) {
    assert.equal(coderPageSchema.parse({ title: "T", toc_depth: depth }).toc_depth, depth);
  }
  // Out of range, a fraction, a numeric string, and null: each fails the
  // page's frontmatter validation rather than reaching the page factory,
  // which would otherwise compare heading depths against it.
  for (const bad of [1, 7, 0, -3, 3.5, "4", null, true]) {
    assert.equal(
      coderPageSchema.safeParse({ title: "T", toc_depth: bad }).success,
      false,
      `toc_depth: ${JSON.stringify(bad)} is rejected`,
    );
  }
});

test("image optimization is disabled and raw HTML is preserved", () => {
  assert.equal(coderMdxOptions.remarkImageOptions, false);
  assert.deepEqual(coderMdxOptions.remarkRehypeOptions, { allowDangerousHtml: true });
});

test("fumadocs' fence tab syntax is disabled", () => {
  assert.equal(coderMdxOptions.remarkCodeTabOptions, false);
  assert.equal(createCoderMdxOptions({ linkPrefix: "/docs" }).remarkCodeTabOptions, false);
});

test("shiki falls back to plain text for unknown fences", () => {
  const code = coderMdxOptions.rehypeCodeOptions;
  assert.ok(code);
  assert.equal((code as { fallbackLanguage?: string }).fallbackLanguage, "text");
  assert.equal((code as { lazy?: boolean }).lazy, true);
});

test("inline code highlights only when it ends in a {:lang} marker", () => {
  const code = coderMdxOptions.rehypeCodeOptions as { inline?: string | false };
  assert.equal(code.inline, "tailing-curly-colon");
});

test("shiki themes keep every token at 4.5:1 on the code-block surface", () => {
  const code = coderMdxOptions.rehypeCodeOptions as { themes?: Record<string, string> };
  assert.deepEqual(code.themes, {
    light: "github-light-high-contrast",
    dark: "github-dark-default",
  });
});

test("coderPageSchema keeps state as an array of known manifest values and rejects the rest", () => {
  assert.deepEqual(coderPageSchema.parse({ title: "T", state: ["premium"] }).state, ["premium"]);
  assert.deepEqual(coderPageSchema.parse({ title: "T", state: ["early access", "beta"] }).state, [
    "early access",
    "beta",
  ]);
  assert.deepEqual(coderPageSchema.parse({ title: "T", state: [] }).state, []);
  assert.equal(coderPageSchema.parse({ title: "T" }).state, undefined, "state is optional");
  for (const bad of [["Premium"], ["gold"], "premium", ["premium", 3], null, true]) {
    assert.equal(
      coderPageSchema.safeParse({ title: "T", state: bad }).success,
      false,
      `state: ${JSON.stringify(bad)} is rejected`,
    );
  }
});

test("coderPageSchema keeps seo_title and accepts it only as one non-blank line of at most 120 characters", () => {
  const title = "Install code-server: OS Instructions for VS Code | code-server Docs";
  assert.equal(coderPageSchema.parse({ title: "T", seo_title: title }).seo_title, title);
  assert.equal(coderPageSchema.parse({ title: "T" }).seo_title, undefined, "seo_title is optional");
  assert.equal(
    coderPageSchema.parse({ title: "T", seo_title: "x".repeat(120) }).seo_title?.length,
    120,
  );
  for (const bad of [
    "",
    "   ",
    "x".repeat(121),
    "Two\nlines",
    "Tab\there",
    "Line separator",
    "Paragraph separator",
    42,
    null,
  ]) {
    assert.equal(
      coderPageSchema.safeParse({ title: "T", seo_title: bad }).success,
      false,
      `seo_title: ${JSON.stringify(bad)} is rejected`,
    );
  }
});
