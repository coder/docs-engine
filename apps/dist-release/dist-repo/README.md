# Coder docs engine releases

This repository holds built releases of Coder's docs engine, for building Coder's documentation.
It holds no source code.
Each release is a set of tarballs, a builder kit and a `SHA256SUMS` file.

The engine is not a general-purpose docs framework.
It isn't supported for any other use.

## Build offline docs

The builder kit builds offline docs from any `coder/coder` commit, with nothing private in it.
It needs a POSIX shell, because its `prebuild` step uses shell tests, and pnpm 10.33.2 (the kit's `packageManager` field; newer pnpm switches to it automatically).
Replace `/path/to/coder/docs` with the `docs/` directory of the commit you want, and the version with the label the export should show.

```sh
curl -fsSLO https://github.com/coder/docs-engine-dist/releases/download/v0.1.0/coder-docs-builder-0.1.0.tgz
tar -xzf coder-docs-builder-0.1.0.tgz && cd coder-docs-builder
pnpm install --frozen-lockfile
DOCS_ROOT=/path/to/coder/docs DOCS_VERSION=v2.38.1 pnpm build
tar -czf coder_docs_v2.38.1.tgz -C out .
```

`DOCS_ROOT` is any `docs/` tree on disk, so a commit with no branch or tag works.
Third-party packages come from the public npm registry, pinned by the kit's lockfile.

## Check a download

Download `SHA256SUMS` and the assets you need into one directory, then run this there:

```sh
sha256sum -c SHA256SUMS --ignore-missing
```

On macOS, run `shasum -a 256 -c SHA256SUMS --ignore-missing` instead.

## A bad release

Releases are immutable, so a bad release is superseded and never edited.

A vulnerable release is superseded by a fixed release and a GitHub Security Advisory naming the affected and fixed versions.
A release containing something that must not be downloadable is deleted by an admin after any secret is rotated.
Its tag is never reused.
