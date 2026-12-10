# @coder/docs-router

The router is the production deployment readers reach through coder.com's `/docs` rewrite.
It reads the version manifest from Global Config and answers every request from the version the manifest names; `/versions.json` publishes the manifest without deployment URLs.
`/versions.json` also carries a `banner` field, the beta banner switch, read by the docs builds at runtime.
A miss is answered with the docs site's own not-found page from the archive; the router's own pages are a plain-HTML 404, shown only when no archive carries that page, and a placeholder root shown only when no mainline is published, both from `lib/pages.ts`.

Every request is answered by a route handler; the router has no middleware:

- `app/versions.json/route.ts` serves `/versions.json` at the root.
- `app/releases.json/route.ts` serves `/releases.json` at the root: the release schedule the Releases page refreshes its build-time table from (refer to "Release schedule" below).
- `app/[[...path]]/route.ts`, the catch-all, serves every version from the Blob store, the archive's not-found page on a miss, the router's own plain 404 and placeholder pages, and the router's own routes when they arrive under a configured base path.

Vercel's CDN never caches a response produced by middleware, whatever its `Cache-Control`, which is why the archive is served from a route handler: its response is cached per its own `Cache-Control` and carries `x-vercel-cache`, so the router's own edge answers repeat requests.
Every cacheable response carries its rule twice, as `Cache-Control` and as `CDN-Cache-Control`: with `Cache-Control` alone Vercel consumes `s-maxage` and `stale-while-revalidate` at the router's edge and forwards only `public, max-age=0`, which would leave coder.com's edge in front nothing to cache on; `CDN-Cache-Control` is forwarded unmodified and makes Vercel pass `Cache-Control` through as is, so readers and every hop see the same headers.
The static `app/versions.json/route.ts` takes precedence over the catch-all, as Next's routing guarantees for a static segment; `lib/archive-handler.test.ts` and the smoke test both exercise the split.

## Routing rules

- `/v<line>/...`, `/@v<tag>/...`, and `/@main/...` go to that line, tag, or `main`, read from the segment its manifest entry's `layout` names: `versionSegment(id)` for `layout: "canonical"`, `@<id>` for an entry published before the field existed.
- `/v<mainline>/...` goes to the mainline with the prefix stripped, because the mainline is built at the root.
- Beta's old `/@<line>/...` and `/@<tag>/...` forms serve the same way while any entry still has no `layout`, and are a miss once every entry has one.
  Nothing redirects between these forms.
- The classic site's `/@v<line>/...`, `/@release%2F<line>/...` and `/@release/<line>/...` forms, for a line the manifest carries, get a 301 to `/v<line>/...` with the rest of the path and the query kept (`classicVersionRedirect`).
  The `Location` is path-absolute, so the reader stays on coder.com, and the 301 carries the same short-lived cache rule as a page.
  The checks for `//`, a backslash and an unsafe segment run first, and a classic form with an unsafe segment anywhere after it is a miss.
  The proxy in front must forward `%2F` in the first segment as it came: coder.com's rewrite to the router allowlists the path's characters, and `%` has to be allowed for the `@release%2F<line>` form.
- Any other path, including `/_next/*` and images, goes to the mainline.
- Unknown versions in any form, a `v<major>.<minor>` segment the manifest lacks, a version segment with an encoded dot, slash, or backslash, and a classic-only form for a line the manifest lacks are a miss, answered with the mainline's not-found page (below).
- `ROUTER_BASE_PATH` (for example `/docs`) is stripped before matching and kept in the archive key.
- A path containing `//` or a backslash is rejected outright.
- Under a configured `ROUTER_BASE_PATH`, the router's own routes move under it too: `<basePath>/versions.json` and `<basePath>/releases.json` (each also with a trailing slash) serve their documents, and `<basePath>/favicon.ico` (any case) is the plain 404, all without reading the manifest.

Assets are routed, not excluded: a page from version 2.36 loads chunks that exist only in 2.36's archive, so every non-mainline version build sets `assetPrefix` to its own version segment (`/v2.36`, `/@v2.36.4`, `/@main`).

## Trailing slashes

