# @coder/docs-ui

Shared, framework-agnostic React components for the Coder docs engine. This is
the presentation layer the renderer mounts around synced content: no build or
transform logic lives here.

- `mdx` builds the MDX component map via `getMDXComponents`. It maps Markdown
  images to a static, offline-safe `<img>` (wrapped for click-to-zoom and the
  brand backdrop), routes external links to a new tab with a trailing icon, and
  keeps internal links on the host's own resolver. The host passes its Link as
  the `a` component, so the map stays framework-agnostic and never imports
  `next/*`.
- `os-tab` is the OS-aware tab switcher (`OSTab`) plus its pure `detectOS`
  helper. It syncs every OS tab set through Fumadocs' shared `os` group and, on
  a first visit, seeds the tab matching the reader's operating system while
  clamping the shared value to the operating systems each set actually offers.
- `coder-mark` is the Coder brand mark (`CoderMark`), an inline SVG that inherits
  `currentColor` so it adapts to light and dark themes.

## Develop

```sh
pnpm --filter @coder/docs-ui build      # tsc -> dist/
pnpm --filter @coder/docs-ui typecheck  # tsc --noEmit
pnpm --filter @coder/docs-ui test       # node --test via tsx + jsdom preload
```
