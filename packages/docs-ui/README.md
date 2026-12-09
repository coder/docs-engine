# @coder/docs-ui

Shared, framework-agnostic React components for the Coder docs engine.
This is the presentation layer the renderer mounts around synced content: no build or transform logic lives here.

- `mdx` builds the MDX component map via `getMDXComponents`.
  It maps Markdown images to a static, offline-safe `<img>` (wrapped for click-to-zoom and the brand backdrop), gives raw `<video>`, `<source>`, and `<track>` elements the same base-path prefix on `src` and `poster`, routes external links to a new tab with a trailing icon, and keeps internal links on the host's own resolver.
  The host passes its Link as the `a` component, so the map stays framework-agnostic and never imports `next/*`.
- `icons` is the shared icon vocabulary: `ExternalLinkMark` for a link that leaves the docs and `DropdownCaret` for a control that opens a list, each a Phosphor glyph named for the statement it makes rather than for what it draws.
  Both wrappers set `aria-hidden` themselves, because the text beside the glyph carries the meaning; the call site supplies only sizing, placement, and color.
  Glyphs outside those two statements are imported at their own call sites, and Fumadocs' own chrome keeps its Lucide icons.
- `tabs` is the `Tabs` and `Tab` pair the tabs transform emits, and the `TabSet` both they and `OSTab` render, built on Fumadocs' tab primitives.
  A panel can carry the id its heading had on the classic site, and every tab and panel name each other through whitespace-free ids rather than the label-derived ones Radix makes.
  Every panel stays mounted while inactive, with the `hidden` attribute, so an id inside it resolves and Fumadocs opens the tab when the URL fragment names it.
  A saved or shared tab value the set doesn't offer is ignored, so the set keeps its default rather than showing an empty box.
- `os-tab` is the OS-aware tab switcher (`OSTab`) plus its pure `detectOS` helper.
  It syncs every OS tab set through Fumadocs' shared `os` group and, on a first visit, seeds the tab matching the reader's operating system while clamping the shared value to the operating systems each set actually offers.
- `coder-mark` is the Coder brand mark (`CoderMark`), an inline SVG that inherits `currentColor` so it adapts to light and dark themes.
- `social-links` is `CODER_SOCIAL_LINKS`, Coder's profiles in coder.com's footer order (GitHub, X, LinkedIn, Discord, YouTube), each with coder.com's own inline brand mark.
- `copyright` is the legal footer notice (`Copyright`), which renders "© {year} Coder Technologies. All Rights Reserved."
  The host injects the `year` (the build-time year for a live site, or a pinned year for a frozen offline export) so the component stays pure.
- `not-found-page` is the shared 404 body (`NotFoundPage`): coder.com's 404 backdrop (`NOT_FOUND_ARTWORK_PATH`, shipped by `@coder/docs-theme` under `assets/brand/`) with the status code over it, the "Page not found" heading, one sentence, and a link to the docs home beside a `SearchButton`.
  It is the body only; `NotFoundDocsPage` in `@coder/docs-next` frames it in fumadocs' page container, and each app's `app/not-found.tsx` renders that inside its docs shell, passing the finished `homeHref` and `imageSrc` (base path and version prefix applied), since this package never imports `next/*`.
- `search-button` is `SearchButton`, a client button that opens the Fumadocs search dialog and shows its hotkey; it renders nothing when the provider disabled search.
- `version-switcher` is the docs `VersionSwitcher`: a disclosure dropdown styled like the Fumadocs sidebar product switcher but without item icons, flagging each version's support-line `channel` badge.
  It is presentational (the host resolves each option's `href` and `current` flag) and opens without JavaScript (a native `<details>`).
- `runtime-version-switcher` is `RuntimeVersionSwitcher`, the same switcher fed at runtime from the router's `/versions.json` (one fetch, shared with the beta banner).
  A per-version build knows only its own version, so its build-time options are one entry; the document supplies every published line and `main`, each linking to the current page slug in that version, while the build's own entry keeps its label and href.
  On any failure, or a document that does not list the version being viewed, the build-time options stand.
  `versionSwitcherOptionsFromDocument` is the pure step behind it.
- `feedback-row` is `FeedbackRow`, the reader feedback row at the end of a page, fed at runtime from `/versions.json`'s `feedback` item.
  It posts a rating on the first click and the optional text as a second request that follows it, to the `endpoint` the host passes.
  `feedback-button` is `FeedbackButton`, the page-actions button that scrolls to and focuses the row while feedback is enabled.

## Conditional content (`docs-context`, `annotations`)

`DocsContextProvider` supplies the deployment's `DocsRenderContext` to the `Premium`, `Experimental`, and `Var` components the MDX pipeline emits from the corpus's conditional-content markers.
The authoring side of that contract is documented in the `@coder/docs-transforms` README.

The static surfaces (the public site, the offline export) do not use the provider at all.
They compile against `STATIC_DOCS_RENDER_CONTEXT` (`createCoderMdxOptions({ renderContext })`), which resolves every annotation at build time and emits only the presentational `PremiumNote` / `PremiumCallout` / `ExperimentalNote` — no runtime component, no context to supply.
`DocsContextProvider` is for the in-product embed, whose source is `{ fetch }`: the live context read from the deployment's authenticated API.
A resolved `DocsRenderContext` is also accepted as a source directly, which is what the provider's own tests use.

- `Premium` always renders its body.
  For an unresolved or non-premium context it also shows the `PremiumCallout` the compiler placed as its first child; a premium context drops the callout.
- `Experimental` renders its labelled body only when the fetched context enables the named `flag`; an unresolved, failed, or disabled context renders nothing.
- `Var` renders one deployment value inline; an unresolved context or an unknown name renders nothing.
- `PremiumNote`, `PremiumCallout`, and `ExperimentalNote` are the presentational pieces the compiler emits for static surfaces (and that `Premium`/`Experimental` reuse at runtime): no context, no logic, just markup.
  `ExperimentalNote` takes its feature-stages `href` as a prop, which the compile step sets from its `linkPrefix` so a multi-version site links within the version being read; the default is the unprefixed path for direct React use.

Everything about this fails closed: no provider, a pending fetch, a rejected fetch, or a context that fails validation all leave `Var` and `Experimental` rendering nothing, and leave `Premium` showing the callout.
Premium content is never hidden; only the callout is conditional, so a reader always sees the body.

Both the callout and the body ship in the bundle every reader downloads, so neither may hold anything secret.

## Develop

```sh
pnpm --filter @coder/docs-ui build      # tsc -> dist/
pnpm --filter @coder/docs-ui typecheck  # tsc --noEmit
pnpm --filter @coder/docs-ui test       # node --test via tsx + jsdom preload
```
