# @coder/docs-router

The router is the one production deployment readers will reach once the reverse proxy targets it.
Its `proxy.ts` reads the version manifest from Global Config and rewrites every request to the version deployment the manifest names; `/versions.json` publishes the manifest without deployment URLs.
It has no pages of its own beyond a 404 and a placeholder root shown only when no mainline is published.

## Routing rules

- `/@<id>/...` goes to that line, tag, or `main`, path unchanged.
- `/@<mainline id>/...` goes to the mainline deployment with the prefix stripped, because that deployment is built at the root.
- Any other path, including `/_next/*` and images, goes to the mainline deployment.
- Unknown ids fall through to the 404 page.
- `ROUTER_BASE_PATH` (for example `/beta-docs`) is stripped before matching and kept in the forwarded path.
- A path containing `//` or a backslash is rejected outright, since either could resolve against a different origin once joined with a deployment URL.
- Under a configured `ROUTER_BASE_PATH`, the router's own routes move under it too: `<basePath>/versions.json` (and `<basePath>/versions.json/`) and `<basePath>/favicon.ico` (any case) are rewritten internally back to the root-mounted `/versions.json` and `/favicon.ico` handlers before anything is proxied upstream.

Assets are routed, not excluded: a page from version 2.36 loads chunks that exist only in 2.36's deployment, so every non-mainline version build sets `assetPrefix` to `/@<id>`.

## Environment

| Variable                           | Purpose                                                                                                              |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `DOCS_VERSIONS_GLOBAL_CONFIG`      | Connection string of the `docs-versions` store, created when the store is connected to this project                  |
| `ARCHIVE_PROTECTION_BYPASS_SECRET` | The archive project's Protection Bypass for Automation secret, sent as `x-vercel-protection-bypass` on every rewrite |
| `ROUTER_BASE_PATH`                 | Optional base path                                                                                                   |

The manifest is fetched once per isolate per 60 seconds with one `getAll()`; a failed refresh keeps serving the last good copy.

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
   When S2 creates the archive project, replace the value with that project's secret.
4. Seed the store so the router can be exercised before any version is published: write an items file whose every `deployment` is the current stitched production deployment URL (from `vercel ls coder-docs --prod`), with one `line_*` per version in `apps/docs/lib/versions.ts`, `mainline` set to the latest, and `support` from the channels.
   The stitched deployment already serves every version under `/@<id>/`, so each route resolves correctly.
   Then `pnpm --filter @coder/docs-manifest manifest validate --file items.json` and `pnpm --filter @coder/docs-manifest manifest write --file items.json`.
5. Deploy the router (push to `main`, or `vercel deploy` from `apps/router`) and run the smoke test with the router's own bypass secret: `ROUTER_URL=... ROUTER_BYPASS_SECRET=... node apps/router/scripts/smoke.mjs`.
6. Confirm the archive-side setting now rather than later: on the `coder-docs-versions` project once S2 creates it, Settings → Deployment Retention must read Unlimited for every class and no team policy may override it.
   Version deployments are the production content; the router is what makes them one site.

Cutover (later, not S1): point the coder.com reverse proxy at this project's domain instead of `coder-docs`; rollback is pointing it back.
