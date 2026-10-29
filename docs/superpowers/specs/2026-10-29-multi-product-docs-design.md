# Multi-product docs: code-server and other Coder products on coder.com/docs

Status: draft for review; needs agreement from the code-server and Xum owners and a Security review of the threat model change.
Owner: Nick Vigilante.
Companions: `docs/superpowers/specs/2026-09-03-per-version-publishing-platform-design.md` (the archive, the manifest, the router), `docs/superpowers/specs/2026-09-30-version-url-scheme-design.md` (version segments), `docs/superpowers/specs/2026-10-26-zero-downtime-docs-cutover-design.md` (the `/docs` site and the site table).

## Goal

Serve the docs of more than one Coder product from `coder.com/docs`, with a product dropdown at the top of the sidebar in the style of the Fumadocs layout tabs dropdown.
The content repository of each product comes from a checked-in allowlist in this repository, the product registry, instead of the single pinned `coder/coder`.
code-server is the first product added, and it replaces the classic renderer that coder.com still runs for `/docs/code-server/*`.

## Decisions

These are Nick's, recorded here so the design can be checked against them.

1. **URL scheme.**
   Coder stays at `/docs/<path>` with its version segments (`v2.38`, `@v2.38.1`, `@main`) unchanged.
   Every other product lives at `/docs/<product>/<path>` and has no version segment.
   Products other than Coder document and support only their latest version.
2. **Ref.**
   A product other than Coder publishes its `main` branch.
3. **Search.**
   Start with whatever is simplest, which is search scoped to the current product.
   Cross-product search is the goal and is designed for below, but not built in the first pass.
4. **Publishing.**
   The hourly reconciler publishes products, as it does Coder.
   A product may also trigger a publish at release time.
5. **Allowlist.**
   A repository can be published only when the product registry names it, so adding a product is a reviewed change to this repository.
   A product is added only after its owners agree.

## What is true today

- The publisher builds one repository.
  `publish-version.yml` sets `env.CONTENT_REPOSITORY: coder/coder` and takes no input that changes it (lines 3-4 and 149).
  The threat model records why: a free-form repository input let a dispatch-token holder publish another repository's docs (`.security/threat-model.md`, "Actors", and `.security/boundaries.yaml`).
- The `build` and `publish` jobs are split so the job that compiles untrusted content never holds a write secret, and `publish` regenerates its plan from the engine checkout instead of trusting anything the build wrote (`publish-version.yml`, header comment).
- Each version is a separate static export laid out under its base path and uploaded to `versions/<id>/<sha>/` (`apps/docs/scripts/publish/upload.mjs`, `archivePrefix`).
  The router reads the first path segment after its base path, resolves it to a manifest item, and proxies to that item's archive prefix; anything that is not a version segment goes to the mainline (`packages/docs-manifest/src/route.ts`, `resolveRoute`).
- The manifest reader ignores Global Config keys it does not know: `applyItem` in `packages/docs-manifest/src/items.ts` has no fallback branch.
- Cleanup deletes only prefixes that match `versions/<id>/<sha>` and that no manifest item references (`apps/docs/scripts/publish/cleanup.mjs`, `isArchivePrefix`).
- The site table allows only one-segment base paths (`apps/docs/scripts/publish/sites.mjs`, `BASE_PATH`), while the shared base path check accepts several segments (`packages/docs-manifest/src/path-safety.ts`, `normalizeConfiguredBasePath`).
- `DocsShell` renders Fumadocs `DocsLayout` without its `tabs` option, and the version switcher fills the `sidebarBanner` slot (`packages/docs-next/src/shell.tsx`).
  The switcher copies the look of the Fumadocs `SidebarTabsDropdown` and renders plain anchors, so picking a version is a full document navigation (`packages/docs-ui/src/version-switcher.tsx`).
- Search is a static Orama index that each build writes to `api/search` under its own base path, so it already covers exactly one build (`ARCHITECTURE.md`, "Search").
- The reconciler republishes `main` and every line when the engine diff touches `ENGINE_OUTPUT_PATHS`, which includes all of `apps/docs` (`apps/docs/scripts/publish/reconcile.mjs`).
- coder.com rewrites `/docs` to this router except `/docs/code-server/*`, which it still renders from `coder/code-server`'s `main` with its classic renderer (coder/coder.com#1149).

## Why not Fumadocs root folders

