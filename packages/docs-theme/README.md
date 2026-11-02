# @coder/docs-theme

The Coder brand theme for the docs engine: Fumadocs `--color-fd-*` token overrides (light and dark), the Geist font stack, and the brand CSS for the sidebar, prose, tabs, TOC, and the screenshot backdrop.
It is CSS-only (Tailwind v4 / Fumadocs CSS-first) and has no build step; the `.css` files are shipped and imported as-is.

## Use

Import the theme in the host app's global stylesheet, AFTER Tailwind and the Fumadocs preset so the Coder overrides win:

```css
@import "tailwindcss";
@import "fumadocs-ui/css/neutral.css";
@import "fumadocs-ui/css/preset.css";
@import "@coder/docs-theme";
```

`@coder/docs-theme/brand.css` is exported on its own if you want only the token and override layer without the structural `html` tweaks in the entry.

## Consumer contracts

The theme references host-owned resources it deliberately does not ship:

- **Fumadocs preset.** The overrides target the `--color-fd-*` tokens from `fumadocs-ui/css/preset.css`, so the app must import that preset before this theme.
- **Screenshot backdrops.** `.doc-image-frame` loads `/brand/screenshot-bg-light.webp` and `/brand/screenshot-bg-dark.webp` — the brand supergraphic's partial crops, which ship in this package under `assets/brand/`.
  Copy them to the site root's `public/brand/` (the app sync scripts copy them beside the favicons); a host that skips the copy still renders a token-derived gradient fallback beneath the missing layer.
  Swap the art by overriding `--docs-screenshot-backdrop` and `--docs-screenshot-backdrop-dark` with `url(...)` values the host serves itself.
- **404 artwork.** `assets/brand/404-bg.webp` is coder.com's 404 backdrop (its `src/assets/images/404-bg.png`, re-encoded as WebP at half its 4320 px width, since the 1.2 MB PNG is a plain gradient), which `NotFoundPage` in `@coder/docs-ui` shows at `/brand/404-bg.webp`; the same `public/brand/` copy serves it.
- **Display preferences.** Rules for `prefers-contrast: more` and `prefers-reduced-motion: reduce` follow the media query only while `<html>` has no `data-contrast` or `data-motion` attribute.
  `data-contrast="more"` or `data-motion="reduced"` forces the rule on, and `data-contrast="standard"` or `data-motion="full"` forces it off.
  The host sets the attributes before first paint by rendering `DisplayPreferencesScript` from `@coder/docs-next` in its root layout's `<head>`.
  Write every new preference rule in both forms; `scripts/preference-overrides.test.mjs` fails when one is missing.
- **Color vision.** `data-color-vision="protan-deuter"` or `"tritan"` on `<html>` applies `src/color-vision.css`, which recolors the callout and state pill tokens for readers with protanopia or deuteranopia, or tritanopia; the protanopia and deuteranopia palette also recolors the green code colors.
  No browser setting reports this, so the preference has no media query and no "follow the system" state: a missing attribute is the standard palette.
  Every rule in that file starts with `html:root[data-color-vision="protan-deuter"]` or `html:root[data-color-vision="tritan"]`, which out-ranks the More contrast rules, so the palette also holds with More contrast on.
  `scripts/color-vision.test.mjs` keeps every callout color, state pill background, and diff color at least 10 CIEDE2000 apart under simulated protanopia and deuteranopia, and in the tritan palette under simulated tritanopia.
- **Fonts.** The stack is `Geist Variable` / `Geist Mono Variable` with a system fallback.
  The theme ships no font files, so the app must load the faces or the fallback applies.
  `apps/docs` and `apps/offlinedocs` import `@fontsource-variable/geist` and `@fontsource-variable/geist-mono` in their `global.css`.
  Those packages declare exactly these family names, and Next emits their `.woff2` files into `_next/static`, so the faces are self-hosted.
  A new host must do the same.

One set of brand resources ships in this package rather than being host-owned: the favicons.

- **Favicons.** `assets/favicons/` holds the theme-aware icon set (light and dark, svg and png), ported from coder/coder's offlinedocs favicon refresh.
  Copy the four files into the app's `public/` so they serve from the site root, then wire them with `coderFaviconIcons` from `@coder/docs-next` (or equivalent link tags): the light icon serves dark browser chrome and the dark icon serves light chrome.

## Develop

```sh
pnpm lint             # oxfmt checks this CSS is formatted; stylelint checks it for errors
pnpm contrast:check   # WCAG AA for the standard palette and AAA for the More palette
pnpm contrast:aaa     # the standard palette judged against WCAG AAA, report only
pnpm test             # the contrast checker's tests and the preference-rule check
```

## Contrast check

`scripts/contrast.mjs` reads the light (`:root`) and dark (`.dark`) `--color-fd-*` and `--docs-state-*` tokens from `src/brand.css` and `src/index.css` and measures the WCAG contrast ratio of each critical pair: body, muted, link, button, card, popover, hover-row and state-pill text at 4.5:1, and the focus ring at 3:1.
It also measures every foreground color of the Shiki themes named in `@coder/docs-transforms` against the code-block surfaces (`card` and `secondary`) at 4.5:1.

It checks each callout type color on the page and on its 9% tint, both at 4.5:1.

It checks the More palette too: the same pairs and code colors with the `:root[data-contrast="more"]:not(.dark)` and `:root[data-contrast="more"].dark` overrides applied, at WCAG AAA.
More mode keeps the Shiki themes and recolors only the code tokens below 7:1, with `[style*="--shiki-light:#..."]` rules that set the token's variable; the checker reads those rules and measures the replacement colors.
The color-vision palette is checked the same way, once on its own at AA and once layered over More at AAA (`color-vision`, `color-vision more`, `tritan` and `tritan more` in the output), with the code-color replacements in `color-vision.css` measured too.
A rule in `color-vision.css` that sets theme tokens under any selector other than the three the checker reads fails the run, as a More rule does.
CI runs it on every pull request and fails on any standard pair below AA or More pair below AAA that is not in `.github/a11y-allowlist.json`.

Every line prints the pair's AA and AAA verdicts beside its ratio.
AAA asks for 7:1 on normal text and 4.5:1 on large text; non-text contrast stays at 3:1 because AAA adds no stricter criterion for it.
`--level aaa` marks and counts pairs by AAA instead and exits 0; add `--enforce` to fail on any pair below AAA.

Each allowlist entry is `pr-<number> <check id>`, where the number is the open pull request that fixes it.
The check prints a stale-entry line once that pull request has merged and the failure is gone; delete the entry then.
