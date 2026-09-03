# Conditional Content as Annotation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Premium and experimental documentation renders on every surface; the compile step turns `data-cond="premium"` into a labelled block (label omitted for a premium license) and `data-feature="<flag>"` into an Experimental-labelled block (hidden only in-product when the flag is off), driven by an explicit per-surface render context, a per-page `premium_callout` frontmatter override, and the per-version `docs/experiments.json` list.

**Architecture:** The remark plugin that already rewrites the markers gains a static render context: with one, it emits presentational components (`PremiumNote`, `PremiumCallout`, `ExperimentalNote`) resolved at compile time; without one, it emits context-aware runtime components (`Premium`, `Experimental`) that read the fetched context in the browser.
The sync carries page-level data the compile needs (`premium_callout`, the display names of flags the page uses) through the page's frontmatter, which fumadocs exposes to remark plugins as `file.data.frontmatter`, and validates flags against the version's `experiments.json`.
The static apps pass a static context through a new `createCoderMdxOptions` factory in `source.config.ts`.

**Tech Stack:** TypeScript, remark/mdast (`mdast-util-from-markdown`), fumadocs-mdx 15, React 19, zod, `node:test`, biome.

**Spec:** `docs/superpowers/specs/2026-09-03-conditional-content-annotations-design.md`.

## Global Constraints

- Every surface renders premium content; a `data-cond="premium"` block is never hidden.
  Only a `data-feature` block is ever hidden, and only by the runtime `Experimental` component when a fetched context does not enable its flag (or is unresolved).
- The static context for the public site and the offline export is exactly `{ license: "oss", features: "all", vars: {} }`; `features: "all"` is valid only in a static context and `parseDocsRenderContext` rejects it.
- The in-product context comes only from a fetcher; no component, prop, query parameter, cookie, or storage key overrides license or flags.
- Default Premium callout copy: `Premium feature.
  Requires a Coder Premium license.` with a link whose text is `Learn about licensing` to `/admin/licensing`, resolved as a normal in-docs link (so the version prefix applies).
- `premium_callout` is Markdown, non-empty, at most 1,000 characters; the sync reports a bad value as a frontmatter issue naming the file.
- An unknown `data-feature` flag is a strict sync failure naming file and line when the version has `experiments.json`; a version without the file syncs with one warning and no flag validation.
- `Gate` is removed from the engine's exports; `Var` behaviour is unchanged.
- `data-cond` accepts exactly one value, `premium`; the sync validator reports any other value as a marker defect and the plugin leaves such a marker un-rewritten.
- `createCoderMdxOptions` and `DEFAULT_PREMIUM_CALLOUT` are exported from the `mdx-config` subpath only, keeping the package barrel plugin-only.
- The theme's `[data-cond],[data-feature] { display: none }` rule stays.
- Committed files carry no issue-tracker identifiers; Markdown is one sentence per line; commit messages end with the trailer `Assisted-by: AI`.
- Tests are `node:test`; run a package's suite with `pnpm --filter <pkg> test` from the repository root and lint with `pnpm --filter <pkg> lint` (biome 1.9.4, lineWidth 100).

## File structure

| File | Responsibility |
| --- | --- |
| `packages/docs-config/src/render-context.ts` | Adds the static context schema, `STATIC_DOCS_RENDER_CONTEXT`, and rewrites the fail-closed comment |
| `packages/docs-config/src/experiments.ts` (new) | Schema and parser for `experiments.json`, `experimentDisplayName` |
| `packages/docs-config/src/content.ts` | `DocSource.experiments?` |
| `packages/docs-sources/src/read-tree.ts` | Reads an optional `experiments.json` beside the manifest |
| `packages/docs-transforms/src/mdx-plugins/remark-conditional-content.ts` | Static resolution, new component names, frontmatter-driven callout and display names |
| `packages/docs-transforms/src/mdx-config.ts` | `createCoderMdxOptions({ renderContext })`, search-index rules for the new components |
| `packages/docs-transforms/src/transform.ts` | `parseFrontmatter` returns `premiumCallout` |
| `packages/docs-ui/src/annotations.tsx` (new) | `PremiumNote`, `PremiumCallout`, `ExperimentalNote` (presentational) |
| `packages/docs-ui/src/docs-context.tsx` | `Premium`, `Experimental` (runtime) replace `Gate` |
| `packages/docs-ui/src/mdx.tsx`, `index.ts` | Component map and exports |
| `packages/docs-build/src/sync.ts` | `premium_callout` pass-through, `experiments` frontmatter, flag validation |
| `apps/docs/source.config.ts`, `apps/offlinedocs/source.config.ts` | Static context |
| `apps/*/fixtures/docs/**`, `apps/docs/scripts/stitch-parity.e2e.mjs` | Fixture markers, `experiments.json`, output assertions |
| `ARCHITECTURE.md`, package READMEs | Contract rewrite |

---

### Task 1: Static render context and the experiments schema in `@coder/docs-config`

**Files:**
- Modify: `packages/docs-config/src/render-context.ts`
- Create: `packages/docs-config/src/experiments.ts`
- Create: `packages/docs-config/src/experiments.test.ts`
- Modify: `packages/docs-config/src/render-context.test.ts` (create if absent)
- Modify: `packages/docs-config/src/content.ts` (`DocSource`)
- Modify: `packages/docs-config/src/index.ts`

**Interfaces:**
- Produces: `StaticDocsRenderContext` (`{ license: LicenseTier; features: "all" | Readonly<Record<string, boolean>>; vars: Readonly<Record<string, string>> }`), `staticDocsRenderContextSchema`, `STATIC_DOCS_RENDER_CONTEXT`, `parseStaticDocsRenderContext(input)`; `Experiment` (`{ id; displayName; description; safe }`), `experimentsSchema`, `parseExperiments(input): Experiment[]`, `experimentDisplayName(experiments, id): string` (falls back to `id`); `DocSource.experiments?: Experiment[]`.

- [ ] **Step 1: Write the failing tests**

Create `packages/docs-config/src/experiments.test.ts`:

```ts
import assert from "node:assert/strict";
import test from "node:test";
import { experimentDisplayName, parseExperiments } from "./experiments.js";

const doc = {
  schemaVersion: 1,
  experiments: [
    { id: "mcp-server-http", displayName: "MCP HTTP Server", description: "Enables it.", safe: false },
    { id: "example", displayName: "Example", description: "", safe: true },
  ],
};

test("parseExperiments accepts the generated document and keeps its order", () => {
  const experiments = parseExperiments(doc);
  assert.deepEqual(
    experiments.map((e) => e.id),
    ["mcp-server-http", "example"],
  );
  assert.equal(experiments[1]?.safe, true);
});

test("parseExperiments rejects an unknown schema version and a malformed entry", () => {
  assert.throws(() => parseExperiments({ ...doc, schemaVersion: 2 }), /schemaVersion/);
  assert.throws(
    () => parseExperiments({ schemaVersion: 1, experiments: [{ id: "", displayName: "x", description: "", safe: false }] }),
    /experiments\.0\.id/,
  );
});

test("experimentDisplayName falls back to the flag id", () => {
  const experiments = parseExperiments(doc);
  assert.equal(experimentDisplayName(experiments, "mcp-server-http"), "MCP HTTP Server");
  assert.equal(experimentDisplayName(experiments, "unknown-flag"), "unknown-flag");
});
```

Append to (or create) `packages/docs-config/src/render-context.test.ts`:

```ts
import assert from "node:assert/strict";
import test from "node:test";
import {
  parseDocsRenderContext,
  parseStaticDocsRenderContext,
  STATIC_DOCS_RENDER_CONTEXT,
} from "./render-context.js";

test("the static context shows every experiment and is frozen", () => {
  assert.equal(STATIC_DOCS_RENDER_CONTEXT.features, "all");
  assert.equal(STATIC_DOCS_RENDER_CONTEXT.license, "oss");
  assert.ok(Object.isFrozen(STATIC_DOCS_RENDER_CONTEXT));
});

test("features: all is valid only for a static context", () => {
  assert.equal(parseStaticDocsRenderContext({ license: "premium", features: "all", vars: {} }).features, "all");
  assert.throws(() => parseDocsRenderContext({ license: "oss", features: "all", vars: {} }), /features/);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @coder/docs-config test`