Fumadocs builds its product dropdown from root folders (`"root": true` in `meta.json`) inside one page tree, so every product is part of one build.
Here every Coder version is its own build.
Putting code-server in as a root folder would copy it into every Coder line and tag, rebuild it on Coder's schedule, and leave the copies in old tags stale forever.

So each product gets its own build and archive prefix, and the router picks the product before it looks for a version.
The dropdown keeps the Fumadocs look, the same way the version switcher already does.

## Design

### URL scheme

| URL                             | Serves                                         |
| ------------------------------- | ---------------------------------------------- |
| `/docs/<path>`                  | Coder mainline, unchanged                      |
| `/docs/v2.38/<path>`            | Coder `release/2.38`, unchanged                |
| `/docs/@v2.38.1/<path>`         | Coder tag `v2.38.1`, unchanged                 |
| `/docs/@main/<path>`            | Coder `main`, unchanged                        |
| `/docs/code-server/<path>`      | code-server `main`                             |
| `/docs/code-server/<path>.md`   | code-server Markdown twin                      |
| `/docs/code-server/llms.txt`    | code-server `llms.txt` (and `llms-full.txt`)   |
| `/docs/code-server/sitemap.xml` | code-server sitemap                            |

No existing Coder URL changes, and the existing `/docs/code-server/*` page URLs keep working.
coder.com's own code-server redirects (`/docs/code-server/latest`, `/docs/code-server/main`, `/docs/code-server/v3...`) stay in coder.com, which runs redirects before rewrites.

A product slug is reserved for that product.
It must not equal:

- a top-level route of the Coder corpus;
- a version segment form, or anything `isVersionShapedSegment` accepts;
- a name the router or a build serves at the base path root: `api`, `versions.json`, `llms.txt`, `llms-full.txt`, `llms.mdx`, `sitemap.xml`, `_next`, `images`, and the sources in `apps/router/redirects.json`.

The registry test checks the last two lists, and the Coder sync fails when the corpus gains a top-level route named after a registered product.

### The product registry

A dependency-free module, `apps/docs/scripts/publish/products.mjs`, next to `sites.mjs` so the publisher's `check` job can read it from its sparse engine checkout before `pnpm install`.

```js
export const PRODUCTS = Object.freeze({
  coder: Object.freeze({
    id: "coder",
    slug: "",
    title: "Coder",
    repository: "coder/coder",
    docsRoot: "docs",
    manifest: "manifest.json",
    format: "coder-manifest",
    versioned: true,
    listed: true,
    sites: ["beta", "docs"],
  }),
  "code-server": Object.freeze({
    id: "code-server",
    slug: "code-server",
    title: "code-server",
    description: "VS Code in the browser",
    repository: "coder/code-server",
    docsRoot: "docs",
    manifest: "manifest.json",
    format: "coder-manifest",
    versioned: false,
    ref: "main",
    listed: false,
    sites: ["docs"],
    stripDoctoc: true,
  }),
});
```

- `slug` is empty only for Coder; every other product has a non-empty slug and `versioned: false`.
- `format` names the adapter that turns the repository's navigation file into the engine's manifest (see "Content formats").
- `listed` puts the product in the dropdown; it starts `false` so a product can be published and checked before readers can reach it from the sidebar.
- `sites` names the sites the product may publish to; `beta` is frozen, so new products name `docs` only.
- The dropdown icon is a file in this repository, never a path in the product's repository, so product content cannot change the sidebar chrome.

Validation fails closed, and the module refuses to load when any rule fails:

- ids, slugs, and repositories are unique;
- `repository` matches `^coder/[A-Za-z0-9._-]+$`;
- `docsRoot` and `manifest` are relative paths with no traversal segment;
- the slug passes the reserved-name rules above and `^[a-z][a-z0-9-]*$`;
- `format` is a known adapter;
- `ref` is `main` for unversioned products;
- every repository is public; private repositories are out of scope (see "Security").

`.github/CODEOWNERS` lists `products.mjs` with the workflows and `.security/`.

### Manifest items

Coder's keys do not change.
Each other product gets one key, `product_<slug>` (for example `product_code-server`), whose item is:

```json
{
  "product": "code-server",
  "ref": "main",
  "sha": "<40-hex commit>",
  "deployment": "https://<store>/products/code-server/<sha>",
  "publishedAt": "2026-10-29T00:00:00.000Z",
  "engine": "<40-hex engine commit>"
}
```

