"use client";

import { createShikiFactory } from "fumadocs-core/highlight/shiki";
import type { CodeBlockProps } from "fumadocs-openapi";
import { useCodeUsage, useOperation } from "fumadocs-openapi/operation";
import { createCodeUsageGeneratorRegistry } from "fumadocs-openapi/requests/generators";
import { createOpenAPIPageBase } from "fumadocs-openapi/ui/base";
import { DynamicCodeBlock } from "fumadocs-ui/components/dynamic-codeblock.core";
import { Tab, Tabs } from "fumadocs-ui/components/tabs";
import { SamplesNote } from "./samples-note.js";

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

// The playground's language select (fumadocs-openapi 12.5.4 ExampleSelect) is a combobox with no accessible name.
function nameLanguageSelect(figure: HTMLElement | null) {
  for (const select of figure?.querySelectorAll('[role="combobox"]:not([aria-label])') ?? [])
    select.setAttribute("aria-label", "Sample language");
}

// fumadocs-openapi's default code block leaves its scroll region unnamed, so every block on a page is the same landmark.
function CodeBlock(props: CodeBlockProps) {
  return (
    <DynamicCodeBlock
      highlighter={() => shiki.getOrInit()}
      options={shikiOptions}
      {...props}
      codeblock={{
        ...props.codeblock,
        ref: nameLanguageSelect,
        viewportProps: { ...props.codeblock?.viewportProps, "aria-label": `${props.lang} code` },
      }}
    />
  );
}

function SampleCode({ id, lang }: { id: string; lang: string }) {
  return <CodeBlock lang={lang} code={useCodeUsage(id) ?? ""} />;
}

// One tab per language, where fumadocs-openapi's default is a select in the code block's header.
function SampleTabs() {
  const samples = Array.from(useOperation().codeUsages.map(), ([id, sample]) => ({
    id,
    lang: sample.lang,
    label: sample.label ?? sample.lang,
  }));
  if (samples.length === 0) return null;
  return (
    <Tabs groupId="coder-api-sample" items={samples.map((sample) => sample.label)} className="mb-4">
      {samples.map((sample) => (
        <Tab key={sample.id} value={sample.label}>
          <SampleCode id={sample.id} lang={sample.lang} />
        </Tab>
      ))}
    </Tabs>
  );
}

/** One REST API operation, rendered by fumadocs-openapi from the document its page was given, with the server-built code samples. */
export const ApiPage = createOpenAPIPageBase({
  shiki,
  shikiOptions,
  components: { CodeBlock },
  // Off until there is a decision on sending requests and holding the reader's token.
  playground: { enabled: false },
  // Empty, or fumadocs-openapi adds its own generators beside the operation's x-codeSamples.
  codeUsages: createCodeUsageGeneratorRegistry(),
  storageKeyPrefix: "coder-api-",
  content: {
    renderAPIExampleUsageTabs: () => <SampleTabs />,
    renderAPIExampleLayout: ({ selector, usageTabs, responseTabs }) => (
      <div className="flex min-h-0 flex-col prose-no-margin">
        {selector}
        <SamplesNote />
        {usageTabs}
        {responseTabs}
      </div>
    ),
  },
});
