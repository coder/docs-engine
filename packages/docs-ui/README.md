# @coder/docs-ui

Shared, framework-agnostic React components for the Coder docs engine.
This is the presentation layer the renderer mounts around synced content: no build or transform logic lives here.

- `mdx` builds the MDX component map via `getMDXComponents`.
  It maps Markdown images to a static, offline-safe `<img>` (wrapped for click-to-zoom and the brand backdrop), routes external links to a new tab with a trailing icon, and keeps internal links on the host's own resolver.
  The host passes its Link as the `a` component, so the map stays framework-agnostic and never imports `next/*`.
- `os-tab` is the OS-aware tab switcher (`OSTab`) plus its pure `detectOS` helper.
  It syncs every OS tab set through Fumadocs' shared `os` group and, on a first visit, seeds the tab matching the reader's operating system while clamping the shared value to the operating systems each set actually offers.
- `coder-mark` is the Coder brand mark (`CoderMark`), an inline SVG that inherits `currentColor` so it adapts to light and dark themes.
- `copyright` is the legal footer notice (`Copyright`), which renders "© {year} Coder Technologies. All Rights Reserved."
  The host injects the `year` (the build-time year for a live site, or a pinned year for a frozen offline export) so the component stays pure.
- `version-switcher` is the docs `VersionSwitcher`: a disclosure dropdown styled like the Fumadocs sidebar product switcher but without item icons, flagging each version's support-line `channel` badge.
  It is presentational (the host resolves each option's `href` and `current` flag) and opens without JavaScript (a native `<details>`).

## Conditional content (`docs-context`)

`DocsContextProvider` supplies the deployment's `DocsRenderContext` to the `Gate` and `Var` components the MDX pipeline emits from the corpus's conditional-content markers (decisions: DOCS-768, DOCS-770).
The authoring side of that contract is documented in the `@coder/docs-transforms` README.

A source is either a static context (the public site and the offline export pass `FAIL_CLOSED_DOCS_RENDER_CONTEXT`) or `{ fetch }`, which the in-product embed uses to read the live context from the deployment's authenticated API.

Everything about this component fails closed:

- No provider, a pending fetch, a rejected fetch, or a context that fails validation all leave gates rendering nothing.
- A gate with an unknown tier, an unknown flag, no props, or both `cond` and `feature` renders nothing rather than guessing.
- A new `refreshKey` drops the previously fetched context before the next one resolves, so a gate is never decided by a stale deployment's entitlements.

The fetcher is held in a ref rather than being an effect dependency: call sites naturally pass an inline `{ fetch }`, and depending on that object's identity would refetch on every render.
Pass a different `refreshKey` to force a refetch.

Gating controls display only.
Gated prose ships in the bundle every reader downloads, so it must never hold anything secret.

## Develop

```sh
pnpm --filter @coder/docs-ui build      # tsc -> dist/
pnpm --filter @coder/docs-ui typecheck  # tsc --noEmit
pnpm --filter @coder/docs-ui test       # node --test via tsx + jsdom preload
```