Every page is linked, listed in the sitemap and named canonical without a trailing slash (`/docs/install`, `/docs/v2.38`, and `/docs` for the home page).
The router serves a page's bare path and its slash form alike with a 200 and never redirects between them (`skipTrailingSlashRedirect` stays on): coder.com owns the trailing-slash redirect for the whole domain, `/docs` included, so a router redirect in either direction could only loop against it, and direct router hits and previews, which coder.com's redirect does not cover, keep working in both forms.
The current export is built with `trailingSlash: false`, and the build moves each `<page>.html` to `<page>/index.html`, so its archive has the same page layout as the older archives exported with `trailingSlash: true`.
Next's client asks for a page's navigation payload at `<page>.txt`, which the export writes beside the page, and for a version root at `<root>.txt`, outside the root's own directory.
The build keeps a version root's payload at `<root>/index.txt`, so the handler reads `<basePath>.txt` and `<basePath>/<version segment>.txt` from there (`rootPayloadPath` in `lib/paths.ts`).
coder.com forwards only `/docs` and `/docs/*`, so `/docs.txt` reaches the router only if coder.com proxies it too; until then a client-side navigation to the home page falls back to a full page load, which still works.
An older archive keeps its slash links and its `<page>/index.txt` payloads, which its client requests by their own paths.

## Redirects

Redirects come from two places: each version's own rules, and the engine's static `redirects.json`.
The static file keeps the URL-scheme rules (`/docs/coder-oss`, `/docs/coder`, `/docs/v1`, `/docs/v2`, code-server, and the classic `@v` forms), which no version's content can own.
Its older content rules stay until each version's own file is live, and are then removed.

### A version's own rules

A version's rules are its `docs/redirects.json` from the `coder/coder` commit it was built from, validated at publish and stored as `_redirects.json` at its archive prefix root, beside `_publish.json` (`apps/docs/README.md`, "Version redirects").
`parseVersionRedirectsArtifact` in `@coder/docs-manifest` reads it back as strictly as the publisher wrote it, because the build job that produced it compiles untrusted content; an object that fails the check is logged and treated as absent.
An object over the 1 MiB cap (`MAX_VERSION_REDIRECTS_BYTES`) is not read past the cap: it is logged with its archive prefix and the size the store reported, and the version gets no rules of its own.
The object is `{"version":1,"rules":[{"source","destination","permanent"}]}`, with routes relative to the version's docs root.
A request path is matched relative to that root, ignoring one trailing slash: `/v2.38/a/b` and `/@main/a/b` match `a/b`, and so does `/a/b` on the mainline served at the root.
Matching is case-insensitive, as for the static rules, so `/v2.38/A/B` matches `a/b` too; the part a wildcard matched keeps the request's case.
A rule applies only on a miss, after the archive has been asked for the page, so a page always wins over a rule.
Rules are tried in file order and the first match wins.
A source ending in `/*` matches the prefix itself and everything beneath it; a destination ending in `/*` takes the part the source's `*` matched, and an empty match gives the destination prefix.
The destination is the same version's route, `/` for its docs root, or an allowlisted external URL (`https://github.com/coder/` or `https://coder.com/`), the only `Location` the router sends off site.
A non-wildcard route destination may end in one `#fragment`, which stays in the `Location` after the query; the probe is for the route only.
Chained rules are followed for up to three hops, a loop or a longer chain is not followed, and a chain is temporary when any of its rules is.
A rule that only changes the case, such as `Foo` to `foo`, ends the chain at its destination rather than counting as a loop.
The status is 308 for a permanent rule and 307 otherwise.
An internal destination redirects only when that version's archive has the page, probed as for the static rules below; the docs root always exists and is not probed.
An external destination is not probed, and its `Location` drops the request's query, since an allowlisted URL carries none.
The path checks (`//`, a backslash, an unsafe segment) run before any matching, and a path with a segment outside `[A-Za-z0-9._-]` matches no rule.
Order on a miss under a version prefix: the archive page, the dotted-slug redirect below, the version's own rules, then the static rules below; a path no archive object can have ("Serving the Blob archive") goes straight to the static rules.
For the mainline served at the root, Next answers the static rules before the handler runs, so the order there is the static rules, the archive page, the dotted-slug redirect, then the version's own rules.
Where both sets have a rule for the same source and disagree, the two URL forms of a mainline page can then land in different places, until the static content rules are removed.
A version whose own rule matched but whose destination page is missing falls through to the static rules, which keeps links working while both sets exist; with no static match it gets its not-found page.

