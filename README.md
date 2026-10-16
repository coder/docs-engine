# docs-engine

The rendering engine behind Coder's documentation: the renderer, remark/rehype transforms, theme, and framework-agnostic UI components, published as a set of `@coder/*` packages.

> **Documentation content lives in [`coder/coder`](https://github.com/coder/coder) under `docs/`.**
> This repository is the engine that renders that content, not the content itself.

## Status

Work in progress.
The engine is implemented across the eight `@coder/*` packages below, each with its own tests.
The repository license is still being finalized, so nothing here is published to npm yet.

## Packages

This is a [pnpm](https://pnpm.io) + [Turborepo](https://turbo.build) monorepo.

| Package | Responsibility |
| --- | --- |
| `@coder/docs-config` | Typed configuration schema and shared content contracts |
| `@coder/docs-sources` | Versions/content providers (git refs and a local tree) |
| `@coder/docs-transforms` | remark/rehype plugins and pure content transforms |
| `@coder/docs-build` | The docs sync: materializes a provider `DocSource` as a Fumadocs content tree |
| `@coder/docs-ui` | Framework-agnostic React components (MDX map, OS-aware tabs, brand mark) |
| `@coder/docs-theme` | Fumadocs token overrides and brand CSS (CSS-only) |
| `@coder/docs-next` | Fumadocs App Router (Next.js) adapter |
| `@coder/docs-manifest` | Version manifest: Global Config item schemas, `/versions.json` assembly, request routing, write client |

Workspace dependencies: `docs-sources` and `docs-transforms` depend on `docs-config`; `docs-build` depends on `docs-config` and `docs-transforms`; `docs-next` depends on `docs-config` and `docs-ui`; `docs-manifest` depends on `docs-config`.
The other packages have no workspace dependencies.
Refer to [ARCHITECTURE.md](ARCHITECTURE.md) for the package graph, the three build targets, the content pipeline, and the recorded design decisions.

## Development

Requires Node 22+ and pnpm.

```sh
pnpm install
pnpm build      # turbo run build
pnpm typecheck  # turbo run typecheck
pnpm test       # turbo run test
pnpm lint       # oxlint and oxfmt --check
pnpm format     # oxfmt
```

## Remote cache

Remote-cache poisoning protection is **not** closed by this repo's turbo config.
Artifact signing (`remoteCache.signature`) was evaluated and rejected: the signature key is an HMAC integrity check shared by every environment that uses the cache, so a preview build holding the key can sign artifacts that production accepts — it defends against tampered or truncated artifacts, not against a legitimate-but-untrusted producer, which is exactly the preview-poisons-production scenario this needs to guard against.
Enabling it would also have broken the next Vercel deploy outright, because `TURBO_REMOTE_CACHE_SIGNATURE_KEY` is set in no Vercel environment.
This stays open with a revised direction: separate remote-cache scopes per environment (e.g. cache disabled or read-only for preview builds), so preview artifacts can never become production inputs.
The app `build` and `typecheck` tasks (`@coder/docs-site#build`, `@coder/offlinedocs#build`, and their `#typecheck` counterparts) are deliberately uncacheable (`"cache": false` in `turbo.json`): they consume the docs corpus fetched by the uncacheable `sync` task in the same run, and Turbo hashes inputs before dependencies execute, so a cached run could silently replay (or skip checking) a stale corpus on deploy.
