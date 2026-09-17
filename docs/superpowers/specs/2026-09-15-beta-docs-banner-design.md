# Beta docs banner: a manifest-fed switch between the beta and the current docs

Status: approved design, docs-engine side.
Owner: Nick Vigilante.
Companion: `docs/superpowers/specs/2026-09-03-per-version-publishing-platform-design.md` (the manifest, the router, `/versions.json`).

## Goal

Readers of the beta documentation at `coder.com/beta-docs` can get back to the current documentation at `coder.com/docs` on the same page, and readers of the current documentation can try the beta on the same page.
The prompt appears only where a counterpart exists, and it can be turned on and off for every version at once without rebuilding anything.

This document covers the docs-engine half: the manifest item, the `/versions.json` field, and the banner rendered in our builds.
The coder.com half (the "try the new docs" banner in the legacy renderer) reads the same manifest field and is specified in its own section at the end, to be built as a separate change in the coder.com repository.

## Context

The beta launches on the stitched multi-version deployment served through the router under the `/beta-docs` base path.
The router forwards `/beta-docs/...` to whichever deployment or archive prefix the manifest names, and serves `/beta-docs/versions.json` itself from the manifest.
Later, versions move one by one to the private archive behind the same URLs.

The legacy site serves the latest release at `coder.com/docs/<slug>` and older release lines at `coder.com/docs/v<major>.<minor>/<slug>`, with the same page slugs as ours because both render the same `coder/coder` docs tree.
It has no pages for tags and none for `main`.

The beta serves the mainline at `/beta-docs/<slug>/`, other lines at `/beta-docs/@<major>.<minor>/<slug>/`, and tags at `/beta-docs/@<major>.<minor>.<patch>/<slug>/`.

## The rule everything follows

Frozen tag builds cannot be rebuilt to remove a banner, so the banner's existence, text, and targets live in the manifest and reach the page at runtime.
The build ships only the component and the facts it already knows about itself: which version it is rendering and which page.

## Manifest: the `banner` item

One new Global Config item, key `banner`, in the `docs-versions` store.

```json
{
  "enabled": true,
  "legacyBase": "https://coder.com/docs",
  "betaBase": "https://coder.com/beta-docs",
  "message": "Switch back to the classic docs site:"
}
```

Schema (`packages/docs-manifest/src/items.ts`, `bannerItemSchema`, a `z.looseObject` like the other items so later fields are additive):

- `enabled`: boolean, required.
- `legacyBase`: `https` URL with a path, no trailing slash, no query or fragment.
- `betaBase`: same constraints.
- `message`: optional string, 1 to 200 characters, plain text.

`Manifest` gains `banner: BannerItem | undefined`, populated by `parseManifestItems` when the key is present.
The parser keeps ignoring unknown keys, so stores without the item keep parsing.
`writeManifestItems` validates a `banner` value against the schema before the PATCH, as it does for the other known keys.

Writing it is the existing CLI with an items file:

```sh
cat > banner.json <<'EOF'
{ "banner": { "enabled": true, "legacyBase": "https://coder.com/docs", "betaBase": "https://coder.com/beta-docs" } }
EOF
pnpm --filter @coder/docs-manifest manifest write --file banner.json
```

Turning the banner off everywhere is the same command with `"enabled": false`.
The router's reader picks the change up within its 60 second cache window; no deploy happens on either site.

## `/versions.json`: the `banner` field

`assembleVersionsDocument` adds a top-level `banner` field to the document: the item's `enabled`, `legacyBase`, `betaBase`, and `message` when the item exists, `null` when it does not.
The document stays `schemaVersion` 1 because the change is additive.
Nothing else in the document changes, and the router's handler needs no change beyond what the assembly function returns.

## The banner in our builds

### Component

`BetaBanner`, a client component in `@coder/docs-ui`, framework-agnostic like the version switcher: plain anchors, no `next/*` imports, styled with the theme's classes and no inline styles or scripts.

Props, all supplied by the server layout that already knows them:

- `versionsUrl`: where to fetch the document, `${basePath}/versions.json`.
- `version`: `{ id: string; channel?: string; root: boolean }` for the version whose page is rendering, or `null` when the layout cannot resolve one.
- `title`: the rendering page's title, named in the link, or `null` when the layout cannot reach one.
- `slug`: the page path segments relative to the version root.

### Data

A shared client hook, `useVersionsDocument(url)` in `@coder/docs-ui`, fetches the document once per page load with a 5 second timeout and caches the result in module scope, so the banner and, later, the runtime picker share one request.
It returns `{ status: "loading" | "ready" | "error"; document: VersionsDocument | null }` and never throws; a non-200, a timeout, a network error, or a body that fails the document schema all yield `error`.

### Show rule

The banner renders when all of these hold, and stays hidden otherwise:

- the document loaded and `banner` is non-null with `enabled: true`;
- `version` is non-null and its `channel` is not `development`, and its `id` is not `main`;
- the reader has not dismissed this banner text in this browser.

Development builds never show it because the legacy site has no `main`.
Loading and error states render nothing, so a page opened through the raw deployment URL, where `/versions.json` does not exist, shows no banner and no flash.

### Link

The banner reads as a lead sentence followed by the link, and the link names the page it lands on rather than the act of following it.
On a 2.36 page titled "Managing users" it reads "Switch back to the classic docs site: **Coder 2.36 docs - Managing users**".
The lead is the manifest's `message` when it has one and "Switch back to the classic docs site:" otherwise.
The link text is "Coder `<id>` docs - `<title>`", or "Coder `<id>` docs" when the page has no title, built by a pure `betaBannerLinkText(version, title)`.
The id is the build's own version id, so a tag reads "Coder 2.36.1 docs" even though the href goes to its line.

The lead is dropped below the `sm` breakpoint, where a 375px viewport has no room for it; the link is never dropped, and truncates instead, so the close button stays reachable however long the page title is.
The link's accessible name is the lead and the link text together ("Switch back to the classic docs site: Coder 2.36 docs - Managing users"), because the visible lead is not rendered at all below `sm` and a link met on its own otherwise names a page without saying where it leads; the visible lead is `aria-hidden` so the sentence is announced once, not twice.

The banner links to the same page on the legacy site:

- mainline (the version with `root: true`): `${legacyBase}/${slug.join("/")}`;
- any other line: `${legacyBase}/v${id}/${slug.join("/")}`;
- a tag `X.Y.Z`: `${legacyBase}/vX.Y/${slug.join("/")}`, its line, because the legacy site has no tag pages.

An empty slug links to the version's legacy root.
No trailing slash, matching the legacy site.
Query strings and fragments are not carried over.
The link is a plain anchor with `rel="noopener"`; it stays on the coder.com origin, so no `target`.

### Dismissal

A close button hides the banner and records the dismissal in `localStorage` under `coder-docs-beta-banner:<message>` with the message text as part of the key, so a changed message reappears once.
A manifest with no `message` keys on the default lead rather than the empty string, so changing the default in the component counts as changed wording too.
Storage access is wrapped in `try` and `catch`; when storage is unavailable the banner simply shows again on the next page load.

### Placement and accessibility

`DocsShell` gains a `topBanner?: ReactNode` prop rendered in a slot outside the Fumadocs layout tree, so the sidebar's `banner` slot stays with the version switcher; the banner positions itself from there.
`apps/docs`'s versioned layout passes `<BetaBanner versionsUrl=... version=... slug=... />`, deriving `version` from the slug resolution it already performs and `root` from the version marked `latest` in the stitched build or from `DOCS_VERSION_ROOT` in a single-version build.
The offline export passes nothing and is unchanged.

The banner is a `role="region"` with `aria-label="Beta documentation notice"`, the message and link are readable text, the link's `aria-label` repeats the lead in front of its own text, and the close button is a real `button` with an `aria-label`.
It respects `prefers-reduced-motion` by having no motion.
The banner floats over the content at the bottom of the viewport, within the content column's width, and takes no layout space.
It appears only after `/versions.json` has answered, so a banner in the layout flow would move the whole page once per first load and add its height to a layout that already fills the viewport, which gave short pages a scrollbar; a floating banner does neither.
Nothing sets Fumadocs' `--fd-banner-height`, and the `DocsShell` slot that holds the banner has no size or styling of its own.
Fumadocs' own banner sets that variable with an inline style; engine-rendered markup carries no inline styles by repository rule, so that a `style-src` directive can be added to the CSP later without breaking pages, which is why a stylesheet rule is used instead.

