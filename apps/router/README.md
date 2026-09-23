# @coder/docs-router

The router is the one production deployment readers will reach once the reverse proxy targets it.
It reads the version manifest from Global Config and answers every request from the version the manifest names; `/versions.json` publishes the manifest without deployment URLs.
`/versions.json` also carries a `banner` field, the beta banner switch, read by the docs builds at runtime.
A miss is answered with the docs site's own not-found page from the archive; the router's own pages are a plain-HTML 404, shown only when no archive carries that page, and a placeholder root shown only when no mainline is published, both from `lib/pages.ts`.

The work is split between two pieces, by what Vercel's CDN will cache:

- `proxy.ts`, the middleware, does only what must happen before routing: rewrites.
  Under a configured base path it rewrites the router's own routes back to their root-mounted handlers, and a version whose manifest deployment is still a Vercel deployment URL is rewritten to that deployment with the bypass header.
  Everything else — every archive-backed version and every unknown id — passes through untouched.
- `app/[[...path]]/route.ts`, the catch-all route handler, serves archive-backed versions from the Blob store, the archive's not-found page on a miss, and the router's own plain 404 and placeholder pages.
  It resolves the request on its own with the same `resolveRoute`, `stripRouterBasePath`, and `routerOwnRoute` the middleware uses, so the two cannot disagree and the handler stays correct if the middleware is ever retired.

Vercel's CDN never caches a response produced by middleware, whatever its `Cache-Control`, so while the archive was served from `proxy.ts` the `s-maxage` on pages and payloads only ever produced a HIT at coder.com's edge, and every request that edge forwarded ran the function and read the store.
A route handler's response is cached per its own `Cache-Control` and carries `x-vercel-cache`, so the router's own edge now answers repeat requests; middleware still runs first on every request, but a `next()` from it does not stop the CDN from serving the handler's cached response.
Every cacheable response carries its rule twice, as `Cache-Control` and as `CDN-Cache-Control`: with `Cache-Control` alone Vercel consumes `s-maxage` and `stale-while-revalidate` at the router's edge and forwards only `public, max-age=0`, which would leave coder.com's edge in front nothing to cache on; `CDN-Cache-Control` is forwarded unmodified and makes Vercel pass `Cache-Control` through as is, so readers and every hop see the same headers the middleware used to send.
The static `app/versions.json/route.ts` takes precedence over the catch-all, as Next's routing guarantees for a static segment; `lib/archive-handler.test.ts` and the smoke test both exercise the split.

## Routing rules

- `/@<id>/...` goes to that line, tag, or `main`, path unchanged.
- `/@<mainline id>/...` goes to the mainline deployment with the prefix stripped, because that deployment is built at the root.
- Any other path, including `/_next/*` and images, goes to the mainline deployment.
- Unknown ids are a miss, answered with the mainline's not-found page (below).
- `ROUTER_BASE_PATH` (for example `/beta-docs`) is stripped before matching and kept in the forwarded path.
- A path containing `//` or a backslash is rejected outright, since either could resolve against a different origin once joined with a deployment URL.
- Under a configured `ROUTER_BASE_PATH`, the router's own routes move under it too: `<basePath>/versions.json` (and `<basePath>/versions.json/`) and `<basePath>/favicon.ico` (any case) are rewritten internally back to the root-mounted `/versions.json` and `/favicon.ico` handlers before anything is proxied upstream.

Assets are routed, not excluded: a page from version 2.36 loads chunks that exist only in 2.36's deployment, so every non-mainline version build sets `assetPrefix` to `/@<id>`.

## Serving the Blob archive

