"use client";

import type { Highlighter } from "fumadocs-core/highlight";
import { createShikiFactory } from "fumadocs-core/highlight/shiki";
import type { CodeBlockProps } from "fumadocs-openapi";
import { useOperation } from "fumadocs-openapi/operation";
import { createCodeUsageGeneratorRegistry } from "fumadocs-openapi/requests/generators";
import { createOpenAPIPageBase } from "fumadocs-openapi/ui/base";
import { createDynamicCodeBlock } from "fumadocs-ui/components/dynamic-codeblock.core";
import { TabsContent, TabsList, TabsTrigger } from "fumadocs-ui/components/tabs";
// The unstyled container takes a controlled `value`.
import { Tabs as TabsRoot } from "fumadocs-ui/components/tabs.unstyled";
import { escapeTabValue, withSafeCopy } from "@coder/docs-ui";
import { type ComponentProps, useState } from "react";
import { createHighlighterCoreSync } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import go from "shiki/langs/go.mjs";
import javascript from "shiki/langs/javascript.mjs";
import json from "shiki/langs/json.mjs";
import python from "shiki/langs/python.mjs";
import shellscript from "shiki/langs/shellscript.mjs";
import typescript from "shiki/langs/typescript.mjs";
import githubDarkDefault from "shiki/themes/github-dark-default.mjs";
import githubLightHighContrast from "shiki/themes/github-light-high-contrast.mjs";
import { SamplesNote } from "./samples-note.js";

// Only the grammars and themes an API page uses (JSON, the code samples, TypeScript definitions), on the JavaScript regex engine (no WASM, no eval).
// Built synchronously so the server renders highlighted markup inline instead of suspending.
const core = createHighlighterCoreSync({
  engine: createJavaScriptRegexEngine(),
  langs: [json, shellscript, typescript, javascript, python, go],
  themes: [githubLightHighContrast, githubDarkDefault],
});
const shiki = createShikiFactory({ init: () => core });

const shikiOptions = {
  themes: { light: "github-light-high-contrast", dark: "github-dark-default" },
} as const;

// No `loadLanguage`, so the code block never suspends; a language outside the bundle renders as plain text.
const highlighter: Highlighter = {
  codeToHast: (code, { lang, structure, meta }) =>
    core.codeToHast(code, {
      ...shikiOptions,
      defaultColor: false,
      lang: core.getLoadedLanguages().includes(lang) ? lang : "text",
      structure,
      meta,
    }),
};
const DynamicCodeBlock = createDynamicCodeBlock({ highlighter });

// fumadocs-openapi's default code block leaves its scroll region unnamed, so every block on a page is the same landmark.
function CodeBlock({ name, ...props }: CodeBlockProps & { name?: string }) {
  return (
    <DynamicCodeBlock
      {...props}
      codeblock={withSafeCopy({
        ...props.codeblock,
        viewportProps: {
          ...props.codeblock?.viewportProps,
          "aria-label": name ?? `${props.lang} code`,
        },
      })}
    />
  );
}

// One tab per language, where fumadocs-openapi's default is a select in the code block's header.
// The samples are the server-built text as is, never run through fumadocs-openapi's generators, which resolve the reader's stored server URL.
function SampleTabs() {
  const samples = (useOperation().operation["x-codeSamples"] ?? []).flatMap((sample) =>
    typeof sample.source === "string"
      ? [
          {
            id: sample.id ?? sample.lang,
            lang: sample.lang,
            label: sample.label ?? sample.lang,
            source: sample.source,
          },
        ]
      : [],
  );
  const [selected, setSelected] = useState(() => escapeTabValue(samples[0]?.label ?? ""));
  if (samples.length === 0) return null;
  return (
    <TabsRoot
      groupId="coder-api-sample"
      persist
      value={selected}
      onValueChange={setSelected}
      className="coder-sample-tabs mb-4 flex flex-col overflow-hidden rounded-xl border bg-fd-secondary"
    >
      <TabsList>
        {samples.map((sample) => (
          <TabsTrigger key={sample.id} value={escapeTabValue(sample.label)}>
            {sample.label}
          </TabsTrigger>
        ))}
      </TabsList>
      {samples.map((sample) => (
        <TabsContent
          key={sample.id}
          value={escapeTabValue(sample.label)}
          forceMount
          hidden={escapeTabValue(sample.label) !== selected}
        >
          <CodeBlock lang={sample.lang} code={sample.source} name={`${sample.label} sample`} />
        </TabsContent>
      ))}
    </TabsRoot>
  );
}

const STORAGE_KEY_PREFIX = "coder-api-";

const OpenApiPage = createOpenAPIPageBase({
  shiki,
  shikiOptions,
  components: { CodeBlock },
  // Never rendered; withoutOpenApiPlayground in each app's Next config also keeps its code out of the build.
  playground: { enabled: false },
  // Empty, or fumadocs-openapi adds its own generators beside the operation's x-codeSamples.
  codeUsages: createCodeUsageGeneratorRegistry(),
  storageKeyPrefix: STORAGE_KEY_PREFIX,
  content: {
    renderAPIExampleUsageTabs: () => <SampleTabs />,
    // fumadocs-openapi 12.5.4's operation layout (ui/operation/index.js), with the example column half the width, between 400px and 640px, instead of a fixed 400px.
    renderOperationLayout: (slots) => (
      <div className="flex flex-col gap-x-6 gap-y-4 @4xl:flex-row @4xl:items-start">
        <div className="min-w-0 flex-1">
          {slots.header}
          {slots.apiPlayground}
          {slots.description}
          {slots.authSchemes}
          {slots.parameters}
          {slots.body}
          {slots.responses}
          {slots.callbacks}
        </div>
        <div className="@4xl:sticky @4xl:top-[calc(var(--fd-docs-row-3,0px)+1rem)] @4xl:flex @4xl:max-h-[calc(var(--fd-docs-height,100dvh)-var(--fd-docs-row-3,0px)-2rem)] @4xl:w-[clamp(400px,50%,640px)] @4xl:shrink-0 @4xl:flex-col">
          {slots.apiExample}
        </div>
      </div>
    ),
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

/** One REST API operation, rendered by fumadocs-openapi from the document its page was given, with the server-built code samples. */
export function ApiPage(props: ComponentProps<typeof OpenApiPage>) {
  return <OpenApiPage {...props} />;
}