The parser gains a `products` map.
Routers deployed before this change ignore the new keys, because `applyItem` has no fallback branch, so the keys can be written before every router understands them.
An invalid product item drops only that product, keeping its previous value when the reader has one.
It never fails the whole manifest read, which would make the router answer 503 for every docs path; the `banner` item is tolerated the same way today.

`/versions.json` stays Coder-only, so `runtime-version-switcher.tsx` and `beta-banner.tsx` are unaffected.

### Archive prefixes and cleanup

A product build uploads to `products/<slug>/<sha>/`.
`assertArchivePrefix` accepts exactly two shapes, `versions/<id>/<sha>` and `products/<slug>/<sha>`, and the slug must be a registered product.

Products do not share `versions/`.
A product's `main` would otherwise sit at `versions/main/<sha>` with no Coder item referencing it, and today's cleanup would delete it as an orphan.
Cleanup learns the second shape: a product prefix is a deletion candidate only when no `product_<slug>` item references it, after the same grace period.
Until that change ships, cleanup leaves `products/` alone, because `isArchivePrefix` rejects it.

### Router

`resolveRoute` checks the first segment against the registered slugs before it parses a version:

1. The segment is a registered slug and the manifest has a `product_<slug>` item: proxy to that item's deployment with the path unchanged (`${basePath}${relative}`), since the product's build is laid out under `<base path>/<slug>/`.
2. The segment is a registered slug and the product is unpublished: not found.
   It never falls through to the Coder mainline.
3. Otherwise, resolve the Coder version exactly as today.

The router build reads the slug list from the registry, which is dependency-free so it can be imported without the publisher's packages.
The miss fallbacks in `apps/router/lib/archive-handler.ts` run inside the product: a product page never falls back to Coder's dotted-slug rule or to `apps/router/redirects.json`, and a product's own `_redirects.json`, when it has one, applies only to that product.

Tests: every URL in the existing URL-parity fixtures resolves as before; product URLs resolve to the product prefix; an unpublished product is not found; a percent-encoded or version-shaped slug never matches a product.

### Publishing

`publish-version.yml` gains a `product` input, default `coder`.

- The `check` job resolves `product` through the registry, refuses an unknown product or one not allowed on the chosen site, and outputs the repository, docs root, manifest path, ref policy, base path, and site URL.
- For a product other than Coder, the base path is the site's base path plus the slug (`/docs/code-server`), and the site URL ends with the same path.
  One normalizing function builds both, and every script uses it.
- `Validate inputs` applies the product's ref policy: `main`, `release/X.Y`, or `vX.Y.Z` for Coder, and only the registry's `ref` for other products.
- `build` reads the repository, the sparse checkout path, `DOCS_ROOT`, and `DOCS_SOURCE_REPO` from `check`'s outputs instead of `env.CONTENT_REPOSITORY`.
  These values come from the checked-in registry, never from a dispatch input.
- `publish` resolves the product again from its own engine checkout and refuses the run when its result differs from `check`'s, so it never trusts a value the build job could have changed.
- The release schedule fetch, the tag-exists check, and the previous-mainline dispatch run for Coder only.
- `run-name` and the concurrency group include the product (`publish-<site>-<product>-<ref>`), because the reconciler's in-flight check reads `run-name`.

### Reconciler and release-time publishing

`reconcile-versions.yml` loops over the registry's products for the active site.
For a product other than Coder it compares the product's `main` with its `product_<slug>` item, treats it as behind only when its docs root differs between the two commits, and dispatches `publish-version.yml` with `product` and `ref: main`.
An engine change that touches `ENGINE_OUTPUT_PATHS` republishes products after Coder's `main` and mainline, inside the same per-run cap.
`backfill-versions.yml`, `republish-lines.yml`, and `historical-sync.yml` stay Coder-only, since no other product has lines or tags.

A product can also publish at release time.
code-server's `release.yaml` would dispatch `publish-version.yml` with `product: code-server` and `ref: main`, which needs a token in code-server that can dispatch workflows here.
That is the same token the threat model lists for coder/coder as planned and not yet wired, with its repository-wide scope recorded as a gap.
Release-time publishing therefore waits for that token's design and reuses it; until then, the reconciler publishes a release's docs within the hour.

Because products publish `main`, a docs change merged before a release goes live at the next reconcile, not at the release.
A release-time trigger shortens the delay; it does not hold docs back.

### Builds of a product