Expected: FAIL with `Cannot find module './experiments.js'` and `parseStaticDocsRenderContext is not a function`.

- [ ] **Step 3: Implement the schemas**

Create `packages/docs-config/src/experiments.ts`:

```ts
import { z } from "zod";

/**
 * One experiment as coder/coder describes it in `docs/experiments.json`, which
 * `scripts/experimentsdocgen` there generates from `codersdk.ExperimentsKnown`.
 * `safe` reports whether `--experiments=*` enables the flag.
 */
export const experimentSchema = z.object({
  id: z.string().min(1),
  displayName: z.string().min(1),
  description: z.string(),
  safe: z.boolean(),
});

export type Experiment = z.infer<typeof experimentSchema>;

/** The document shape; `schemaVersion` is pinned so a future shape fails loudly. */
export const experimentsSchema = z.object({
  schemaVersion: z.literal(1),
  experiments: z.array(experimentSchema),
});

/**
 * Parse `docs/experiments.json`. Order is preserved (the generator sorts by
 * id). Malformed input throws with the path of the first problem so a sync
 * can report the file and field rather than a generic failure.
 */
export function parseExperiments(input: unknown): Experiment[] {
  const result = experimentsSchema.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    const at = issue && issue.path.length > 0 ? issue.path.join(".") : "document";
    throw new Error(`@coder/docs-config: invalid experiments.json: ${at}: ${issue?.message ?? "unknown error"}`);
  }
  return result.data.experiments;
}

/**
 * The display name for a flag, or the flag id itself when the list does not
 * know it (a version without `experiments.json`, or a flag the deployment
 * enables that the docs' list predates).
 */
export function experimentDisplayName(experiments: readonly Experiment[], id: string): string {
  return experiments.find((experiment) => experiment.id === id)?.displayName ?? id;
}
```

In `packages/docs-config/src/render-context.ts`, add after `docsRenderContextSchema`:

```ts
/**
 * The context a static surface compiles against. It differs from a fetched
 * context in one way: `features` may be the literal `"all"`, meaning every
 * experimental block renders (labelled Experimental) because there is no
 * deployment to ask. `parseDocsRenderContext` rejects `"all"`: a fetched
 * context must name the flags the deployment actually enables.
 */
export const staticDocsRenderContextSchema = z
  .object({
    license: z.enum(LICENSE_TIERS),
    features: z.union([z.literal("all"), z.record(z.string(), z.boolean()).readonly()]),
    vars: z.record(z.string(), z.string()).readonly(),
  })
  .readonly();

export type StaticDocsRenderContext = z.infer<typeof staticDocsRenderContextSchema>;

/**
 * What the public site and the offline export compile against: an OSS reader
 * who sees every premium block with its Premium label and every experimental
 * block with its Experimental label.
 */
export const STATIC_DOCS_RENDER_CONTEXT: StaticDocsRenderContext = Object.freeze({
  license: "oss",
  features: "all",
  vars: Object.freeze({}),
});

export function parseStaticDocsRenderContext(input: unknown): StaticDocsRenderContext {
  const result = staticDocsRenderContextSchema.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    const at = issue && issue.path.length > 0 ? issue.path.join(".") : "context";
    throw new Error(`@coder/docs-config: invalid static docs render context: ${at}: ${issue?.message ?? "unknown error"}`);
  }
  return result.data;
}
```

Replace the `FAIL_CLOSED_DOCS_RENDER_CONTEXT` doc comment with:

```ts
/**
 * The unresolved state of a fetched context: open-source, no flags, no vars.
 * The in-product provider exposes this until the deployment's context resolves
 * and validates, so a premium block renders with its Premium label and an
 * experimental block renders nothing until the deployment says otherwise. The
 * static surfaces do not use it; they compile against
 * `STATIC_DOCS_RENDER_CONTEXT`.
 */
```

In `packages/docs-config/src/content.ts`, add to `DocSource` after `redirects?`:

```ts
  /**
   * The version's `docs/experiments.json`, when the ref has one: every
   * experiment that version of Coder knows about. Absent for refs that predate
   * the generated file; the sync then skips flag validation with a warning.
   */
  experiments?: Experiment[];
```

with `import type { Experiment } from "./experiments.js";` at the top.

In `packages/docs-config/src/index.ts`, extend the render-context export to include `parseStaticDocsRenderContext, STATIC_DOCS_RENDER_CONTEXT, staticDocsRenderContextSchema`, add `export type { StaticDocsRenderContext } from "./render-context.js";`, and add:

```ts
export { experimentDisplayName, experimentSchema, experimentsSchema, parseExperiments } from "./experiments.js";
export type { Experiment } from "./experiments.js";
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter @coder/docs-config test && pnpm --filter @coder/docs-config lint && pnpm --filter @coder/docs-config build`
Expected: all tests pass; lint clean; `dist/` rebuilt (later packages import the built output).

- [ ] **Step 5: Commit**

```sh
git add packages/docs-config/src
git commit -m "feat(docs-config): static render context and the experiments.json schema

Assisted-by: AI"
```

---

### Task 2: Read `experiments.json` in `@coder/docs-sources`

**Files:**
- Modify: `packages/docs-sources/src/read-tree.ts`
- Modify: `packages/docs-sources/src/read-tree.test.ts`
- Modify: `packages/docs-sources/README.md`

**Interfaces:**
- Consumes: `parseExperiments` from Task 1.
- Produces: `readDocTree` sets `DocSource.experiments` when `<docsRoot>/experiments.json` exists; both providers already return `readDocTree`'s result unchanged, so nothing else changes.

- [ ] **Step 1: Write the failing tests**

Append to `packages/docs-sources/src/read-tree.test.ts`:

```ts
test("readDocTree loads experiments.json beside the manifest when present", async () => {
  await write("manifest.json", JSON.stringify({ versions: [], routes: [] }));
  await write(
    "experiments.json",
    JSON.stringify({
      schemaVersion: 1,
      experiments: [{ id: "flag-a", displayName: "Flag A", description: "", safe: true }],
    }),
  );
  const source = await readDocTree(root);
  assert.deepEqual(source.experiments?.map((e) => e.id), ["flag-a"]);
});

test("readDocTree leaves experiments undefined for a tree without the file", async () => {
  await write("manifest.json", JSON.stringify({ versions: [], routes: [] }));
  const source = await readDocTree(root);
  assert.equal(source.experiments, undefined);
});

test("readDocTree counts experiments.json toward the aggregate size cap", async () => {
  await write("manifest.json", JSON.stringify({ versions: [], routes: [] }));
  await write(
    "experiments.json",
    JSON.stringify({ schemaVersion: 1, experiments: [], pad: "x".repeat(64) }),
  );
  await assert.rejects(
    () => readDocTree(root, { maxTotalBytes: 64 }),
    /aggregate size limit at experiments\.json/,
  );
});

test("readDocTree rejects a malformed experiments.json, naming the file", async () => {
  await write("manifest.json", JSON.stringify({ versions: [], routes: [] }));
  await write("experiments.json", JSON.stringify({ schemaVersion: 1, experiments: [{ id: 1 }] }));
  await assert.rejects(() => readDocTree(root), /experiments\.json/);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @coder/docs-sources test`
Expected: the first test fails (`experiments` is `undefined`), the third fails (no rejection).

- [ ] **Step 3: Implement the read**

In `packages/docs-sources/src/read-tree.ts`, import `parseExperiments` and `type Experiment` from `@coder/docs-config`, and after the manifest is parsed (before `return { files, manifest, images }`) add:

```ts
  // The generated experiments list is optional: refs that predate it have no
  // file, and the sync then skips flag validation with a warning. When it is
  // present it must parse, since a silently ignored list would let an unknown
  // flag hide a section in-product.
  const experimentsPath = path.join(docsRoot, "experiments.json");
  let experiments: Experiment[] | undefined;
  const experimentsStat = await stat(experimentsPath).catch(() => undefined);
  if (experimentsStat?.isFile()) {
    if (experimentsStat.size > maxFileBytes) {
      throw new Error(
        `@coder/docs-sources: experiments.json is ${experimentsStat.size} bytes, over the ${maxFileBytes}-byte per-file limit`,
      );
    }
    totalBytes += experimentsStat.size;
    if (totalBytes > maxTotalBytes) {
      throw new Error(
        `@coder/docs-sources: the docs tree exceeds the ${maxTotalBytes}-byte aggregate size limit at experiments.json`,
      );
    }
    try {
      experiments = parseExperiments(JSON.parse(await readFile(experimentsPath, "utf8")));
    } catch (error) {
      throw new Error(
        `@coder/docs-sources: experiments.json: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  }

  return experiments ? { files, manifest, images, experiments } : { files, manifest, images };