### Content security

The component adds no inline script and no inline style, so the shipped `script-src` policy and its CI conformance check are unaffected.
The fetch is same-origin through the router, so no CORS change is needed.

## What this does not build

- The coder.com "try the new docs" banner: the next section specifies it; it lands as a change in `coder/coder.com`.
- The runtime-fed version picker: the stitched deployment ships its build-time switcher, and the picker becomes the first archive-phase item.
- Advisories: the manifest item that will carry them is separate from `banner`.

## The coder.com half, for the follow-on change

A client component in coder.com's docs renderer fetches `/beta-docs/versions.json` (same origin through the rewrite) with the same never-throw, hidden-on-failure discipline.
It derives the page's legacy version from the URL: `/docs/vX.Y/...` is line `X.Y`; `/docs/...` is the mainline.
It renders only when `banner.enabled` is true and that line appears in the document's `lines` (or, for the mainline, when `mainline` is set), and links to `${betaBase}/@X.Y/<slug>/` or `${betaBase}/<slug>/` for the mainline.
It carries the mirror of our sentence: "Try the new docs website (currently in beta): **Coder 2.36 docs - Managing users**", with the same link-text rule, so a reader crossing either way sees the same shape.
Dismissal and accessibility match the docs-engine banner.
One manifest switch therefore controls both banners.

## Testing

Unit, in `@coder/docs-manifest`:

- `bannerItemSchema` accepts the example and rejects a non-https base, a trailing slash, a query string, and a 201-character message.
- `parseManifestItems` populates `manifest.banner` and still ignores unknown keys.
- `assembleVersionsDocument` emits `banner` as the item or `null`.
- `writeManifestItems` rejects an invalid `banner` value before any request.

Unit, in `@coder/docs-ui`:

- The link builder for mainline, line, tag, and empty slug.
- The link-text builder for mainline, line, tag, and a page with no title, and the rendered banner carrying that text after the default lead.
- The link's accessible name, and that a dismissal recorded against earlier default wording does not hide the current default.
- The show rule for enabled, disabled, `main`, development channel, and `null` version.
- `useVersionsDocument` for 200, non-200, timeout, network error, and a malformed body, with a mocked `fetch`.
- `BetaBanner` rendered to static markup contains no `<script` and no `style=` attribute, and renders nothing before data arrives.
- Dismissal writes and reads the storage key and tolerates a throwing storage.

Router: `versions-handler` test asserts the `banner` field appears in the served document when the manifest has the item.

End to end: the stitched fixture build's HTML contains the banner mount but no banner text, proving the resting state is hidden; the existing CSP conformance check stays green.

Manual, after IT changes the router's protection and the coder.com rewrite merges: write the item with `enabled: true`; the 2.36 page at `admin/users` reads "Switch back to the classic docs site: Coder 2.36 docs - Managing users" and its link lands on the same slug on legacy; `main` shows nothing; dismissal persists across a reload; writing `enabled: false` hides it within a minute without a deploy.
Layout checks in the same pass: with the banner on, the sidebar's footer is visible at scroll zero; after scrolling, the banner stays pinned and the sidebar and table of contents stay aligned beneath it with no gap; at a 375px viewport the lead is gone, the link text is present (truncated if the title is long), and the close button is reachable.

## Decisions

- Runtime-fed from the manifest, not baked into builds, because tag builds are frozen and ending the beta must not require the human-triggered tag rewrite.
- Not injected by the router into HTML, because the router serves archive bytes exactly as published and the CSP conformance check inspects built pages.
- The build supplies its own version and slug; only the banner configuration is fetched, so the component needs no routing knowledge.
- Hidden is the only failure mode.
