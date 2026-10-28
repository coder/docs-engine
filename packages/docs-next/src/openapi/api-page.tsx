"use client";

import { createShikiFactory } from "fumadocs-core/highlight/shiki";
import type { CodeBlockProps } from "fumadocs-openapi";
import { createCodeUsageGeneratorRegistry } from "fumadocs-openapi/requests/generators";
import { curl } from "fumadocs-openapi/requests/generators/curl";
import { createOpenAPIPageBase } from "fumadocs-openapi/ui/base";
import { DynamicCodeBlock } from "fumadocs-ui/components/dynamic-codeblock.core";

// Only the grammars and themes an API page uses (JSON, the cURL sample, TypeScript definitions), on the JavaScript regex engine (no WASM, no eval).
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
      ],
      themes: [
        import("shiki/themes/github-light-high-contrast.mjs"),
        import("shiki/themes/github-dark-default.mjs"),
      ],
    });
  },
});

const codeUsages = createCodeUsageGeneratorRegistry();
codeUsages.add("curl", curl);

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

/** One REST API operation, rendered by fumadocs-openapi from the document its page was given. */
export const ApiPage = createOpenAPIPageBase({
  shiki,
  shikiOptions,
  components: { CodeBlock },
  codeUsages,
  storageKeyPrefix: "coder-api-",
});
