# @coder/docs-transforms

The pure logic behind the Coder docs sync: the part that turns the `docs/` corpus and its `manifest.json` into a Fumadocs content tree, plus the remark/rehype plugins that reshape the parsed content.

- `transform` holds the pure string transforms.
  A single fence- and blockquote-aware line scanner backs every prose pass, so link rewriting, comment stripping, and the `.mdx`-forward escapes all skip fenced and inline code.
  It also extracts frontmatter and the page title and rewrites inter-doc links and images.
  `stripDoctoc` blanks a doctoc-generated table of contents line for line before the title is extracted, since the docs site renders its own; it keeps a heading that doctoc's `--title` put inside the block, unless the page repeats that heading after the block.
- `routes` maps docs-relative Markdown paths plus the manifest into output routes, an ordering model, and per-directory `meta.json` page lists.
  It surfaces slug collisions and unbacked manifest routes for the caller to fail on rather than silently dropping or misordering a page.
- `mdx-plugins` holds the remark/rehype plugins: GitHub callouts, `<details>` accordions, Coder tab blocks, Coder cards blocks, and conditional-content gates.
- `conditional-markers` is the build-time validator for the conditional-content markers.
  It parses a page into the same mdast the rewrite plugin walks and judges every marker with the plugin's own exported grammar and gate-termination walk, so the validator and the rewrite cannot disagree about what is a marker or whether a gate is closed.
  Its sibling `findFeatureFlags` lists the `data-feature` flags a page actually gates on, one entry per flag per line, so the sync can validate them against a version's `docs/experiments.json` and write their display names into the page's `experiments` frontmatter.
  It counts only an opener that begins its own raw HTML node, the same position the rewrite itself requires, so a tag the pipeline would never turn into a gate is never counted as one of the page's flags either.
- `mdx-plugins/html-delimiters` is the one home of the raw-HTML tag tokenizer: the `<div>` delimiter arithmetic the tabs and gate plugins split blocks with, the tag scan the marker validator uses, and the raw-text element vocabulary and quote-aware tag terminator that `transform`'s line-oriented structural scan shares.
  Tokenizer behavior is added there, never beside a consumer; two copies have disagreed before, and each disagreement was a real defect.

Everything here is pure and side-effect-free (no filesystem or network access), so the behavior can be pinned by unit tests without running the full sync.

## `coderMdxOptions` (`@coder/docs-transforms/mdx-config`)

The `mdx-config` subpath is an opt-in export that composes the plugins above into the full `fumadocs-mdx` pipeline the Coder docs corpus needs, so a consumer's `source.config.ts` only has to spread it into `defineConfig`:

```tsx
import { STATIC_DOCS_RENDER_CONTEXT } from "@coder/docs-config";
import { coderPageSchema, createCoderMdxOptions } from "@coder/docs-transforms/mdx-config";
import { replaceSource } from "fumadocs-core/mdx-plugins/stringifier";
import { defineConfig, defineDocs } from "fumadocs-mdx/config";

export const docs = defineDocs({ dir: "content/docs", docs: { schema: coderPageSchema } });
export default defineConfig({
  mdxOptions: createCoderMdxOptions({
    renderContext: STATIC_DOCS_RENDER_CONTEXT,
    basePath: process.env.DOCS_BASE_PATH,
    replaceSource,
  }),
});
```