```

(Replace the existing `return { files, manifest, images };`.)

Add to `packages/docs-sources/README.md`, in the section that describes what `readDocTree` returns, one sentence: `If the docs root holds an \`experiments.json\` (generated in coder/coder from \`codersdk.ExperimentsKnown\`), it is parsed into \`DocSource.experiments\`; a malformed file fails the load, a missing one leaves the field undefined.`

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter @coder/docs-sources test && pnpm --filter @coder/docs-sources lint && pnpm --filter @coder/docs-sources build`
Expected: pass, clean.

- [ ] **Step 5: Commit**

```sh
git add packages/docs-sources/src packages/docs-sources/README.md
git commit -m "feat(docs-sources): load the version's experiments.json into DocSource

Assisted-by: AI"
```

---

### Task 3: Compile-time annotations in `@coder/docs-transforms`

**Files:**
- Modify: `packages/docs-transforms/src/mdx-plugins/remark-conditional-content.ts`
- Modify: `packages/docs-transforms/src/mdx-plugins/remark-conditional-content.test.ts`
- Modify: `packages/docs-transforms/src/mdx-config.ts`
- Modify: `packages/docs-transforms/src/mdx-config.test.ts`
- Modify: `packages/docs-transforms/src/mdx-config.e2e.test.ts`
- Modify: `packages/docs-transforms/src/index.ts`
- Modify: `packages/docs-transforms/README.md`

**Interfaces:**
- Consumes: `StaticDocsRenderContext` from Task 1; frontmatter on `file.data.frontmatter` with optional `premium_callout: string` and `experiments: Record<string, string>` (flag id → display name), both written by the sync in Task 5.
- Produces: `remarkConditionalContent(options?: { context?: StaticDocsRenderContext })`; `createCoderMdxOptions({ renderContext?: StaticDocsRenderContext }): DefaultMDXOptions`; `coderMdxOptions` unchanged as the runtime (no-context) pipeline; emitted component names `PremiumNote`, `PremiumCallout`, `ExperimentalNote` (static) and `Premium`, `Experimental` (runtime), each taking the attributes below; `DEFAULT_PREMIUM_CALLOUT` (`"Premium feature.
  Requires a Coder Premium license. [Learn about licensing](/admin/licensing)"`).

Emitted shapes (mdast `mdxJsxFlowElement`s):

| Marker | No context (runtime) | Static context |
| --- | --- | --- |
| `data-cond="premium"` | `<Premium><PremiumCallout>{callout}</PremiumCallout>{body}</Premium>` | license `oss`: `<PremiumNote><PremiumCallout>{callout}</PremiumCallout>{body}</PremiumNote>`; license `premium`: `{body}` spliced in place |
| `data-feature="f"` | `<Experimental flag="f" displayName="F">{body}</Experimental>` | `features: "all"` or `features.f === true`: `<ExperimentalNote flag="f" displayName="F">{body}</ExperimentalNote>`; otherwise the block is dropped |
| `data-var="v"` | `<Var name="v" />` | text node with `vars.v`, or nothing |

`{callout}` is the mdast of `frontmatter.premium_callout` parsed as Markdown, else of `DEFAULT_PREMIUM_CALLOUT`; `displayName` is `frontmatter.experiments[f]`, else `f`.

- [ ] **Step 1: Write the failing plugin tests**

In `remark-conditional-content.test.ts`, change the `run` helper and add tests:

```ts
import type { StaticDocsRenderContext } from "@coder/docs-config";

function run(
  children: MdastNode[],
  options: { context?: StaticDocsRenderContext; frontmatter?: Record<string, unknown> } = {},
): MdastNode[] {
  const tree: MdastNode = { type: "root", children };
  const file = { data: { frontmatter: options.frontmatter ?? {} } };
  remarkConditionalContent({ context: options.context })(tree, file);
  return tree.children ?? [];
}

const oss: StaticDocsRenderContext = { license: "oss", features: "all", vars: {} };
const premium: StaticDocsRenderContext = { license: "premium", features: { on: true }, vars: { access_url: "https://x" } };

test("without a context a data-cond div becomes a runtime Premium with the default callout", () => {
  const [node] = run([html('<div data-cond="premium">'), para([text("Body.")]), html("</div>")]);
  assert.equal(node?.name, "Premium");
  const [callout, body] = node?.children ?? [];
  assert.equal(callout?.name, "PremiumCallout");
  assert.match(JSON.stringify(callout?.children), /Requires a Coder Premium license/);
  assert.match(JSON.stringify(body), /Body\./);
});

test("the callout comes from premium_callout frontmatter when present, as Markdown", () => {
  const [node] = run([html('<div data-cond="premium">'), para([text("Body.")]), html("</div>")], {
    frontmatter: { premium_callout: "Needs **Premium**. See [pricing](https://coder.com/pricing)." },
  });
  const callout = node?.children?.[0];
  assert.equal(callout?.name, "PremiumCallout");
  assert.match(JSON.stringify(callout?.children), /"type":"strong"/);
  assert.match(JSON.stringify(callout?.children), /coder\.com\/pricing/);
});

test("a static oss context emits a PremiumNote; a static premium context splices the body", () => {
  const block = [html('<div data-cond="premium">'), para([text("Body.")]), html("</div>")];
  const [note] = run(block, { context: oss });
  assert.equal(note?.name, "PremiumNote");
  assert.equal(note?.children?.[0]?.name, "PremiumCallout");
  const out = run(block, { context: premium });
  assert.equal(out.length, 1);
  assert.equal(out[0]?.type, "paragraph");
});

test("without a context a data-feature div becomes a runtime Experimental with a display name", () => {
  const [node] = run([html('<div data-feature="mcp-server-http">'), para([text("Flagged.")]), html("</div>")], {
    frontmatter: { experiments: { "mcp-server-http": "MCP HTTP Server" } },
  });
  assert.equal(node?.name, "Experimental");
  assert.equal(attr(node as MdastNode, "flag"), "mcp-server-http");
  assert.equal(attr(node as MdastNode, "displayName"), "MCP HTTP Server");
});

test("the display name falls back to the flag id when the page lists no experiments", () => {
  const [node] = run([html('<div data-feature="x-y">'), para([text("F.")]), html("</div>")]);
  assert.equal(attr(node as MdastNode, "displayName"), "x-y");
});

test("a static context with features: all emits an ExperimentalNote; a disabled flag drops the block", () => {
  const block = [html('<div data-feature="on">'), para([text("F.")]), html("</div>"), para([text("After.")])];
  const [note, after] = run(block, { context: oss });
  assert.equal(note?.name, "ExperimentalNote");
  assert.match(JSON.stringify(after), /After\./);
  const off = run([html('<div data-feature="off">'), para([text("F.")]), html("</div>"), para([text("After.")])], {
    context: premium,
  });
  assert.equal(off.length, 1);
  assert.match(JSON.stringify(off[0]), /After\./);
});

test("a static context resolves vars to text or nothing", () => {
  const [p] = run([para([text("Go to "), html('<span data-var="access_url"></span>'), text(".")])], {
    context: premium,
  });
  assert.deepEqual(
    (p?.children ?? []).map((c) => c.value),
    ["Go to ", "https://x", "."],
  );
  const [q] = run([para([text("Go to "), html('<span data-var="missing"></span>'), text(".")])], { context: oss });
  assert.deepEqual((q?.children ?? []).map((c) => c.value), ["Go to ", "."]);
});

test("an unclosed gate is still left un-rewritten with or without a context", () => {
  const block = [html('<div data-cond="premium">'), para([text("Body.")])];
  assert.equal(run(block)[0]?.type, "html");
  assert.equal(run(block, { context: oss })[0]?.type, "html");
});
```

