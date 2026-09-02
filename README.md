# docs-engine

The rendering engine behind Coder's documentation: the renderer, remark/rehype transforms, theme, and framework-agnostic UI components, published as a set of `@coder/*` packages.

> **Documentation content lives in [`coder/coder`](https://github.com/coder/coder) under `docs/`.**
> This repository is the engine that renders that content, not the content itself.

## Status

Work in progress.
The engine is implemented across the seven `@coder/*` packages below, each with its own tests.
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

Workspace dependencies: `docs-sources` and `docs-transforms` depend on `docs-config`; `docs-build` depends on `docs-config` and `docs-transforms`; `docs-next` depends on `docs-config` and `docs-ui`.
The other packages have no workspace dependencies.
Refer to [ARCHITECTURE.md](ARCHITECTURE.md) for the package graph, the three build targets, the content pipeline, and the recorded design decisions.

## Development

Requires Node 22+ and pnpm.

```sh
pnpm install
pnpm build      # turbo run build
pnpm typecheck  # turbo run typecheck
pnpm test       # turbo run test
pnpm lint       # biome lint
```

## Remote cache

`turbo.json` enables remote-cache artifact signing (`remoteCache.signature`), so preview builds cannot upload artifacts that production replays.
`TURBO_REMOTE_CACHE_SIGNATURE_KEY` must be set in the production Vercel environment (and any other environment that shares the remote cache); without it, remote cache reads and writes fail closed instead of trusting unsigned artifacts.
The app `build` and `typecheck` tasks (`@coder/docs-site#build`, `@coder/offlinedocs#build`, and their `#typecheck` counterparts) are deliberately uncacheable (`"cache": false` in `turbo.json`): they consume the docs corpus fetched by the uncacheable `sync` task in the same run, and Turbo hashes inputs before dependencies execute, so a cached run could silently replay (or skip checking) a stale corpus on deploy.