A manifest deployment whose host ends in `.blob.vercel-storage.com` is a private Blob archive prefix, not a Vercel deployment.
The router recognises it by that host suffix and serves the request directly from the store, in the route handler, instead of rewriting to it.
The object key is the deployment's own path prefix (its pathname, without the origin) joined with the request path mapped the same way a version's build output is published: a directory path serves its `index.html`, a page path without a trailing slash serves that same `index.html`, and files map to themselves.
A bare page path is never redirected to the slash form: coder.com strips trailing slashes in front of this router, so a 308 adding one back would bounce every page between the two, and Next's proxy runtime rejects a relative `Location` outright (the failure that took the site down on the first archive-backed publish).
Only `GET` and `HEAD` are served this way; any other method gets a 405 with `Allow: GET, HEAD`, and a `HEAD` gets the same headers as a `GET` with no body.
A path with an unsafe segment (`.`, `..`, or a percent-encoded slash, dot, or backslash) is rejected before the store is ever asked and answered like a miss.
Every miss — an object the store does not have, an unknown version id, an unsafe segment, or a path outside the base path — is answered with status 404 and the docs site's own not-found page, which every version's export writes as `_not-found/index.html` under the base path (never under the `@<id>` segment) and which renders inside the docs shell with the sidebar.
A miss inside a known version serves that version's own not-found page, so the sidebar is the version the reader was in; an unknown version, a miss on the mainline, or a version whose archive has no such object serves the mainline's.
The router's plain-HTML 404 (`lib/pages.ts`) remains only when no archive carries the object: no mainline is published, or the archive was laid out without it.
An archive published before the docs site shipped its own not-found page still carries the object, as Next's default not-found page outside the docs shell, and serves that until the version is republished.
A store failure while reading the not-found page also degrades to the plain 404, never to a 500 or a 503: the reader asked for a page that does not exist, and a 404 is still the answer.
The not-found page is never redirected to, and it carries the same security headers and the same short-lived cache rule a page does, so a probe for a missing page is answered from the edge; it carries no `ETag`, since a validator on a 404 body would let a client's `If-None-Match` for the missing URL turn into a 304 that says nothing about the page it asked for.
Every 200 and 304 response carries the same security header set `apps/docs/vercel.json` applies to its own output — `X-Content-Type-Options`, `Referrer-Policy`, and `Content-Security-Policy` (a stricter sandboxing policy for `.svg` files) — plus a cache rule: `public, max-age=31536000, immutable` for a `_next/static/` asset that is the version's own build output (immediately under its prefix, or under at most two more segments — a base path and the `@<id>` segment) and `public, max-age=0, s-maxage=60, stale-while-revalidate=300` for everything else: browsers revalidate on every use, while the edges in front of the router keep a copy for a minute and serve it while refreshing, so a reader is answered from the nearest edge rather than by a function call and a store read.
`Content-Type` and `ETag` come straight from the blob on a 200; a 304 (a client's `If-None-Match` matched the blob's ETag) carries no `Content-Type` at all, since the value it would otherwise reuse cannot be trusted to still be right and some caches would adopt it.
An empty `ETag` from the store is omitted rather than echoed.
Both the archive's not-found page and the plain 404 carry the same short-lived cache rule as a page, so a probe for a version that is not published is answered from the edge too; a version published after that is visible within the minute the manifest cache already imposes.
The 503 is never cached.
Reads go through the Blob store's own CDN cache (the SDK's default, rather than `useCache: false`, which would fetch from origin storage on every miss at the router's edge): the publisher uploads every archive object with a one-year TTL, since a key under `versions/<id>/<sha>/` never changes content, and the one in-place rewrite (an emergency tag republish) is covered by the store's overwrite propagation, which Vercel documents at up to 60 seconds regardless of the object's TTL.
The store is connected to the router project, so the SDK authenticates with OIDC; the router sets no token variable of its own.
Connecting a store to a project is what supplies both `BLOB_STORE_ID` and the OIDC credential the SDK reads on its own; nothing under `apps/router` names either one.
Items whose deployment is still a Vercel deployment URL are unaffected and keep going through the existing rewrite path.
`ARCHIVE_PROTECTION_BYPASS_SECRET` (see the environment table below) is used only for those items: an archive-store item never needs it, since a private Blob store has no Deployment Protection page of its own to bypass.
Once every item's `deployment` points at the archive store — after cutover, when the seeded stitched-site items are gone — `ARCHIVE_PROTECTION_BYPASS_SECRET` can be removed.

### Handling the bypass secret

The secret is a load-bearing credential while any item still points at a protected Vercel deployment: whoever holds it can read the stitched site directly, bypassing Deployment Protection.
It lives only in the router project's Vercel environment, is read from the process environment at request time, and leaves the router only as the `x-vercel-protection-bypass` request header on upstream rewrites.
The router never logs it: its four log lines record caught error objects, never headers, the environment, or request bodies.

Rotate it whenever a person who held it leaves the project, on suspicion of exposure, and otherwise every 90 days:

1. In the protected project (`coder-docs` today), regenerate the Protection Bypass for Automation secret under Settings, Deployment Protection.
2. Set the new value as `ARCHIVE_PROTECTION_BYPASS_SECRET` on the router project for Production, and redeploy the router; environment changes take effect only on a new deployment.
3. Run the smoke test (step 5 below) against production; a proxied page that returns Vercel's sign-in HTML means the router is still holding the old value.

At archive cutover, remove the variable from the router project rather than rotating it.

## Environment

| Variable                           | Purpose                                                                                                              |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `DOCS_VERSIONS_GLOBAL_CONFIG`      | Connection string of the `docs-versions` store, created when the store is connected to this project                  |
| `ARCHIVE_PROTECTION_BYPASS_SECRET` | The seeded stitched-site deployment's Protection Bypass for Automation secret, sent as `x-vercel-protection-bypass` only for items whose `deployment` is still a Vercel deployment URL |
| `ROUTER_BASE_PATH`                 | Optional base path                                                                                                   |

The manifest is fetched once per isolate per 60 seconds with one `getAll()`; a failed refresh keeps serving the last good copy.

The archive store itself has no entry in the table above: it must be connected to the router project the same way the manifest store is, and Vercel then injects `BLOB_STORE_ID` and `VERCEL_OIDC_TOKEN` for the `@vercel/blob` SDK to read on its own, so no variable is set by hand.
A router deployed without that connection still serves mainline and Vercel-deployment versions normally; only a request for an archived version fails, logging `docs-router: archive read failed` and returning the same 503 a manifest outage would.

## Standing it up

Export these once, in the shell every command below runs in.
`create`, `write`, and `show` all read `VERCEL_TOKEN` and `VERCEL_TEAM_ID`; `write` and `show` also read `DOCS_VERSIONS_GLOBAL_CONFIG_ID`; `validate` reads none of them.

```sh
export VERCEL_TOKEN=...
export VERCEL_TEAM_ID=team_tGkWfhEGGelkkqUUm9nXq17r
export DOCS_VERSIONS_GLOBAL_CONFIG_ID=... # from step 1's output; export it before step 4
```

1. Create the store: `pnpm --filter @coder/docs-manifest manifest create --slug docs-versions`.
   Record the printed id and export it as `DOCS_VERSIONS_GLOBAL_CONFIG_ID` before step 4.
2. In the Vercel dashboard, create the project `coder-docs-router` from this repository with Root Directory `apps/router` and the Next.js preset.
   Turn on Deployment Protection (Vercel Authentication) for all deployments.
   Under Storage, connect the `docs-versions` store to the project and name the environment variable `DOCS_VERSIONS_GLOBAL_CONFIG`.
3. Set `ARCHIVE_PROTECTION_BYPASS_SECRET` to the Protection Bypass for Automation secret of whichever project the seeded deployments belong to.
   For the smoke test below that is the stitched `coder-docs` project, which sits behind Deployment Protection, so without the secret every proxied request would receive Vercel's sign-in page instead of a docs page.
   The archive is a private Blob store, not a separate protected project, so once real versions are published into it this secret is only ever exercised for the remaining seeded items that still point at `coder-docs` (see `apps/docs/README.md`, "Blob stores", for how the archive store itself is created and connected).
4. Seed the store so the router can be exercised before any version is published: write an items file whose every `deployment` is the current stitched production deployment URL (from `vercel ls coder-docs --prod`), with one `line_*` per version in `apps/docs/lib/versions.ts`, `mainline` set to the latest, and `support` from the channels.
   The stitched deployment already serves every version under `/@<id>/`, so each route resolves correctly.
   Then `pnpm --filter @coder/docs-manifest manifest validate --file items.json` and `pnpm --filter @coder/docs-manifest manifest write --file items.json`.
5. Deploy the router (push to `main`, or `vercel deploy` from `apps/router`) and run the smoke test with the router's own bypass secret: `ROUTER_URL=... ROUTER_BYPASS_SECRET=... node apps/router/scripts/smoke.mjs`.
6. Create the archive store and connect it to this project: see `apps/docs/README.md`, "Blob stores".
   A Blob store has no retention policy to configure — an object stays until something deletes it — which is why the archive is a Blob store rather than a Vercel deployment; version content is the production content, and the router is what makes it one site.

Cutover (later, not S1): point the coder.com reverse proxy at this project's domain instead of `coder-docs`; rollback is pointing it back.