Update the two existing tests that assert `name === "Gate"`: the `data-cond` one now expects `Premium`, the `data-feature` one `Experimental` with `attr(gate, "flag")` instead of `feature`.
Any other existing assertion on `Gate` changes the same way.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @coder/docs-transforms test -- --test-name-pattern="Premium|Experimental|static|callout|display name|vars|unclosed"`
Expected: FAIL (plugin still emits `Gate`, ignores `file`).

- [ ] **Step 3: Implement the plugin changes**

In `remark-conditional-content.ts`:

Replace the header comment's rewrite table with:

```ts
// Rewrite the conditional-content authoring markers into annotation components:
//
//   <div data-cond="premium">...</div>     -> <Premium>…</Premium> (runtime) or
//                                             <PremiumNote>…</PremiumNote> / bare body (static)
//   <div data-feature="<flag>">...</div>   -> <Experimental flag displayName>…</Experimental> (runtime) or
//                                             <ExperimentalNote …>…</ExperimentalNote> / dropped (static)
//   <span data-var="access_url"></span>    -> <Var name="access_url" /> (runtime) or its value (static)
//
// Premium content is public documentation of paid features: it always renders,
// wrapped in a Premium label and callout unless the license is premium. Only an
// experimental block is ever hidden, and only where a live deployment context
// says the flag is off (the runtime `Experimental` component). With a static
// context the resolution happens here at compile time and no runtime component
// is emitted.
```

Add imports and helpers:

```ts
import type { StaticDocsRenderContext } from "@coder/docs-config";
import { fromMarkdown } from "mdast-util-from-markdown";

/** Copy used when a page sets no `premium_callout`. */
export const DEFAULT_PREMIUM_CALLOUT =
  "Premium feature. Requires a Coder Premium license. [Learn about licensing](/admin/licensing)";

export interface ConditionalContentOptions {
  /**
   * Compile against a fixed context (the public site, the offline export):
   * premium and experimental blocks resolve here and only presentational
   * components are emitted. Omit for the in-product build, whose context is
   * fetched in the browser.
   */
  context?: StaticDocsRenderContext;
}

// What the sync wrote into the page's frontmatter for this plugin: fumadocs
// exposes it on the vfile as `file.data.frontmatter`.
interface PageFrontmatter {
  premium_callout?: unknown;
  experiments?: unknown;
}

function frontmatterOf(file: unknown): PageFrontmatter {
  const data = (file as { data?: { frontmatter?: unknown } } | undefined)?.data?.frontmatter;
  return data && typeof data === "object" ? (data as PageFrontmatter) : {};
}

function calloutChildren(frontmatter: PageFrontmatter): MdastNode[] {
  const custom = typeof frontmatter.premium_callout === "string" ? frontmatter.premium_callout.trim() : "";
  const source = custom !== "" ? custom : DEFAULT_PREMIUM_CALLOUT;
  return (fromMarkdown(source) as unknown as MdastNode).children ?? [];
}

function displayNameOf(frontmatter: PageFrontmatter, flag: string): string {
  const names = frontmatter.experiments;
  if (names && typeof names === "object" && Object.hasOwn(names, flag)) {
    const name = (names as Record<string, unknown>)[flag];
    if (typeof name === "string" && name.trim() !== "") return name;
  }
  return flag;
}

function flagEnabled(context: StaticDocsRenderContext, flag: string): boolean {
  if (context.features === "all") return true;
  return Object.hasOwn(context.features, flag) && context.features[flag] === true;
}

function element(name: string, attributes: [string, string][], children: MdastNode[]): MdastNode {
  return {
    type: "mdxJsxFlowElement",
    name,
    attributes: attributes.map(([n, v]) => stringAttribute(n, v)),
    children,
  };
}
```

Replace `gateNode` with a resolver that returns the nodes to splice in place of the block (an array, possibly empty):

```ts
// The nodes that replace one gate block, given how the page is compiled.
function annotate(
  kind: string,
  value: string,
  body: MdastNode[],
  frontmatter: PageFrontmatter,
  context: StaticDocsRenderContext | undefined,
): MdastNode[] {
  if (kind.toLowerCase() === "feature") {
    const displayName = displayNameOf(frontmatter, value);
    const attributes: [string, string][] = [
      ["flag", value],
      ["displayName", displayName],
    ];
    if (!context) return [element("Experimental", attributes, body)];
    return flagEnabled(context, value) ? [element("ExperimentalNote", attributes, body)] : [];
  }
  const callout = element("PremiumCallout", [], calloutChildren(frontmatter));
  if (!context) return [element("Premium", [], [callout, ...body])];
  return context.license === "premium" ? body : [element("PremiumNote", [], [callout, ...body])];
}
```

Thread `frontmatter` and `context` through `buildGate` (return `{ nodes: MdastNode[]; endIndex; after }` instead of a single `node`) and `transformList`; where `transformList` did `out.push(built.node)`, do `out.push(...built.nodes)`.
Keep `findGateClose`, `gateTermination`, and the `unclosed`/`swallows` behaviour exactly as they are: `unclosed` still returns `null` and leaves the marker; `swallows` still consumes the remaining siblings, now through `annotate`.

For vars, give `transformInline` the context: with a context, a matched var becomes `{ type: "text", value: context.vars[name] }` when `Object.hasOwn(context.vars, name)` and is otherwise dropped; without a context it stays `varNode(name)`.

Replace the exported plugin:

```ts
export function remarkConditionalContent(options: ConditionalContentOptions = {}) {
  return (tree: MdastNode, file?: unknown): void => {
    const frontmatter = frontmatterOf(file);
    if (tree.children) tree.children = transformList(tree.children, frontmatter, options.context);
  };
}
```

`transformList(nodes, frontmatter, context)` passes both down its recursion and into `transformInline(nodes, context)` and `buildGate(children, i, frontmatter, context)`.

- [ ] **Step 4: Run the plugin tests to verify they pass**

Run: `pnpm --filter @coder/docs-transforms test -- --test-name-pattern="conditional|Premium|Experimental|Gate|gate|var"`
Expected: PASS, including the unchanged termination tests.

- [ ] **Step 5: Add `createCoderMdxOptions` and the search rules**

In `mdx-config.ts`, replace the `remarkPlugins` entry `remarkConditionalContent,` with `[remarkConditionalContent, { context: renderContext }],` inside a factory, and adjust the structure options:

```ts
import type { StaticDocsRenderContext } from "@coder/docs-config";

export interface CoderMdxOptionsInput {
  /**
   * Compile conditional content against a fixed context. The public site and
   * the offline export pass `STATIC_DOCS_RENDER_CONTEXT`; the in-product build
   * omits it and resolves the context in the browser.
   */
  renderContext?: StaticDocsRenderContext;
}

export function createCoderMdxOptions({ renderContext }: CoderMdxOptionsInput = {}): DefaultMDXOptions {
  return {
    remarkPlugins: (v) => [
      [remarkConditionalContent, { context: renderContext }],
      remarkGithubCallouts,
      remarkCoderTabs,
      remarkDetailsAccordion,
      remarkSteps,
      ...v,
    ],
    // The search index is built from `remarkStructure`'s structuredData after
    // the plugins above run. A runtime `Experimental` block is hidden unless
    // the deployment enables its flag, so its text must not be searchable by
    // everyone; a `PremiumCallout` is a label, not content. Both are treated as
    // single blocks that stringify to nothing. Premium bodies and the static
    // `ExperimentalNote`/`PremiumNote` bodies are searchable, because every
    // reader of those surfaces can see them.
    remarkStructureOptions: {
      mdxTypes: (node) =>
        node.name === "Experimental" ||
        node.name === "PremiumCallout" ||
        remarkStructureDefaultOptions.mdxTypes(node),
      stringify: {
        filterElement: (node) => {
          if (node.type === "mdxJsxFlowElement" || node.type === "mdxJsxTextElement") {
            if (node.name === "Experimental" || node.name === "PremiumCallout") return false;
            switch (node.name) {
              case "File":
              case "TypeTable":
              case "Callout":
              case "Card":
                return true;
              default:
                return "children-only";
            }
          }
          return true;
        },
      },
    },
    remarkImageOptions: false,
    remarkRehypeOptions: { allowDangerousHtml: true },
    rehypePlugins: /* unchanged from today */,
    /* every other option unchanged from today */
  };
}