The router loads the object once per archive prefix and keeps it for ten minutes, which bounds how long a warm instance serves old rules after a forced tag republish rewrites the prefix in place.
A prefix with no object (published before this existed) is asked again after a minute, so a republish that adds one is picked up; until then the version behaves as before, with only the static rules.
An object that fails the check is also asked again after a minute, but one over the size cap is kept as no rules for the full ten minutes, so an oversized object is not fetched again every minute.
A store failure while reading the object is not cached: the reader gets the version's not-found page with `cache-control: no-store`, as for a failed probe, and the static rules still run.
`lib/version-redirects.test.ts` covers it.

### Dotted slugs

The classic site keeps a version number's dots in a page's URL (`/install/releases/esr-2.24-2.29-upgrade`), while the sync's slugs collapse them to dashes (`esr-2-24-2-29-upgrade`).
On a miss, a path with a plain segment holding a digit, a dot and a digit gets a 308 to the same path with that segment slugged, in the same version and with the query kept, when that version's archive has the page; a Markdown twin keeps its `.md`.
A missed Markdown twin (`<page>.md`) of a page that moved gets a redirect to the new page's twin, so an agent that asks for an old URL's Markdown gets Markdown rather than a 404 or the HTML page.
The page path goes through the version's own rules, then the static rules below (chains included), with the rule's status and the query kept and the fragment dropped; a move to a version's root goes to its `index.md`.
It redirects only when that version's archive has the new twin; otherwise the twin gets the not-found page, and no rule is tried on the twin path itself, so a wildcard rule never sends a twin to an HTML page.
An external destination is never followed, and a version's own external rule for the page ends the search as it does for the page, so a twin never lands on site when its page goes off site.
Other dotted paths, such as a missed `logo.png`, are not probed again.
This covers every such page on every line without a rule per page (`dottedSlugPath` in `lib/dotted-slugs.ts`, covered by `lib/dotted-slugs.test.ts`).

### The static rules

`redirects.json` holds the redirects for retired docs URLs, in the same shape as coder.com's `redirects.json` and rooted at `/docs`.
`next.config.ts` swaps `/docs` for `ROUTER_BASE_PATH` in every source and every on-site destination, so the same file serves whatever base path the deployment is given; absolute destinations are left alone.
Next answers these before any route handler, and lets every source match its trailing-slash form, so a rule never needs a slash variant.
Rules are evaluated in order and the first match wins: keep a specific rule above any wildcard rule that would also match it.
A rule carries only `source`, `destination`, and `permanent` or `statusCode`, and an on-site destination carries no query: `docsRedirects` refuses anything else (`has`, `missing`, `basePath`, `locale`), because the runtime matcher below would ignore it and disagree with Next.

Prefer one pattern rule over several literal ones:

- Siblings with one destination: `/docs/templates/:page(tutorial|tour)` to `/docs/tutorials/template-from-scratch`.
- Siblings that keep their slug under a new parent: `/docs/cli/:command(port-forward|server|ssh)` to `/docs/reference/cli/:command`.
  A captured parameter also works inside an absolute destination, such as `https://github.com/coder/coder/blob/main/:page.md`.
- A section that moved as a whole: `/docs/networking/:path([A-Za-z0-9._-]+)*` to `/docs/admin/networking/:path*`, which also covers the section's own index.
- An optional segment: `/docs/:version(@main)?/about/contributing` matches with and without `@main`.

Every parameter in a source has an allowlist pattern, following Vercel's guidance on [securing redirects](https://vercel.com/kb/guide/enhancing-security-for-redirects-and-rewrites): an alternation of literal slugs, a version pattern, or the segment pattern `[A-Za-z0-9._-]+`.
Never use `(.*)`, `.+`, or a bare `:name` or `:name*`, whose default pattern accepts `@`, `%`, and backslashes.
A wildcard repeats the segment pattern (`:path([A-Za-z0-9._-]+)*`) rather than allowing `/` inside it, so it cannot capture an empty segment: with a match-anything pattern, `/coder-oss//evil.example` redirected to `//evil.example` under an empty base path, a link to another site.
A parameter never goes into the host of an absolute destination, only into its path.
`lib/redirects.test.ts` enforces all three.

