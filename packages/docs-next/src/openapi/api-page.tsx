"use client";

import { createShikiFactory } from "fumadocs-core/highlight/shiki";
import type { CodeBlockProps } from "fumadocs-openapi";
import { createCodeUsageGeneratorRegistry } from "fumadocs-openapi/requests/generators";
import { createOpenAPIPageBase } from "fumadocs-openapi/ui/base";
import { DynamicCodeBlock } from "fumadocs-ui/components/dynamic-codeblock.core";

// Only the grammars and themes an API page uses (JSON, the code samples, TypeScript definitions), on the JavaScript regex engine (no WASM, no eval).
const shiki = createShikiFactory({
  async init() {
    const [{ createHighlighterCore }, { createJavaScriptRegexEngine }] = await Promise.all([
      import("shiki/core"),
      import("shiki/engine/javascript"),
    ]);
    return createHighlighterCore({
      engine: createJavaScriptRegexEngine(),
      langs: [
        import("shiki/langs/json.mjs"),
        import("shiki/langs/shellscript.mjs"),
        import("shiki/langs/typescript.mjs"),
        import("shiki/langs/javascript.mjs"),
        import("shiki/langs/python.mjs"),
        import("shiki/langs/go.mjs"),
      ],
      themes: [
        import("shiki/themes/github-light-high-contrast.mjs"),
        import("shiki/themes/github-dark-default.mjs"),
      ],
    });
  },
});

const shikiOptions = {
  themes: { light: "github-light-high-contrast", dark: "github-dark-default" },
} as const;

// fumadocs-openapi's default code block leaves its scroll region unnamed, so every block on a page is the same landmark.
function CodeBlock(props: CodeBlockProps) {
  return (
    <DynamicCodeBlock
      highlighter={() => shiki.getOrInit()}
      options={shikiOptions}
      {...props}
      codeblock={{
        ...props.codeblock,
        viewportProps: { ...props.codeblock?.viewportProps, "aria-label": `${props.lang} code` },
      }}
    />
  );
}

/** One REST API operation, rendered by fumadocs-openapi from the document its page was given, with the server-built code samples and the playground. */
export const ApiPage = createOpenAPIPageBase({
  shiki,
  shikiOptions,
  components: { CodeBlock },
  // Empty, or fumadocs-openapi adds its own generators beside the operation's x-codeSamples.
  codeUsages: createCodeUsageGeneratorRegistry(),
  storageKeyPrefix: "coder-api-",
  content: {
    renderAPIExampleLayout: ({ selector, usageTabs, responseTabs }) => (
      <div className="flex min-h-0 flex-col prose-no-margin">
        {selector}
        <p className="mb-2 text-sm text-fd-muted-foreground">
          Needs the Coder CLI v2.31.1 or later, logged in to your deployment with{" "}
          <code>coder login &lt;url&gt;</code>, and <code>jq</code>.
        </p>
        {usageTabs}
        {responseTabs}
      </div>
    ),
  },
});