/** The runtime pipeline: conditional content resolves in the browser. */
export const coderMdxOptions: DefaultMDXOptions = createCoderMdxOptions();
```

Keep every existing comment that explains an option; only the two blocks above change.
Export `createCoderMdxOptions` and `DEFAULT_PREMIUM_CALLOUT` from the `mdx-config` subpath only (which already exports `coderMdxOptions`); the package barrel stays plugin-only, as its README states.

- [ ] **Step 6: Write the config and e2e tests**

Append to `mdx-config.test.ts`:

```ts
import { STATIC_DOCS_RENDER_CONTEXT } from "@coder/docs-config";
import { createCoderMdxOptions } from "./mdx-config.js";

test("createCoderMdxOptions threads the static context into the conditional-content plugin", () => {
  const options = createCoderMdxOptions({ renderContext: STATIC_DOCS_RENDER_CONTEXT });
  const plugins = (options.remarkPlugins as (v: unknown[]) => unknown[])([]);
  const first = plugins[0] as [unknown, { context?: unknown }];
  assert.equal(first[1]?.context, STATIC_DOCS_RENDER_CONTEXT);
  const runtime = (coderMdxOptions.remarkPlugins as (v: unknown[]) => unknown[])([])[0] as [unknown, { context?: unknown }];
  assert.equal(runtime[1]?.context, undefined);
});
```

In `mdx-config.e2e.test.ts`, make `compileMdFile`/`renderMd` accept options and frontmatter: `compileMdFile(md, { options = coderMdxOptions, frontmatter = {} } = {})` passing `processor.process({ value: md, path: "e2e.md", data: { frontmatter } })`, add `"Premium", "PremiumCallout", "PremiumNote", "Experimental", "ExperimentalNote"` to the stub component list (remove `"Gate"`), and add:

```ts
test("static compile of the fixture page keeps the premium body, labels it, and emits no runtime component", async () => {
  const md = '<div data-cond="premium">\n\nPremium body.\n\n</div>\n\nPublic body.\n';
  const rendered = await renderMd(md, { options: createCoderMdxOptions({ renderContext: STATIC_DOCS_RENDER_CONTEXT }) });
  assert.equal(findAll(rendered, "PremiumNote").length, 1);
  assert.equal(findAll(rendered, "Premium").length, 0);
  assert.match(collectText(rendered), /Premium body\./);
  assert.match(collectText(findAll(rendered, "PremiumCallout")[0]), /Requires a Coder Premium license/);
});

test("premium_callout frontmatter replaces the default callout through the real pipeline", async () => {
  const md = '<div data-cond="premium">\n\nBody.\n\n</div>\n';
  const rendered = await renderMd(md, {
    options: createCoderMdxOptions({ renderContext: STATIC_DOCS_RENDER_CONTEXT }),
    frontmatter: { premium_callout: "Custom <em>note</em> with [a link](https://coder.com/pricing)." },
  });
  const callout = findAll(rendered, "PremiumCallout")[0];
  assert.match(collectText(callout), /Custom note with a link/);
  assert.equal(findAll(callout, "em").length, 1);
});

test("the runtime compile emits Experimental with the page's display name and excludes it from structuredData", async () => {
  const md = '<div data-feature="mcp-server-http">\n\nFlag body.\n\n</div>\n\nPublic.\n';
  const file = await compileMdFile(md, { frontmatter: { experiments: { "mcp-server-http": "MCP HTTP Server" } } });
  assert.match(String(file), /displayName: "MCP HTTP Server"/);
  const structured = JSON.stringify((file.data as { frontmatter?: unknown; structuredData?: unknown }).structuredData ?? "");
  assert.doesNotMatch(structured, /Flag body/);
  assert.match(structured, /Public/);
});
```

(`collectText` is the existing all-text helper in that file.)

- [ ] **Step 7: Run the package suite, lint, and build**

Run: `pnpm --filter @coder/docs-transforms test && pnpm --filter @coder/docs-transforms lint && pnpm --filter @coder/docs-transforms build`
Expected: PASS and clean.
If the e2e frontmatter test fails because `file.data.frontmatter` is not populated for `format: "md"`, the pipeline is not receiving frontmatter the way this plan assumes; stop and report DONE_WITH_CONCERNS with the compiled output, since Task 5's sync design depends on it.

- [ ] **Step 8: Update the README**

In `packages/docs-transforms/README.md`, replace the paragraph that describes `Gate`/fail-closed gating with:

```markdown
Conditional-content markers compile to annotations, not gates.
`<div data-cond="premium">` always renders; with a static context (`createCoderMdxOptions({ renderContext })`) it becomes a `PremiumNote` carrying a `PremiumCallout` unless the license is premium, and without one it becomes the runtime `Premium` component.
`<div data-feature="<flag>">` becomes an `ExperimentalNote` (static) or the runtime `Experimental` component, which hides the block only when a fetched context does not enable the flag.
A page sets its own callout text with `premium_callout` frontmatter (Markdown); the sync writes the display names of the flags a page uses into its `experiments` frontmatter.
```

- [ ] **Step 9: Commit**

```sh
git add packages/docs-transforms/src packages/docs-transforms/README.md
git commit -m "feat(docs-transforms): compile conditional content as annotations

Assisted-by: AI"
```

---

### Task 4: Annotation components in `@coder/docs-ui`

**Files:**
- Create: `packages/docs-ui/src/annotations.tsx`
- Create: `packages/docs-ui/src/annotations.test.tsx`
- Modify: `packages/docs-ui/src/docs-context.tsx`
- Rename: `packages/docs-ui/src/gate.test.tsx` → `packages/docs-ui/src/docs-context.test.tsx` (and rewrite)
- Modify: `packages/docs-ui/src/mdx.tsx`, `packages/docs-ui/src/index.ts`, `packages/docs-ui/README.md`
- Modify: `packages/docs-next/src/provider.test.tsx` (it imported `Gate`; retarget to `Premium`/`Experimental`) and `packages/docs-next/src/search.e2e.test.ts` (the index now carries premium bodies but not callouts or, under the runtime pipeline, experimental bodies)

**Interfaces:**
- Consumes: the component names and attributes emitted by Task 3.
- Produces: `PremiumNote({ children })`, `PremiumCallout({ children })`, `ExperimentalNote({ flag, displayName, children })`, `Premium({ children })`, `Experimental({ flag, displayName, children })`, `Var` unchanged; `Gate` removed.

- [ ] **Step 1: Write the failing tests**

Create `packages/docs-ui/src/annotations.test.tsx`:

```tsx
import assert from "node:assert/strict";
import test from "node:test";
import { renderToString } from "react-dom/server";
import { ExperimentalNote, PremiumCallout, PremiumNote } from "./annotations.js";

test("PremiumNote renders the label, the callout, and the body", () => {
  const html = renderToString(
    <PremiumNote>
      <PremiumCallout>
        <p>Needs a license.</p>
      </PremiumCallout>
      <p>Body.</p>
    </PremiumNote>,
  );
  assert.match(html, /data-annotation="premium"/);
  assert.match(html, /Premium</);
  assert.match(html, /Needs a license\./);
  assert.match(html, /Body\./);
});

test("ExperimentalNote names the flag and links to the feature-stages page", () => {
  const html = renderToString(
    <ExperimentalNote flag="mcp-server-http" displayName="MCP HTTP Server">
      <p>Body.</p>
    </ExperimentalNote>,
  );
  assert.match(html, /data-annotation="experimental"/);
  assert.match(html, /Experimental: MCP HTTP Server/);
  assert.match(html, /<code[^>]*>mcp-server-http<\/code>/);
  assert.match(html, /href="\/install\/releases\/feature-stages"/);
});
```

Rewrite `gate.test.tsx` as `docs-context.test.tsx`, keeping its jsdom setup, `premium` context, and `render` helper, and replacing the `Gate` tests with:

```tsx
import { Experimental, Premium, Var } from "./docs-context.js";

test("Premium shows the callout for an unresolved or oss context and hides it for premium", async () => {
  const block = (
    <Premium>
      <PremiumCallout>
        <p>Callout.</p>
      </PremiumCallout>
      <p>Body.</p>
    </Premium>
  );
  await render(undefined, block);
  assert.match(container.innerHTML, /Callout\./);
  assert.match(container.innerHTML, /Body\./);
  await render({ license: "oss", features: {}, vars: {} }, block);
  assert.match(container.innerHTML, /Callout\./);
  await render(premium, block);
  assert.doesNotMatch(container.innerHTML, /Callout\./);
  assert.match(container.innerHTML, /Body\./);
});

