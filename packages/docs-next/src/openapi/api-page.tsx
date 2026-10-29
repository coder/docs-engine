"use client";

import { createShikiFactory } from "fumadocs-core/highlight/shiki";
import type { CodeBlockProps } from "fumadocs-openapi";
import { useOperation } from "fumadocs-openapi/operation";
import { createCodeUsageGeneratorRegistry } from "fumadocs-openapi/requests/generators";
import { createOpenAPIPageBase } from "fumadocs-openapi/ui/base";
import { DynamicCodeBlock } from "fumadocs-ui/components/dynamic-codeblock.core";
import { Tab, Tabs } from "fumadocs-ui/components/tabs";
import { type ComponentProps, type ReactNode, useEffect, useRef, useState } from "react";
import { SamplesNote } from "./samples-note.js";
import { repairStoredServer } from "./stored-server.js";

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
function CodeBlock({ name, ...props }: CodeBlockProps & { name?: string }) {
  return (
    <DynamicCodeBlock
      highlighter={() => shiki.getOrInit()}
      options={shikiOptions}
      {...props}
      codeblock={{
        ...props.codeblock,
        viewportProps: {
          ...props.codeblock?.viewportProps,
          "aria-label": name ?? `${props.lang} code`,
        },
      }}
    />
  );
}

// fumadocs-openapi 12.5.4's example and status selects (ui/operation/usage-tabs.js) have no accessible name.
function NamedSelects({
  name,
  children,
}: {
  name: (select: Element, root: Element) => string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const label = () => {
      for (const select of root.querySelectorAll('[role="combobox"]:not([aria-label])'))
        select.setAttribute("aria-label", name(select, root));
    };
    label();
    const observer = new MutationObserver(label);
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [name]);
  return (
    <div ref={ref} className="contents">
      {children}
    </div>
  );
}

const requestExample = () => "Request example";

// The status select sits in the response card's header; an example select, below it.
const responseSelect = (select: Element, root: Element) =>
  root.firstElementChild?.firstElementChild?.contains(select)
    ? "Response status"
    : "Response example";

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
  if (samples.length === 0) return null;
  return (
    <Tabs
      groupId="coder-api-sample"
      items={samples.map((sample) => sample.label)}
      className="coder-sample-tabs mb-4"
    >
      {samples.map((sample) => (
        <Tab key={sample.id} value={sample.label}>
          <CodeBlock lang={sample.lang} code={sample.source} name={`${sample.label} sample`} />
        </Tab>
      ))}
    </Tabs>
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
        <NamedSelects name={requestExample}>{selector}</NamedSelects>
        <SamplesNote />
        {usageTabs}
        <NamedSelects name={responseSelect}>{responseTabs}</NamedSelects>
      </div>
    ),
  },
});

/** One REST API operation, rendered by fumadocs-openapi from the document its page was given, with the server-built code samples. */
export function ApiPage(props: ComponentProps<typeof OpenApiPage>) {
  // Before fumadocs-openapi's server store restores the value, in an effect of a child.
  useState(() => {
    if (typeof window !== "undefined") repairStoredServer(`${STORAGE_KEY_PREFIX}server-url`);
  });
  return <OpenApiPage {...props} />;
}