`docs.schema` must be `coderPageSchema`, not fumadocs' default `pageSchema`.
Fumadocs validates every page's frontmatter against that schema before any remark plugin sees it, and a zod object schema silently drops keys it does not declare.
`premium_callout` and `experiments` are the sync's frontmatter (see `@coder/docs-build`'s sync), so without `coderPageSchema` they never reach `remarkConditionalContent`: every Premium block would silently fall back to the default callout copy and every Experimental label would silently show the raw flag id instead of its display name.
`coderPageSchema` is `pageSchema` (from `fumadocs-core/source/schema`) extended with those two optional fields plus `source_url`, `source_path`, and `toc_depth`; it validates the string fields only loosely (the sync's own validation, which can name the offending file, is the strict check).
`toc_depth` is the exception: it must be an integer from 2 to 6, the deepest heading level the rendered page's "On this page" list shows (the default is 3, h2 and h3), and any other value fails the page's frontmatter validation the way a wrong `title` type does, because the page factory uses it arithmetically and has no safe fallback for a bad one.

`createCoderMdxOptions({ renderContext, linkPrefix })` builds the pipeline; a static surface (the public site, the offline export) passes `renderContext: STATIC_DOCS_RENDER_CONTEXT` (from `@coder/docs-config`) so conditional content resolves at compile time, and the in-product build omits it so conditional content resolves in the browser instead.
`linkPrefix` is the root-absolute prefix for the two links the pipeline itself injects (the licensing link in the default premium callout and the feature-stages link on an experimental block).
Every corpus link is prefixed at sync time; these two are added afterwards, so a multi-version site has to pass the same prefix here or an archived version's annotations send the reader to the mainline docs.
It defaults to `""` — correct for a surface served at the origin root — and must otherwise start with `"/"` with no trailing slash (anything else throws at config load).
A multi-version host sets it per version, which means per collection: `defineDocs({ docs: { mdxOptions: applyMdxPreset(createCoderMdxOptions({ renderContext, linkPrefix })) } })`, since `defineConfig`'s `mdxOptions` is global.
`imageSizes` maps a local image's served path (`/images/x.png`) to its intrinsic `{ width, height }`, as `syncDocSource` reports it in `SyncResult.imageSizes`.
Each listed `<img>` gets the `width` and `height` it lacks, so the page reserves the image's box before it loads instead of shifting the text below it.
`replaceSource` is the `replaceSource` export of `fumadocs-core/mdx-plugins/stringifier`, imported in the app so it comes from the same fumadocs-core copy as the app's `fumadocs-mdx`.
The pipeline edits the page's Markdown twin and its search records through it: gate markers become the component tags in the twin, gate tags and callout markers leave the search records, and a runtime Experimental block's text stays out of search.
An edit made through another copy's `replaceSource` is dropped without an error, so when no `replaceSource` is passed and `fumadocs-mdx`'s default plugins come from a different fumadocs-core copy than this package's, the pipeline throws instead of building a site whose search index carries hidden text.
pnpm installs a separate copy whenever the peer dependencies differ, so always pass it.
`basePath` is the site's base path (`DOCS_BASE_PATH`, empty when served at the root, otherwise starting with `/` and without a trailing slash), which the pipeline prefixes onto every root-relative link in a page's Markdown twin; Next applies its own `basePath` to the rendered page, but the twin is taken before that.
`trailingSlash` (default `true`) is the host's Next `trailingSlash` setting: the twin's page links end in a slash when it is true and never do when it is false, so a reader of a twin follows a link without collecting a 308.
`coderMdxOptions` is the same pipeline pre-built with no `renderContext` and no `linkPrefix`, exported for a consumer that only ever needs the runtime pipeline.
Both are typed as `DefaultMDXOptions` from `fumadocs-mdx/config`, so the spread above is guaranteed assignable.
The pipeline prepends the Coder remark stack (GitHub callouts, Coder cards, Coder tabs, `<details>` accordions) and `fumadocs-core`'s `remarkSteps`, preserves raw HTML via `rehype-raw` (with MDX passthrough), disables image optimization, and sets a Shiki fallback language for the corpus's unbundled code fences.
Inline code is highlighted only when it ends in a language marker, as in `` `kubectl get pods{:sh}` ``; plain inline code stays plain.

`remarkCoderCards` renders a `<div class="cards">` block as Fumadocs `Cards`.
The block holds one unordered list, and each item is one paragraph that starts with a link.
The link text becomes the card title, the link URL becomes its `href`, and text after the link, introduced by `:`, becomes the description.
A block that does not match this shape, or an `href` that is not relative, a fragment, or `http(s)`, stays raw HTML.
The plugin runs before the tabs and accordion transforms, so a cards block inside either still converts.
Each card title renders as an `h3`, so put a cards block under an `h2` heading; under an `h3` or `h4` it breaks the heading order.
An external card gets the external-link mark and screen-reader text, as prose links do.
A card's title and description are not in the page's search records.

Every heading keeps the id the classic coder.com/docs renderer gave it, so inbound `#fragment` links still land.
`remarkClassicHeadingIds` runs before the tabs and steps transforms and slugs each heading the way rehype-slug did, with one slugger per page, taking the text through the same remark-rehype and rehype-raw stack the classic site used.
A heading that becomes a tab label passes its id to the `Tab`, which puts it on the panel, and `@coder/docs-ui` opens that tab when the URL fragment names it or anything inside it.
A combined OS label such as `Linux/macOS` gives its id to the first tab it splits into.
The other tabs get a copy of its content, and every id in a copy takes the OS as a suffix (`download-macos`), so no id repeats on the page while the first tab keeps the classic ones.
`normalizeStepHeadings` writes the classic `step-n-title` id into the synced source as an explicit `[#id]`, because the "Step N:" prefix it drops is what that id was made from.
`remarkClassicHeadingIds` honours only that form, a slug starting `step-` followed by `[step]`, and leaves any other `[#id]` as heading text, since Fumadocs' own `[#id]` syntax is off.
It counts only top-level ATX headings when numbering a repeated id, which covers every step page in the corpus.

It lives on a subpath rather than in the package barrel so the base package stays plugin-only: `fumadocs-mdx` is a peer dependency, pulled in only by consumers that run a Fumadocs MDX build.
`rehype-raw` is a runtime dependency; the `fumadocs-mdx/config` import is type-only and erased at build.

## Conditional content: gates and deployment values

A page can show a block only to deployments that qualify, and can print a deployment's own values inline.
Both are authored as plain HTML so the corpus stays valid `.md` and still renders on GitHub.

| Marker                                          | Renders                                                                                                               |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `<div data-cond="premium">…</div>`              | always; labelled `PremiumNote`/`PremiumCallout` unless the deployment's license is `premium`                          |
| `<div data-feature="workspace-proxies">…</div>` | always; labelled `ExperimentalNote` (static) or `Experimental` (runtime), hidden only in-product when the flag is off |
| `<span data-var="access_url"></span>`           | always; prints the deployment value of that name                                                                      |

`remarkConditionalContent` rewrites these into annotation components: `PremiumNote`/`PremiumCallout` and `ExperimentalNote` when compiled against a static context, `Premium` and `Experimental` when compiled for the runtime pipeline, and `Var` either way.
The runtime components read the deployment's `DocsRenderContext` at render time; the static ones are already resolved at compile time.

Write the markers exactly as above:

- One marker attribute per tag, double-quoted, with no other attributes.
- Gates are `div`s and must be closed by a matching `</div>`; deployment values are empty `span`s.
- A gate's `<div>` starts its own HTML block (blank line before it), and its `</div>` closes it at the same level: a `</div>` indented into a list item or a paragraph does not count.
- Deployment values sit inline in Markdown prose; a `span` inside a raw HTML block is left as written.
- `data-cond` accepts only `premium`; a block that applies to every deployment needs no marker.

Anything else is left as inert HTML, which the theme then hides, so a near miss removes the block from every reader.
The sync catches that: `findConditionalMarkerDefects` reports each malformed marker with its file and line, and `syncDocSource` fails the build on it in strict mode (on every version, `latest` included, like an unmapped link).
The validator parses the page into the same mdast the rewrite walks and asks the rewrite's own grammar and termination walk, so a reported defect is a marker the pipeline really would have left un-rewritten.
Markers inside code fences, indented code, or inline code are examples and ignored, so this page's own table is not a defect; prose that merely mentions the syntax (`data-cond=`) is not one either.

### Gating is not an authorization boundary

Gates decide what is **displayed**.
Gated prose is compiled into the same bundle every reader downloads, so anyone can read it out of the page source regardless of the deployment's entitlements.
Never gate a secret; gate the parts of the documentation that would only confuse or mislead a reader who cannot use them.

Conditional-content markers compile to annotations, not gates.
`<div data-cond="premium">` always renders; with a static context (`createCoderMdxOptions({ renderContext })`) it becomes a `PremiumNote` carrying a `PremiumCallout` unless the license is premium, and without one it becomes the runtime `Premium` component.
`<div data-feature="<flag>">` becomes an `ExperimentalNote` (static) or the runtime `Experimental` component, which hides the block only when a fetched context does not enable the flag.
Both carry an `href` for the feature-stages page, built from `linkPrefix`, rather than the component hardcoding one.
A page sets its own callout text with `premium_callout` frontmatter (Markdown); the sync writes the display names of the flags a page uses into its `experiments` frontmatter.

## Table of contents depth

The rendered page's "On this page" list shows h2 and h3 headings; deeper headings render in the body with their ids (a deep link to an h4 still lands) but get no entry, so a long reference page's h4s and h5s do not turn the list into a second copy of the page.
A page that needs deeper entries raises the cap with `toc_depth` frontmatter, an integer from 2 to 6 naming the deepest heading level to list (`toc_depth: 4` adds the h4s).
The sync fails on any other value and names the file.
The cap changes only the rendered list: the Markdown twins and `llms.txt` carry the page's headings as they are.

## Security: the corpus is untrusted

The `docs/` corpus comes from the public `coder/coder` repository, so any contributor's Markdown (including literal raw HTML) is untrusted input.
The same pages render as a public static export and inside the authenticated Coder dashboard, so unsanitized HTML would be stored XSS.

`coderMdxOptions` keeps raw HTML (`rehype-raw`) and then sanitizes it.
`rehypeSanitizeCoderDocs` runs immediately after the reparse, before the default plugins, applying `coderSanitizeSchema`.
That schema is GitHub's default with `<video>` added and inline `style` stripped.
The plugin removes `<script>`/`<iframe>`, event-handler attributes, and disallowed URL schemes (`javascript:`, `data:`), while preserving the MDX nodes our remark plugins and Fumadocs emit (`MDX_PASSTHROUGH_TYPES`).
`id`/`name` attributes that came from raw HTML are prefixed with `user-content-`, so an author cannot shadow a `window`/`document` global (DOM clobbering) with something like `<div id="location">`.
`rehypeProtectTrustedIds` (before `rehype-raw`) and `rehypeRestoreTrustedIds` (right after the sanitizer) keep this from touching ids fumadocs itself assigns, such as heading anchors and GFM footnote ids.
Clobber-prefixing is a fixed transform, so a raw id can land exactly on a value fumadocs already assigned (a raw `id="fn-1"` prefixes to the same id GFM gives a real footnote); `rehypeRestoreTrustedIds` re-prefixes a colliding raw id/name until it is unique, so no raw-HTML element ends up sharing an id or name with a trusted element or with a different raw bare value, and a trusted id is never changed.
It also rewrites an in-page `#fragment` link that targeted a raw id to its new (now-unique) prefixed form, but only when the bare fragment would otherwise resolve to nothing, so a colliding raw id can never hijack a link that already resolves to a heading or footnote.
Markdown heading ids are the slug of the title, or the sync's slug-shaped step id (the explicit `[#id]` syntax is off, so an author cannot choose one), and are **not** deduplicated by any of this: a heading may duplicate a generated footnote id, duplicate another heading, or emit a bare id with no `user-content-` prefix at all, since deduping a trusted id would change the anchor content already links to. The one exception is a slug that starts with `__next`, which would shadow a Next.js bootstrap global and gets the `user-content-` prefix, on a heading or on the tab panel a label heading's id moves to.
Deep links from other pages or from outside the corpus into a raw-HTML anchor are not rewritten.
Instead, `UserContentAnchors` in `@coder/docs-next`, which `DocsShell` mounts, sends a `#x` fragment that matches no element's own id and no `<a name>` to `user-content-x` in the browser, opening the tab or `<details>` it sits in first, without saving that tab as the reader's choice.
The prefix itself is `USER_CONTENT_PREFIX` from `@coder/docs-config`, which the schema's `clobberPrefix` and that component share.
Both `rehypeSanitizeCoderDocs` and `coderSanitizeSchema` are exported from the package.
Refer to the source comments for the per-attribute reasoning (`data-fd-step` and the rest).

### The invariant

Corpus content reaches a browser only through this sanitized pipeline, or as plain text.
Every render path in the engine was audited against that:

- **Page body** (`@coder/docs-next` `createDocsPage` / `createVersionedDocs`): the compiled MDX component (`page.data.body`), sanitized by the pipeline above.
- **Title, description, and TOC**: rendered as React text children and Next `Metadata`, which escape them; never as HTML.
- **Static search index** (`createDocsSearchRoute`, Fumadocs Orama): indexes Fumadocs' `structuredData` (headings and text, extracted *after* the sanitize stage), and the client renders matches as text.
- **Markdown twins and the `llms.txt` pair** (`@coder/docs-next` `createLlmsRoutes` / `createVersionedLlmsRoutes`): each page's post-rendered Markdown, served as plain text and never as HTML — `text/markdown; charset=utf-8` for a twin, served at its page's own path with `.md` appended, `text/plain; charset=utf-8` for `llms.txt` and `llms-full.txt`, both always with `X-Content-Type-Options: nosniff`, pinned by each app's `vercel.json` and by the publish index the router serves the archive from.
  These take the plain-text half of the rule, and the limit of that is worth stating plainly: the snapshot they are built from is taken in the **remark** phase, so `rehypeSanitizeCoderDocs` has not run over it and the corpus's raw HTML is carried through exactly as authored, `<script>` included.
  No browser renders it (that is what the content type and `nosniff` buy), but anything that renders these bytes as Markdown **with raw HTML enabled** — which the Copy Markdown button makes easy to reach — gets whatever the page contained.
  Sanitizing the snapshot node by node is not available: CommonMark ends an HTML block at a blank line, so the corpus's reference tables arrive as thousands of separate `<tr>`/`<td>` nodes that no HTML parser can reassemble in isolation.
  Closing this properly means taking the snapshot from the sanitized hast tree instead of the mdast tree, which changes what a twin contains; `processed-markdown.test.ts` pins the current behaviour so it cannot drift in the meantime.

There is no `dangerouslySetInnerHTML` anywhere in the engine.
The disk sync (`@coder/docs-build`) only writes `.md` and assets that re-enter this same pipeline.

### Adding a render path

Anything new that turns corpus content into HTML must either run it through `rehypeSanitizeCoderDocs` / `coderSanitizeSchema` or emit plain text.
That includes a new component, an OG-image or RSS route, and custom search-result rendering; the `llms.txt` pair and the Markdown twins take the plain-text half of that rule, which is why their content types are pinned rather than left to the host to guess.
Never hand corpus content to `dangerouslySetInnerHTML`, and keep the search index text-only.
A Content Security Policy is planned as a second layer at the serving layer, since a static export cannot emit response headers itself.

## Develop

```sh
pnpm --filter @coder/docs-transforms build      # tsc -> dist/
pnpm --filter @coder/docs-transforms typecheck  # tsc --noEmit
pnpm --filter @coder/docs-transforms test       # node --test via tsx
```