test("Experimental renders labelled when the flag is on and nothing when off or unresolved", async () => {
  const on = (
    <Experimental flag="workspace-proxies" displayName="Workspace Proxies">
      <p>Flag body.</p>
    </Experimental>
  );
  await render(premium, on);
  assert.match(container.innerHTML, /Experimental: Workspace Proxies/);
  assert.match(container.innerHTML, /Flag body\./);
  await render(
    premium,
    <Experimental flag="off" displayName="Off">
      <p>Hidden.</p>
    </Experimental>,
  );
  assert.doesNotMatch(container.innerHTML, /Hidden\./);
  await render(undefined, on);
  assert.doesNotMatch(container.innerHTML, /Flag body\./);
});

test("Experimental never reads prototype-chain flags", async () => {
  await render(
    premium,
    <Experimental flag="__proto__" displayName="Proto">
      <p>Never.</p>
    </Experimental>,
  );
  assert.doesNotMatch(container.innerHTML, /Never\./);
});
```

Keep the existing `Var` tests and the fetched-context (`{ fetch }`) tests, retargeting any that used `Gate` to `Premium` (for the fetched premium context the callout disappears once the fetch resolves; before it resolves the callout is present).

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @coder/docs-ui test`
Expected: FAIL (`annotations.js` missing; `Premium`/`Experimental` not exported).

- [ ] **Step 3: Implement the components**

Create `packages/docs-ui/src/annotations.tsx`:

```tsx
import { Callout } from "fumadocs-ui/components/callout";
import type { ReactNode } from "react";

/**
 * Presentational wrappers for conditional content. They carry no context and
 * no logic: the compile step (static surfaces) or the runtime `Premium` /
 * `Experimental` components decide whether and how to render them.
 */

/** A premium block for a reader without a premium license: label plus body. */
export function PremiumNote({ children }: { children?: ReactNode }) {
  return (
    <section data-annotation="premium" className="docs-annotation docs-annotation-premium">
      <span className="docs-annotation-label">Premium</span>
      {children}
    </section>
  );
}

/** The callout inside a PremiumNote/Premium; its children are the page's callout Markdown. */
export function PremiumCallout({ children }: { children?: ReactNode }) {
  return (
    <Callout type="info" title="Premium feature">
      {children}
    </Callout>
  );
}

/** An experimental block: label naming the flag, then the body. */
export function ExperimentalNote({
  flag,
  displayName,
  children,
}: {
  flag: string;
  displayName: string;
  children?: ReactNode;
}) {
  return (
    <section data-annotation="experimental" className="docs-annotation docs-annotation-experimental">
      <Callout type="warn" title={`Experimental: ${displayName}`}>
        This feature is behind the <code>{flag}</code> experiment flag and is not enabled by
        default. See <a href="/install/releases/feature-stages">feature stages</a> for how to
        enable it.
      </Callout>
      {children}
    </section>
  );
}
```

In `docs-context.tsx`, delete `Gate` and add:

```tsx
import { isValidElement } from "react";
import { ExperimentalNote, PremiumCallout, PremiumNote } from "./annotations.js";

/**
 * Runtime premium annotation for the in-product docs. The body always renders.
 * The first child is the `PremiumCallout` the compile step emitted; it is
 * shown for an unresolved or non-premium context and dropped once the fetched
 * context reports a premium license. The context is the deployment's own
 * entitlements, so the callout cannot be removed without the license.
 */
export function Premium({ children }: { children?: ReactNode }) {
  const ctx = useDocsRenderContext();
  const items = Array.isArray(children) ? children : [children];
  // The callout is recognised by type wherever it appears, so a body is never
  // mistaken for it and never dropped; the compiler emits it first, but a
  // hand-authored page need not.
  const callouts = items.filter((child) => isValidElement(child) && child.type === PremiumCallout);
  const body = items.filter((child) => !(isValidElement(child) && child.type === PremiumCallout));
  if (ctx?.license === "premium") return <>{body}</>;
  return (
    <PremiumNote>
      {callouts}
      {body}
    </PremiumNote>
  );
}

/**
 * Runtime experimental annotation for the in-product docs: renders the
 * labelled block only when the fetched context enables `flag`. Unresolved,
 * failed, or disabled all render nothing, so a reader never sees an
 * experiment the deployment does not have.
 */
export function Experimental({
  flag,
  displayName,
  children,
}: {
  flag: string;
  displayName: string;
  children?: ReactNode;
}) {
  const ctx = useDocsRenderContext();
  if (!ctx || ctx.features === undefined) return null;
  const enabled = Object.hasOwn(ctx.features, flag) && ctx.features[flag] === true;
  if (!enabled) return null;
  return (
    <ExperimentalNote flag={flag} displayName={displayName}>
      {children}
    </ExperimentalNote>
  );
}
```

Update the provider's doc comment to describe the unresolved state as "Premium blocks labelled, Experimental blocks hidden".

In `mdx.tsx`, replace `import { Gate, Var }` with `import { Experimental, Premium, Var } from "./docs-context.js"; import { ExperimentalNote, PremiumCallout, PremiumNote } from "./annotations.js";` and register `Premium, PremiumCallout, PremiumNote, Experimental, ExperimentalNote, Var` in the map (removing `Gate`).
In `index.ts`, export the five new components and remove `Gate`.
In `packages/docs-ui/README.md`, replace the `Gate` description with one sentence per component.

Add to `packages/docs-theme/src/index.css`, next to the existing gating rule, minimal styling so the label reads as a badge:

```css
.docs-annotation-label {
  display: inline-block;
  margin-bottom: 0.5rem;
  border-radius: 0.25rem;
  padding: 0.1rem 0.5rem;
  font-size: 0.75rem;
  font-weight: 600;
  text-transform: uppercase;
  background: var(--color-fd-accent);
  color: var(--color-fd-accent-foreground);
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter @coder/docs-ui test && pnpm --filter @coder/docs-ui lint && pnpm --filter @coder/docs-ui build && pnpm --filter @coder/docs-theme lint`
Expected: PASS and clean; `mdx.test.tsx` still passes (update any assertion that listed `Gate` in the component map to the new names).

- [ ] **Step 5: Commit**

```sh
git add packages/docs-ui packages/docs-theme/src/index.css
git commit -m "feat(docs-ui): Premium and Experimental annotation components replace Gate

Assisted-by: AI"
```

---

### Task 5: Sync support: `premium_callout`, per-page experiment names, flag validation

**Files:**
- Modify: `packages/docs-transforms/src/transform.ts` (`parseFrontmatter`, `extractTitle`)
- Modify: `packages/docs-transforms/src/transform.test.ts`
- Modify: `packages/docs-transforms/src/conditional-markers.ts` (export the flags a page uses)
- Modify: `packages/docs-build/src/sync.ts`
- Modify: `packages/docs-build/src/sync.test.ts`
- Modify: `packages/docs-build/README.md`

**Interfaces:**
- Consumes: `DocSource.experiments` (Task 2), `experimentDisplayName` (Task 1), `GATE_OPEN` from the plugin.
- Produces: output-page frontmatter gains `premium_callout: <yaml string>` when the source page set it, and `experiments: {"<flag>": "<display name>"}` listing every `data-feature` flag on the page; new `SyncIssues.unknownExperiments: { source; line; flag }[]` (strict) and `SyncIssues.invalidPremiumCallout: { source; reason }[]` (strict); `SyncResult.experimentsValidated: boolean`; `findFeatureFlags(content): { flag: string; line: number }[]` in `conditional-markers.ts`.

- [ ] **Step 1: Write the failing tests**

In `packages/docs-transforms/src/transform.test.ts` add:

```ts
test("parseFrontmatter returns premium_callout when set", () => {
  const fm = parseFrontmatter("---\ntitle: T\npremium_callout: Needs **Premium**.\n---\nBody\n");
  assert.equal(fm.premiumCallout, "Needs **Premium**.");
  assert.equal(parseFrontmatter("---\ntitle: T\n---\nBody\n").premiumCallout, null);
});
```

In `packages/docs-transforms/src/conditional-markers.test.ts` add:

