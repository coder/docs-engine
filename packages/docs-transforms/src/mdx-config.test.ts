import assert from "node:assert/strict";
import test from "node:test";
import { remarkSteps } from "fumadocs-core/mdx-plugins";
import rehypeRaw from "rehype-raw";
import { coderMdxOptions } from "./mdx-config.js";
import {
  rehypeProtectTrustedIds,
  rehypeRestoreTrustedIds,
  rehypeSanitizeCoderDocs,
} from "./mdx-plugins/rehype-sanitize-coder-docs.js";
import { rehypeStepTocNumbers } from "./mdx-plugins/rehype-step-toc-numbers.js";
import { remarkCoderTabs } from "./mdx-plugins/remark-coder-tabs.js";
import { remarkConditionalContent } from "./mdx-plugins/remark-conditional-content.js";
import { remarkDetailsAccordion } from "./mdx-plugins/remark-details-accordion.js";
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

test("rehypePlugins protects trusted ids, then runs rehype-raw (with passthrough), then sanitize, then restores trusted ids, then the step-toc fix, then the caller's", () => {
  const out = (coderMdxOptions.rehypePlugins as Resolve)([callerPlugin]);
  assert.equal(out[0], rehypeProtectTrustedIds, "trusted ids are stashed before rehype-raw reparses the tree");
  const second = out[1] as [unknown, { passThrough: string[] }];
  assert.ok(Array.isArray(second) && second[0] === rehypeRaw, "rehype-raw runs right after");
  assert.ok(second[1].passThrough.includes("mdxJsxFlowElement"));
  assert.equal(out[2], rehypeSanitizeCoderDocs, "sanitize runs right after rehype-raw");
  assert.equal(out[3], rehypeRestoreTrustedIds, "trusted ids are restored (and links fixed up) right after sanitize");
  assert.equal(out[4], rehypeStepTocNumbers, "the step-toc fix runs after that");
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