A parameter's pattern cannot contain a capturing group, so write `(?:...)` inside it, and double every backslash in JSON.
An optional parameter cannot be used in a destination (Next fails to compile it when it is absent); use a `*` wildcard instead.

Next matches the rules against the request path as is, so an unversioned rule never fires under a version prefix.
The catch-all handler covers that case at runtime, on a miss only: for `/v<line>/<old>`, `/@v<tag>/<old>` or `/@main/<old>` (and beta's old `@<id>` forms while they serve), it matches `/<old>` against the same rules with Next's own matcher (`redirectMatcher` in `lib/redirects.ts`) and redirects to the version's canonical prefix plus the new path only when that version's archive has the new page.
The redirect keeps the rule's status as Next does: 308 for a permanent rule, 307 for a temporary one, or its `statusCode`.
Chained rules (`/v2/:slug*` to `/:slug*`, then a rule for that page) are followed for up to three hops, and only the final target is probed; a chain any longer, or a loop, is not followed, and a chain with any temporary rule is temporary.
If the store fails while probing, the reader gets the version's not-found page with `cache-control: no-store`, so the edge does not keep a 404 for a page that redirects.
A version that still has the old page serves it, since the archive is read first; a version that lacks the new page gets its not-found page.
Only on-site destinations without a version prefix apply there; a rule written for a version prefix, or one that leaves the docs, never does, and the path checks run before any matching.
`lib/versioned-redirects.test.ts` covers it.

The code-server rules send every old code-server URL to the unversioned page under `/docs/code-server`, since only the current build carries code-server's docs: `latest` and `main` permanently, and `v3`, a code-server release (`v4.106.3`), an `@<ref>`, or a docs version segment in front of `code-server` temporarily.
The version-segment rule is a static rule, so it fires before the archive is read, and the mainline's own `/v<mainline>/code-server/...` alias redirects to the unprefixed page too rather than serving it.

`lib/redirects.cases.json` lists every URL the rules must handle and where it must end up; `lib/redirects.test.ts` follows each one, with and without a trailing slash, through Next's own matcher and fails on a loop.
Add a case for every new rule.
`ROUTER_BASE_PATH` is read at build time for the redirects, so it is declared in `turbo.json` for the router build.

## Serving the Blob archive

Every manifest deployment is a private Blob archive prefix: its host ends in `.blob.vercel-storage.com`.
The router recognises it by that host suffix and serves the request directly from the store.
An item whose deployment is any other origin, such as one written before every version moved to the archive, is treated as unpublished and answered like an unknown version; the router never fetches from it.
The object key is the deployment's own path prefix (its pathname, without the origin) joined with the request path mapped the same way a version's build output is published: a directory path serves its `index.html`, a page path without a trailing slash serves that same `index.html`, and files map to themselves.
Every version's pages are published as `<page>/index.html`, whichever `trailingSlash` setting its export used, so the one mapping serves new and old archives alike ("Trailing slashes", below).
Only `GET` and `HEAD` are served this way; any other method gets a 405 with `Allow: GET, HEAD`, and a `HEAD` gets the same headers as a `GET` with no body.
A path with an unsafe segment (`.`, `..`, or a percent-encoded slash, dot, or backslash) is rejected before the store is ever asked and answered like a miss.
A path no archive object can have is answered with the router's plain 404 (`lib/pages.ts`), with its short-lived cache rule, and nothing is read from the store: a segment that starts with a dot (`.env`, `.git`, `.well-known`, `....`), or a key whose extension is not in `ARCHIVE_EXTENSIONS` (`.php`, `.sql`, `.sh`).
`couldBeArchiveObject` in `@coder/docs-manifest` decides it from the same extension table `contentTypeFor` uploads with, so the router serves every extension the publisher writes and no other; an extensionless path is a page and is read as before.
Scanner traffic asks for such paths in bursts, and every miss the store answers counts towards the rapid 4xx responses for which Vercel's edge challenges the function's address, after which every read from that instance fails with a 403 until the challenge lifts.
Such a path is not logged, gets no dotted-slug probe, and does not read the version's own rules or not-found page, since no version rule's source has such a segment; the static rules below still apply under a version prefix, where `/v2.38/install.sh` redirects to `/v2.38/install`, and their probe is refused the same way when the destination is another such path.
The extension filter cannot tell a scanner's `/login` or `/config.json` from a real page or file, so the router also checks each version's object index, the `_objects.json` its upload writes once every object is in place, listing every key under the prefix.
A key the index does not list is a miss without a store read, and that covers the request itself and every probe for a moved page, a dotted slug, or a Markdown twin; the version's rules and not-found page are read as before.
The version's own `_next/static/` assets, at the prefix root or right after the version segment, skip the check, because an in-place republish uploads new ones before it rewrites the index.
`lib/object-index.ts` reads the index once per prefix and asks for it again each minute with its ETag, so an unchanged index is not sent twice, and holds at most 8 versions' keys per instance, least recently used dropped first; a version with no usable index takes no place in that bound, so it is not read again before its own retry interval.
The minute bounds how long a key that a republish adds under the same prefix, such as the previous mainline's pages under its version segment, is still refused after the upload finishes.
A refused key's not-found page carries the short-lived cache rule (`s-maxage=60, stale-while-revalidate=300`), so the edge can keep serving a newly listed key's 404 for about one more revalidation after the index refreshes.
The check fails open, unlike the rest of the router: a version with no index (published before it existed), an index over 16 MB or in an unknown format, and a store failure reading it all leave every key to the store as before, since refusing every key would take that version offline.
An absent or invalid index is asked for again after a minute, an oversized one after 10 minutes, and a failed read after 10 seconds; a failed refresh keeps the keys it had.
Every other miss — an object the store does not have, an unknown version id, an unsafe segment, or a path outside the base path — is answered with status 404 and the docs site's own not-found page, which every version's export writes as `_not-found/index.html` under the base path (never under the `@<id>` segment) and which renders inside the docs shell with the sidebar.
A miss inside a known version serves that version's own not-found page, so the sidebar is the version the reader was in; an unknown version, a miss on the mainline, or a version whose archive has no such object serves the mainline's.
The router's plain-HTML 404 (`lib/pages.ts`) remains only when no archive carries the object: no mainline is published, or the archive was laid out without it.
An archive published before the docs site shipped its own not-found page still carries the object, as Next's default not-found page outside the docs shell, and serves that until the version is republished.
A store failure while reading the not-found page also degrades to the plain 404, never to a 500 or a 503: the reader asked for a page that does not exist, and a 404 is still the answer.
The not-found page is never redirected to, and it carries the same security headers and the same short-lived cache rule a page does, so a probe for a missing page is answered from the edge; it carries no `ETag`, since a validator on a 404 body would let a client's `If-None-Match` for the missing URL turn into a 304 that says nothing about the page it asked for.
Every 200 and 304 response carries the same security header set `apps/docs/vercel.json` applies to its own output — `X-Content-Type-Options`, `Referrer-Policy`, and `Content-Security-Policy` (the page policy for `.html` objects only; every other object, `.svg` in any letter case included, gets `sandbox; frame-ancestors 'self'`, so a script inside one never runs on this origin) — plus a cache rule: `public, max-age=31536000, immutable` for a `_next/static/` asset that is the version's own build output (immediately under its prefix, or under at most two more segments — a base path and the `@<id>` segment) and `public, max-age=0, s-maxage=60, stale-while-revalidate=300` for everything else: browsers revalidate on every use, while the edges in front of the router keep a copy for a minute and serve it while refreshing, so a reader is answered from the nearest edge rather than by a function call and a store read.
The project's `vercel.json` adds `Permissions-Policy` (camera, microphone, geolocation, payment, and USB all denied), `X-Frame-Options: SAMEORIGIN`, and `Cross-Origin-Opener-Policy: same-origin` to every response the router sends, since no handler sets those names, and keeping them in config avoids adding handler code that would duplicate what `vercel.json` already sends.
The plain 404 and the placeholder page carry their own `Content-Security-Policy`, `default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'`, because they run no script and load nothing and their one style is an inline attribute.
While the router's own `DOCS_ANALYTICS` is `1`, a page's `Content-Security-Policy` also allows coder.com's consent manager and tag manager, as `docsContentSecurityPolicy` in `@coder/docs-config` builds it; `apps/docs/README.md` ("Analytics") describes the flag.
`Content-Type` and `ETag` come straight from the blob on a 200; a 304 (a client's `If-None-Match` matched the blob's ETag) carries no `Content-Type` at all, since the value it would otherwise reuse cannot be trusted to still be right and some caches would adopt it.
An empty `ETag` from the store is omitted rather than echoed.
Both the archive's not-found page and the plain 404 carry the same short-lived cache rule as a page, so a probe for a version that is not published is answered from the edge too; a version published after that is visible within the minute the manifest cache already imposes.
The 503 is never cached.
A store read that fails with 429, 500, 502, 503, or 504 is asked again up to twice, after a jittered wait of 100 to 200 ms and then 200 to 400 ms, because the store answers these in short bursts for reads that succeed moments later, with any credential.
A 403 is not retried: it comes from that challenge, which a retry from the same instance cannot pass, and each retry adds another 4xx from its address.
Each retry logs `docs-router: archive read retry` with the status, the attempt, and the key; a read that still fails logs `docs-router: archive read failed` and gets the 503.
A key refusal (400 or 414), a 403, a miss, any other status, and a read whose client has disconnected are never retried.
An attempt that has not answered with its status and headers within `STORE_ATTEMPT_TIMEOUT_MS` (4 seconds) is cancelled and retried the same way, logged with the status `timeout`, because the store occasionally leaves one read hanging while the next succeeds at once.
A store read that has not answered within `STORE_HEADERS_TIMEOUT_MS` (10 seconds) is cancelled and answered with that 503 too; that limit spans every attempt and the waits between them.
Neither limit applies to the body, so a large object such as the search index streams for as long as it takes.
A client that disconnects cancels the store read, body included, and is not logged as a store failure.
Reads go through the Blob store's own CDN cache (the SDK's default, rather than `useCache: false`, which would fetch from origin storage on every miss at the router's edge): the publisher uploads every archive object with a one-year TTL, since a key under `versions/<id>/<sha>/` never changes content, and the one in-place rewrite (an emergency tag republish) is covered by the store's overwrite propagation, which Vercel documents at up to 60 seconds regardless of the object's TTL.
The store is connected to the router project, so the SDK authenticates with OIDC; the router sets no token variable of its own.
Connecting a store to a project is what supplies both `BLOB_STORE_ID` and the OIDC credential the SDK reads on its own; nothing under `apps/router` names either one.

### The retired bypass secret

`ARCHIVE_PROTECTION_BYPASS_SECRET` is retired.
It was the stitched `coder-docs` deployment's Protection Bypass for Automation secret, which the router sent upstream while seeded items still pointed at that deployment.
Every version now serves from the archive, and the router no longer reads the variable.
Delete the variable from the router project if it is still set.
The `coder-docs` project is now the `/docs` router (`README.md`, "Vercel projects"), so regenerate its bypass secret before it serves, and the old value opens none of its previews.

## Environment

| Variable                      | Purpose                                                                                              |
| ----------------------------- | ---------------------------------------------------------------------------------------------------- |
| `DOCS_VERSIONS_GLOBAL_CONFIG` | Connection string of the `docs-versions` store, created when the store is connected to this project  |
| `ROUTER_BASE_PATH`            | Optional base path                                                                                   |
| `DOCS_GITHUB_TOKEN`           | Optional read-only GitHub token for `/releases.json`; without it, requests share the anonymous limit |
| `DOCS_ANALYTICS`              | Optional; `1` widens a page's `Content-Security-Policy` for coder.com's analytics (the `/docs` site) |
| `SENTRY_DSN`                  | Optional; reports store read failures to Sentry (below); unset, nothing is reported                 |

The manifest is fetched once per isolate per 60 seconds with one `getAll()`; a failed refresh keeps serving the last good copy.

The archive store itself has no entry in the table above: it must be connected to the router project the same way the manifest store is, and Vercel then injects `BLOB_STORE_ID` and `VERCEL_OIDC_TOKEN` for the `@vercel/blob` SDK to read on its own, so no variable is set by hand.
A router deployed without that connection still serves `/versions.json`, but every version request fails, logging `docs-router: archive read failed` and returning the same 503 a manifest outage would.

### Store failure reports

The two store read failures readers notice, `docs-router: archive read failed` (the 503) and `docs-router: not-found page read failed` (the plain 404), are also reported to Sentry as `docs-router: store read failed`.
`SENTRY_DSN` is set on the `coder-docs` project for Production only; without it the SDK is never started and nothing is reported.
Sentry runs on the server only, from `instrumentation.ts`, with no tracing, no browser SDK and no change to any response or `Content-Security-Policy`.
Every report carries one fixed fingerprint, `docs-router-store-read-failure`, so a burst of failures of either kind is one Sentry issue with a count, and the Slack alert is a Sentry metric alert on that issue's project rather than one message per failure.
A report carries only the tags `failure.kind` (`archive-read` or `not-found-page-read`), `store.status` (the store's HTTP status, `timeout` when the store did not answer within either of the router's timeouts, or `unknown`) and `vercel.region`, plus the error's class name.
It never carries the path, the key, the query, the error's message, breadcrumbs or request data, since a request path is attacker-chosen text; `beforeSend` drops every other field and every other event.
Each instance sends at most one report per kind per minute, and the log line still records every failure.
A report is flushed after the response with Next's `after`, within 2 seconds, and a failure to report never changes the response.
`lib/store-failure-report.ts` holds it, covered by `lib/store-failure-report.test.ts` and `lib/archive-handler.test.ts`.

## Release schedule

`/releases.json` is `fetchReleaseSchedule` from `@coder/docs-config`: coder/coder's GitHub releases, its latest release, and `scripts/release_channels/esr_versions.txt` on `main`, built into the rows the Releases page shows.
A minor that is released but sits above mainline, such as a new release before the release team promotes the previous one, is listed as `pending` and shown to readers as Development.
It is fetched once per isolate per hour, and the response is cached for an hour at every hop (`s-maxage=3600, stale-while-revalidate=86400`), so GitHub sees a handful of requests an hour at most.
A failed refresh keeps serving the last good copy and is not retried for a minute, so a GitHub outage costs at most one request a minute per isolate; with no copy at all the answer is an uncached 503, and the page keeps the table it was built with.

## Standing it up

Export these once, in the shell every command below runs in.
`create`, `write`, and `show` all read `VERCEL_TOKEN` and `VERCEL_TEAM_ID`; `write` and `show` also read `DOCS_VERSIONS_GLOBAL_CONFIG_ID`; `validate` reads none of them.
When `DOCS_VERSIONS_GLOBAL_CONFIG` holds the store's connection string, `show` reads with its read token instead and needs none of the other three.

```sh
export VERCEL_TOKEN=...
export VERCEL_TEAM_ID=team_...
export DOCS_VERSIONS_GLOBAL_CONFIG_ID=... # from step 1's output
```

1. Create the store: `pnpm --filter @coder/docs-manifest manifest create --slug <slug>` (the `docs` site's is `docs-versions-new`).
   Record the printed id and export it as `DOCS_VERSIONS_GLOBAL_CONFIG_ID`.
2. In the Vercel dashboard, create or repoint the project (the `docs` site's is `coder-docs`) to build this repository with Root Directory `apps/router` and the Next.js preset, and set `ROUTER_BASE_PATH` to the site's base path.
   Turn on Deployment Protection (Vercel Authentication), with "Standard protection" once the site is public.
   Under Storage, connect the manifest store to the project and name the environment variable `DOCS_VERSIONS_GLOBAL_CONFIG`.
3. Create the archive store and connect it to this project: see `apps/docs/README.md`, "Blob stores".
   A Blob store has no retention policy to configure — an object stays until something deletes it — which is why the archive is a Blob store rather than a Vercel deployment; version content is the production content, and the router is what makes it one site.
4. Publish `main` and the release lines into the archive (`publish-version.yml`, or `republish-lines.yml` for every line at once); each publish writes its own manifest item.
5. Deploy the router (push to `main`, or `vercel deploy` from `apps/router`) and run the smoke test with the router's own bypass secret: `ROUTER_URL=... ROUTER_BYPASS_SECRET=... node apps/router/scripts/smoke.mjs`.

coder.com rewrites `/docs` to this project's domain (see `apps/docs/README.md`, "Serving through coder.com").

The `/docs` site is the `coder-docs` project, repointed at `apps/router`, with `ROUTER_BASE_PATH=/docs`, `DOCS_ANALYTICS=1`, and its own manifest and archive stores, on `coder-docs.coderite.app`.
One deployment serves one base path from one manifest and one archive.
`apps/docs/README.md`, "Standing up the `docs` site", has the commands, and "Retiring the beta site" lists what is left of the retired `/beta-docs` deployment, `coder-docs-router`.