```ts
import { findFeatureFlags } from "./conditional-markers.js";

test("findFeatureFlags lists each data-feature opener with its line, once per flag per line", () => {
  const md = '# T\n\n<div data-feature="alpha">\n\nA\n\n</div>\n\n<div data-feature="beta">\n\nB\n\n</div>\n\n`<div data-feature="in-code">`\n';
  assert.deepEqual(findFeatureFlags(md), [
    { flag: "alpha", line: 3 },
    { flag: "beta", line: 9 },
  ]);
});
```

In `packages/docs-build/src/sync.test.ts`, following the file's existing fixture helpers (a temp `DocSource` with `files`, `manifest`, `images`), add:

```ts
test("sync passes premium_callout through and lists the page's experiments in frontmatter", async () => {
  const source = fixtureSource({
    "index.md": '---\ntitle: Home\npremium_callout: Needs **Premium**.\n---\n\n<div data-cond="premium">\n\nP\n\n</div>\n\n<div data-feature="alpha">\n\nA\n\n</div>\n',
    experiments: [{ id: "alpha", displayName: "Alpha Flag", description: "", safe: true }],
  });
  const result = await syncDocSource(source, { contentDir, publicDir });
  const out = await readFile(path.join(contentDir, "index.md"), "utf8");
  assert.match(out, /^premium_callout: "Needs \*\*Premium\*\*\."$/m);
  assert.match(out, /^experiments: \{"alpha":"Alpha Flag"\}$/m);
  assert.equal(result.experimentsValidated, true);
});

test("sync fails strictly on a data-feature flag the version does not know", async () => {
  const source = fixtureSource({
    "index.md": '# Home\n\n<div data-feature="nope">\n\nA\n\n</div>\n',
    experiments: [],
  });
  await assert.rejects(() => syncDocSource(source, { contentDir, publicDir }), /nope.*index\.md:3|index\.md:3.*nope/s);
});

test("sync skips flag validation with a warning when the version has no experiments.json", async () => {
  const source = fixtureSource({ "index.md": '# Home\n\n<div data-feature="anything">\n\nA\n\n</div>\n' });
  const warnings: string[] = [];
  const original = console.warn;
  console.warn = (message: string) => warnings.push(String(message));
  try {
    const result = await syncDocSource(source, { contentDir, publicDir });
    assert.equal(result.experimentsValidated, false);
    assert.ok(warnings.some((w) => /experiments\.json/.test(w)));
  } finally {
    console.warn = original;
  }
});

test("sync rejects an empty or oversized premium_callout, naming the file", async () => {
  const long = "x".repeat(1001);
  const source = fixtureSource({ "index.md": `---\ntitle: Home\npremium_callout: ${long}\n---\n\nBody\n` });
  await assert.rejects(() => syncDocSource(source, { contentDir, publicDir }), /premium_callout.*index\.md|index\.md.*premium_callout/s);
});
```

If the test file has no `fixtureSource` helper, add one that builds a `DocSource` from a `{ [relPath]: content }` map plus a manifest listing every page, an empty `images` array, and an optional `experiments` array.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @coder/docs-transforms test -- --test-name-pattern="premium_callout|findFeatureFlags" ; pnpm --filter @coder/docs-build test`
Expected: FAIL (`premiumCallout` undefined, `findFeatureFlags` missing, no `experiments:` line, no rejection).

- [ ] **Step 3: Implement**

`transform.ts`: `parseFrontmatter` returns `premiumCallout: pick(obj.premium_callout)` (type `string | null`); `extractTitle` returns it as `premiumCallout` alongside `description`.

`conditional-markers.ts`: add

```ts
/**
 * Every `data-feature` opener in the page with its 1-based line, in document
 * order, deduplicated per flag and line. Markers in code are never visited
 * (they are `code`/`inlineCode` nodes), matching the defect scan.
 */
export function findFeatureFlags(content: string): { flag: string; line: number }[] {
  const tree = fromMarkdown(content) as unknown as MdastNode;
  const flags: { flag: string; line: number }[] = [];
  const visit = (nodes: MdastNode[]): void => {
    for (const node of nodes) {
      if (node.children) visit(node.children);
      if (!isHtml(node)) continue;
      for (const scanned of scanTags(node.value).tags) {
        const text = node.value.slice(scanned.index, scanned.end);
        const gate = GATE_TAG.exec(text);
        if (gate && (gate[1] as string).toLowerCase() === "feature") {
          flags.push({ flag: gate[2] as string, line: lineOf(node, scanned.index) });
        }
      }
    }
  };
  if (tree.children) visit(tree.children);
  return flags;
}
```

`sync.ts`:

1.
   Add the two issue arrays to `SyncIssues` (and to its initializer, `hasIssues`, and the `DocSyncError` message formatting, phrased: `N experimental-content marker(s) name a flag this version does not define (see docs/experiments.json):` and `N page(s) with an invalid premium_callout (Markdown, non-empty, at most 1000 characters):`).
2.
   Add `experimentsValidated: boolean` to `SyncResult`.
3.
   In pass 3, per page, after the marker-defect scan:

```ts
    // Flags a page names must exist for this version, or the in-product
    // Experimental component would hide the section forever. Validation needs
    // the version's list; a ref that predates experiments.json is synced with
    // one warning instead of failing every historical version.
    const pageFlags = findFeatureFlags(scanned.content);
    for (const { flag, line } of pageFlags) {
      if (knownFlags && !knownFlags.has(flag)) {
        issues.unknownExperiments.push({ source: rel, line, flag });
      }
    }
    const experimentNames = Object.fromEntries(
      [...new Set(pageFlags.map((f) => f.flag))].map((flag) => [
        flag,
        experimentDisplayName(source.experiments ?? [], flag),
      ]),
    );

    const premiumCallout = extracted.premiumCallout;
    if (premiumCallout !== null && (premiumCallout.trim() === "" || premiumCallout.length > MAX_PREMIUM_CALLOUT_CHARS)) {
      issues.invalidPremiumCallout.push({
        source: rel,
        reason: `premium_callout must be non-empty Markdown of at most ${MAX_PREMIUM_CALLOUT_CHARS} characters`,
      });
    }
```

with `const MAX_PREMIUM_CALLOUT_CHARS = 1000;`, `const knownFlags = source.experiments ? new Set(source.experiments.map((e) => e.id)) : undefined;` computed once before the loop, and, once before the loop when `knownFlags === undefined`: `console.warn("[sync] this version has no docs/experiments.json; data-feature flags are not validated");`.

4.
   When assembling the output frontmatter:

```ts
    const fm = [`title: ${yamlString(title)}`];
    if (description) fm.push(`description: ${yamlString(description)}`);
    if (premiumCallout !== null) fm.push(`premium_callout: ${yamlString(premiumCallout)}`);
    if (Object.keys(experimentNames).length > 0) fm.push(`experiments: ${JSON.stringify(experimentNames)}`);
```

(`yamlString` is `JSON.stringify`, which is valid YAML for a string; the JSON object is valid YAML flow mapping.)

5.
   Return `experimentsValidated: knownFlags !== undefined` in the result.

`packages/docs-build/README.md`: add one sentence per behaviour (pass-through of `premium_callout`, the `experiments` frontmatter, strict flag validation, the no-file warning).

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter @coder/docs-transforms test && pnpm --filter @coder/docs-transforms build && pnpm --filter @coder/docs-build test && pnpm --filter @coder/docs-build lint && pnpm --filter @coder/docs-build build`
Expected: PASS and clean.

- [ ] **Step 5: Commit**

```sh
git add packages/docs-transforms/src packages/docs-build/src packages/docs-build/README.md
git commit -m "feat(docs-build): premium_callout pass-through, per-page experiment names, flag validation

Assisted-by: AI"
```

---

### Task 6: Static apps compile against the static context; fixtures and e2e

**Files:**
- Modify: `apps/docs/source.config.ts`, `apps/offlinedocs/source.config.ts`
- Modify: `apps/docs/fixtures/docs/admin/users.md`, `apps/offlinedocs/fixtures/docs/admin/users.md`
- Create: `apps/docs/fixtures/docs/experiments.json`, `apps/offlinedocs/fixtures/docs/experiments.json`
- Modify: `apps/docs/scripts/stitch-parity.e2e.mjs`
- Modify: `apps/offlinedocs/README.md`

**Interfaces:**
- Consumes: `createCoderMdxOptions`, `STATIC_DOCS_RENDER_CONTEXT`.

