import assert from "node:assert/strict";
import test from "node:test";
import { remarkSteps } from "fumadocs-core/mdx-plugins";
import rehypeRaw from "rehype-raw";
import { coderMdxOptions } from "./mdx-config.js";
import { rehypeSanitizeCoderDocs } from "./mdx-plugins/rehype-sanitize-coder-docs.js";
import { rehypeStepTocNumbers } from "./mdx-plugins/rehype-step-toc-numbers.js";
import { remarkCoderTabs } from "./mdx-plugins/remark-coder-tabs.js";
import { remarkDetailsAccordion } from "./mdx-plugins/remark-details-accordion.js";
import { remarkConditionalContent } from "./mdx-plugins/remark-conditional-content.js";
import { remarkGithubCallouts } from "./mdx-plugins/remark-github-callouts.js";

// A stand-in for a caller-supplied plugin, matched by identity to assert the
// pipeline appends the caller's plugins after the Coder stack.
const callerPlugin = () => undefined;

type Resolve = (v: unknown[]) => unknown[];

test("remarkPlugins prepends the Coder remark stack, then the caller's plugins", () => {
  assert.equal(typeof coderMdxOptions.remarkPlugins, "function");
  const out = (coderMdxOptions.remarkPlugins as Resolve)([callerPlugin]);
  assert.deepEqual(out.slice(0, 5), [
    remarkConditionalContent,
    remarkGithubCallouts,
    remarkCoderTabs,
    remarkDetailsAccordion,
    remarkSteps,
  ]);
  assert.equal(out[out.length - 1], callerPlugin);
});

test("rehypePlugins runs rehype-raw (with passthrough), then sanitize, then the step-toc fix, then the caller's", () => {
  const out = (coderMdxOptions.rehypePlugins as Resolve)([callerPlugin]);
  const first = out[0] as [unknown, { passThrough: string[] }];
  assert.ok(Array.isArray(first) && first[0] === rehypeRaw, "rehype-raw runs first");
  assert.ok(first[1].passThrough.includes("mdxJsxFlowElement"));
  assert.equal(out[1], rehypeSanitizeCoderDocs, "sanitize runs right after rehype-raw");
  assert.equal(out[2], rehypeStepTocNumbers, "the step-toc fix runs after sanitize");
  assert.equal(out[out.length - 1], callerPlugin);
});

test("image optimization is disabled and raw HTML is preserved", () => {
  assert.equal(coderMdxOptions.remarkImageOptions, false);
  assert.deepEqual(coderMdxOptions.remarkRehypeOptions, { allowDangerousHtml: true });
});

test("shiki falls back to plain text for unknown fences", () => {
  const code = coderMdxOptions.rehypeCodeOptions;
  assert.ok(code);
  assert.equal((code as { fallbackLanguage?: string }).fallbackLanguage, "text");
  assert.equal((code as { lazy?: boolean }).lazy, true);
});