A product build is a single-version build of the product's `main`, laid out at the product root with no version segment.

- No version switcher, release schedule, support matrix, beta banner, or previous-mainline handling.
- The Coder-only corpus checks (`state` badges, premium and experimental conditions, `experiments.json`) are off unless the product's manifest uses them; a `state` value still fails the sync when it is not a known state.
- `rootTitle` comes from the registry, and `sourceLink` (`packages/docs-build/src/sync.ts`) turns a link that leaves the docs root into a GitHub `blob` or `tree` URL at the published commit.
- `stripDoctoc` removes `<!-- START doctoc ... -->` to `<!-- END doctoc ... -->` blocks before the transforms run, since the engine renders its own table of contents.
  The block stays in the repository, where GitHub renders it.

### The product switcher

A `ProductSwitcher` in `@coder/docs-ui`, rendered at the top of `sidebarBanner`, above the version switcher.

- It shares the version switcher's popover, styles, and keyboard handling, and renders plain anchors, so picking a product is a full document navigation.
  Each product is a different build, so client-side navigation between them is not possible.
- Each option shows the product's title, description, and icon, and links to the product's home: `/docs/` for Coder, `/docs/<slug>/` for the others.
- The current product is marked with `aria-current`.
- The switcher renders nothing when only one product is listed.
- The list is fixed at build time from the registry's `listed` products.
  The registry is under `ENGINE_OUTPUT_PATHS`, so listing a product republishes Coder's `main` and lines over the following hours.
  Tags are never republished for the engine, so tags published before a product is listed do not show it.

A runtime list, read from the router like the version switcher's, would also reach those tags, at the cost of a router endpoint.
The build-time list is enough to start, since products are added rarely.

### Search

Each product's build already writes its own static index under its own base path (`/docs/code-server/api/search`), so search scoped to the current product needs no new work.

Cross-product search can be added in the client without a new service: the search dialog loads the index of every listed product's mainline build, queries each, and merges the results under a product label.
The open questions are the ranking across indexes and the download cost of loading a second index on first search.

### Sitemap, llms.txt, and Markdown twins

Each product's build emits its own `sitemap.xml`, `llms.txt`, `llms-full.txt`, and per-page `.md` twins under its own base path, as Coder's mainline does today.
coder.com's `robots.txt` lists the code-server sitemap next to Coder's.

### Content formats

`coder-manifest` is the engine's current format: `manifest.json` in the shape `packages/docs-config/src/manifest.ts` parses, and `.md` pages only.
code-server uses it, so the first pass adds no adapter.

A Mintlify adapter, needed for Xum, would normalize `docs.json` navigation into the same manifest tree and read `.mdx` pages.
It must parse those pages as Markdown with an allowlist of known component tags (`Note`, `Warning`, `Info`, `Tip`, `Accordion`, `Card`, `CardGroup`) mapped to the engine's own components, and reject ESM `import`/`export` and JSX expressions outside code.
It never compiles a page as MDX, so the threat model's `.md`-only sync guarantee holds for every format.
The adapter is its own design and PR series.

### code-server's corpus

Checked against `coder/code-server` `main` on 2026-10-29:

- `docs/manifest.json` has 19 pages, all Markdown, including `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `MAINTAINING.md`, `triage.md`, and `SECURITY.md`.
  Its top-level `versions` field is stale and is ignored.
- 9 pages start with a doctoc block.
- 10 links leave `docs/`: 8 in `CONTRIBUTING.md`, one in `guide.md` (`../src/node/i18n/locales/en.json`), and one in `helm.md` (`../ci/helm-chart/values.yaml`).
  `sourceLink` turns them into GitHub URLs.
- Raw HTML in pages appears only inside inline code (`<port>`, `<domain>`, `<script>`).

A strict sync of the real corpus runs before the adapter work merges, since this widens what strict validation sees (`AGENTS.md`).

## Security

What the registry keeps from the single pin:

- No dispatch input names a repository; a dispatch can only name a product, and the checked-in registry turns that into a repository.
- Adding a repository needs a reviewed change to this repository, and `products.mjs` is code-owned with the workflows and `.security/`.
- The build and publish split, the digest-checked packages artifact, and the plan regenerated in `publish` are unchanged; `publish` also resolves the product itself.
- Archive writes stay inside one prefix per product and commit.

What changes, to be recorded in `.security/threat-model.md` and `.security/boundaries.yaml`:

- Every listed repository's writers can publish content under the coder.com origin.
  The threat model already treats any merged docs change as attacker-authored, so the sanitizer, the `.md`-only sync, and the inert search renderer remain the barrier; the change is that more people can reach it.
- A product's content can no longer be assumed to share coder/coder's committers or review rules.
- The dispatch-token row covers products: a holder can name any registered product and its allowed ref, nothing else.
- Every product repository is public.
  A private repository would put a read token in the job that compiles untrusted content, which this design does not allow.

The Security review covers these rows before the registry ships a second product.

## Code changes

A series of small PRs, each with tests that pin its invariant.

1. **Registry, Coder only.**
   `products.mjs`, its validation and tests, CODEOWNERS, and the publisher reading Coder's values from it.
   No behavior change: every publish resolves to today's repository, docs root, and ref policy.
2. **Manifest and router.**
   `product_<slug>` items, the `products` map, `resolveRoute`'s product step, the per-product miss fallbacks, and the reserved-slug checks in the Coder sync.
   No behavior change while no product item exists.
3. **Archive and cleanup.**
   The `products/<slug>/<sha>` prefix shape and cleanup of unreferenced product prefixes.
4. **Publisher and reconciler.**
   The `product` input, per-product ref policy, base path and site URL, run name and concurrency, and the reconciler's product loop.
5. **Product builds and code-server's corpus.**
   The root-laid-out product build, `rootTitle` and `sourceLink` from the registry, doctoc stripping, and a strict sync of code-server.
   Register code-server with `listed: false`.
6. **Product switcher.**
   `ProductSwitcher`, its placement, and the axe pass over a fixture build with two products.
7. **Threat model.**
   The rows in "Security", reviewed by Security; this can land with PR 1 or before PR 5.

## coder.com changes

- Remove the `NOT_CODE_SERVER` carve-outs in `next.config.js` (the rewrites, the header rules, and the trailing-slash rule) and the code-server entry in `src/proxy.ts`, so `/docs/code-server/*` goes to the router like the rest of `/docs`.
- Add `/docs/code-server/sitemap.xml` to `robots.txt` and drop `docs-sitemap.xml`.
- After a soak: delete the classic renderer, the code-server `llms.txt` handlers, and the code-server path of the Algolia docs webhook.
  That leaves coder.com with no docs renderer.

Reverting the coder.com change is the rollback until the soak ends, as it was for the `/docs` cutover.

## Rollout

1. Merge PRs 1 to 4; nothing a reader can see changes.
2. Merge PR 5; the reconciler publishes code-server to the `docs` site, still unlisted and unreachable from coder.com.
3. QA on the router host, `https://coder-docs.coderite.app/docs/code-server/`: every page in code-server's manifest, the twins, `llms.txt`, the sitemap, search, and the GitHub links.
4. Merge the coder.com change; smoke `/docs/code-server/` and `/docs/code-server/termux/`, the two code-server pages coder.com's smoke test already checks, in both their slash and slashless forms.
5. Merge PR 6 and set `listed: true`; the reconciler republishes Coder's `main` and lines with the dropdown.
6. After the soak, delete coder.com's classic renderer.

## Later: Xum and Blink

- **Xum** publishes from `coder/xum` `docs/` in Mintlify format (`docs.json`, `.mdx` pages using `Accordion`, `Note`, `Warning`, `Info`, `Card`, and `Tip`).
  It needs the Mintlify adapter, its owners' agreement, and a decision on its current docs domain.
- **Blink**'s docs are not public today, so it is out of scope until they are.

## Risks

- **A slug collides with a future Coder page.**
  The Coder sync fails, so the collision is caught before publish; resolving it is a URL decision.
- **A product's content breaks the strict sync.**
  That product's publish fails and its last good build keeps serving, because the manifest changes only after a good publish.
- **Trailing slashes.**
  The engine's canonical URLs end in `/`, and coder.com's classic code-server URLs do not.
  Both forms must answer after the coder.com change; QA step 4 checks this.
- **Old tags.**
  Tags published before a product is listed never show it in the dropdown.

## Open questions

- Do the code-server and Xum owners agree to their docs moving here, and who approves their content issues?
- Should the dropdown list come from the router at runtime, so old tags show new products?
- Cross-product search: how to rank across indexes, and whether loading a second index on first search is acceptable.
- The dispatch-token design for release-time publishing, shared with coder/coder.
- Global Config size limits as products are added (not checked).