- [ ] **Step 1: Point both apps at the static pipeline**

In both `source.config.ts` files replace the `coderMdxOptions` import and usage with:

```ts
import { STATIC_DOCS_RENDER_CONTEXT } from "@coder/docs-config";
import { createCoderMdxOptions } from "@coder/docs-transforms/mdx-config";
// ...
export default defineConfig({
  // A static export has no deployment to ask, so premium and experimental
  // blocks are resolved here: every block renders, labelled for an OSS reader.
  mdxOptions: createCoderMdxOptions({ renderContext: STATIC_DOCS_RENDER_CONTEXT }),
});
```

Add `@coder/docs-config` to each app's `dependencies` if it is not already there (`apps/offlinedocs/package.json` lists it; check `apps/docs/package.json`).

- [ ] **Step 2: Extend the fixtures**

Replace both `fixtures/docs/admin/users.md` with:

```markdown
---
title: Managing users
premium_callout: User management at scale needs a **Premium** license; see [pricing](https://coder.com/pricing).
---

<div data-cond="premium">

Premium-gated body: renders on every surface, labelled for OSS readers.

</div>

<div data-feature="fixture-flag">

Experimental body: renders labelled on static surfaces.

</div>

A table:

| Column | Value |
| ------ | ----- |
| a      | 1     |
```

Create both `fixtures/docs/experiments.json`:

```json
{
  "schemaVersion": 1,
  "experiments": [
    {
      "id": "fixture-flag",
      "displayName": "Fixture Flag",
      "description": "Exists so the fixture exercises experimental content.",
      "safe": true
    }
  ]
}
```

- [ ] **Step 3: Add the output assertions to the parity e2e**

In `apps/docs/scripts/stitch-parity.e2e.mjs`, inside the existing test after the stitched build is verified, add:

```js
    // Annotation contract: premium and experimental fixture bodies ship on the
    // public surface, labelled, and no raw marker attribute survives compile.
    const usersHtml = await readFile(path.join(outDir, "admin", "users", "index.html"), "utf8");
    assert.match(usersHtml, /Premium-gated body/);
    assert.match(usersHtml, /data-annotation="premium"/);
    assert.match(usersHtml, /needs a <strong>Premium<\/strong> license/);
    assert.match(usersHtml, /Experimental: Fixture Flag/);
    assert.match(usersHtml, /Experimental body/);
    for (const file of (await listFiles(outDir)).filter((f) => f.endsWith(".html"))) {
      const html = await readFile(path.join(outDir, file), "utf8");
      assert.doesNotMatch(html, /data-(cond|feature)=/, `${file} still carries a raw marker`);
    }
```

Both apps export pages as `<route>/index.html` today; if that changes, use the path `listFiles(outDir)` reports.

- [ ] **Step 4: Build and run**

Run from the repository root: `pnpm build && pnpm --filter @coder/docs-site test:e2e && pnpm --filter @coder/offlinedocs test`
Expected: both apps build against the fixture (the sync prints no `experiments.json` warning, since the fixture now has one); the parity e2e passes with the new assertions.
Then grep the offline export: `grep -c 'data-annotation="premium"' apps/offlinedocs/out/admin/users/index.html` prints `1`.

- [ ] **Step 5: Update the offlinedocs README**

Replace the "Conditional content" section with:

```markdown
## Conditional content

The export compiles against the static render context: an OSS reader who sees every premium block with a Premium label and callout, and every experimental block with an Experimental label.
Nothing is hidden in the offline docs; only the in-product docs hide an experiment whose flag the deployment has not enabled.
A page replaces the default Premium callout with `premium_callout` frontmatter (Markdown), and the sync validates `data-feature` flags against the corpus's `experiments.json` when that version has one.
```

- [ ] **Step 6: Commit**

```sh
git add apps/docs/source.config.ts apps/offlinedocs/source.config.ts apps/docs/fixtures apps/offlinedocs/fixtures apps/docs/scripts/stitch-parity.e2e.mjs apps/offlinedocs/README.md apps/docs/package.json
git commit -m "feat(apps): compile the static surfaces against the static render context

Assisted-by: AI"
```

---

### Task 7: Rewrite the recorded contract

**Files:**
- Modify: `ARCHITECTURE.md` ("Context delivery", "Authoring convention")
- Modify: `packages/docs-theme/src/index.css` (comment above the gating rule)
- Modify: `packages/docs-transforms/src/mdx-plugins/rehype-sanitize-coder-docs.ts` (comments at the lines that say gated text "still ships" as a caveat)

- [ ] **Step 1: Rewrite the two ARCHITECTURE.md sections**

Replace the "Context delivery" section body with:

```markdown
Pages carry deployment context (license tier, enabled experiments, deployment values) to decide how conditional content is framed, not whether it exists.
The contract is a `DocsRenderContext` type in `@coder/docs-config`, plus a `StaticDocsRenderContext` whose `features` may be `"all"`.
The public site and the offline export compile against `STATIC_DOCS_RENDER_CONTEXT` (oss, all experiments shown), so every premium block renders with a Premium label and callout and every experimental block renders with an Experimental label, and no runtime context is needed.
The in-product target fetches its context from coderd's entitlements and experiments APIs through the dashboard's authenticated session; nothing in the embed overrides it, so the premium presentation cannot be produced without a premium license.
Until a fetched context resolves and validates, premium blocks render labelled and experimental blocks render nothing.
A context is validated and frozen on arrival.
```

Replace the "Authoring convention" section body's last two sentences ("A theme rule hides…" and "Gating governs display…") with:

```markdown
A theme rule hides raw markers in stale renderers that predate the plugin, and the sync fails the build on a marker the plugin would not rewrite, naming the file and line.
A page overrides the Premium callout text with `premium_callout` frontmatter (Markdown); the sync validates every `data-feature` flag against the version's `docs/experiments.json`, generated in coder/coder from the experiments the code defines.
Premium and experimental content is public documentation; only the in-product docs hide an experimental block, and only when the deployment has not enabled its flag.
```

- [ ] **Step 2: Update the comments**

In `index.css`, the comment above `[data-cond], [data-feature]` should say the rule matches only markers the pipeline did not rewrite (unchanged meaning, but remove any "fail-closed gating" wording).
In `rehype-sanitize-coder-docs.ts`, rewrite the comment near the `data-cond`/`data-feature` attribute admission so it says the attributes are kept for the theme's stale-marker rule, and drop the sentence that presents delivery of gated text as a caveat.

- [ ] **Step 3: Verify and commit**

Run: `pnpm lint && pnpm typecheck && pnpm test`
Expected: clean.

```sh
git add ARCHITECTURE.md packages/docs-theme/src/index.css packages/docs-transforms/src/mdx-plugins/rehype-sanitize-coder-docs.ts
git commit -m "docs: record the annotation contract for conditional content

Assisted-by: AI"
```

---

## Self-review

- Spec coverage: decision (Tasks 3, 4); render context per surface incl.
  `features: "all"` static-only and the unresolved state (Tasks 1, 4, 6); no spoofing (Task 4 components read only the provider; Task 7 records it); authoring and compile incl.
  `PremiumNote`/`ExperimentalNote`/runtime components, callout constants, display name and link (Tasks 3, 4); per-page `premium_callout` with Markdown/HTML through the same pipeline and validation (Tasks 3, 5); experiments list read, flag validation, warning without the file, display name fallback (Tasks 1, 2, 5); search index rules (Task 3); migration (Gate removed, Task 4); ARCHITECTURE and comment rewrites (Task 7); testing list (each task's tests plus the parity e2e in Task 6).
  The coder/coder deliverables are the separate PR already open.
- Placeholder scan: the only elided block is Task 3 Step 5's "unchanged from today" for the rehype options and remaining fields, which the implementer copies verbatim from the existing `coderMdxOptions` object into the factory.
- Type consistency: `StaticDocsRenderContext`, `STATIC_DOCS_RENDER_CONTEXT`, `parseStaticDocsRenderContext`, `Experiment`, `parseExperiments`, `experimentDisplayName`, `createCoderMdxOptions({ renderContext })`, `DEFAULT_PREMIUM_CALLOUT`, `findFeatureFlags`, component names and attributes (`flag`, `displayName`), frontmatter keys `premium_callout` and `experiments`, and `SyncResult.experimentsValidated` are spelled identically across tasks.
