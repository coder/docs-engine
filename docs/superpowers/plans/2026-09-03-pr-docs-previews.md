# Pull Request Docs Previews (S4) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every commit on a coder/coder pull request that touches `docs/` gets a protected preview of its own docs, built by `apps/offlinedocs`, published to a dedicated Vercel project only after someone with write access approves the run, with the URL kept in one comment on the pull request.

**Architecture:** A reusable GitHub Actions workflow in docs-engine (`docs-pr-preview.yml`) does the whole job: check out the engine at its own pinned commit and the pull request's `docs/` tree, build the single-version static export with `apps/offlinedocs`, lay the export out as a Build Output API directory, upload it with `vercel deploy --prebuilt` to the `coder-docs-pr-preview` project, and upsert the URL comment.
A thin caller workflow in coder/coder invokes it on `pull_request` for same-repo branches.
The job binds to a GitHub Environment named `docs-preview` in whichever repository runs it, so required reviewers gate the build itself, and the Vercel secrets exist only inside that environment.

**Tech Stack:** GitHub Actions (reusable workflows, environments), Depot runners, pnpm 10 + turbo 2, Next.js static export via `@coder/offlinedocs`, Vercel CLI 59 with the Build Output API v3, `gh` CLI for the comment upsert, `node:test` for the script tests.

**Spec:** `docs/superpowers/specs/2026-09-03-per-version-publishing-platform-design.md`, section "5. Pull request previews from coder/coder (sub-project S4)", plus "Security summary" and "Testing".

## Global Constraints

- The build of pull request content runs only after approval: the single job that builds and deploys is bound to the `docs-preview` environment, and nothing that reads the pull request's `docs/` runs outside it.
- The environment's required reviewers are people with write access to the repository running the workflow.
- Vercel credentials (`VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`) live only as `docs-preview` environment secrets, never as repository secrets.
- Previews deploy only to the Vercel project `coder-docs-pr-preview`, which keeps Deployment Protection on (Standard Protection, Vercel Authentication).
  Never the `coder-docs` project.
- Fork pull requests are never built: the caller skips when `github.event.pull_request.head.repo.fork` is true.
- One preview per pull request head: the caller sets `concurrency` keyed on the pull request number with `cancel-in-progress: true`.
- The preview is a single version with no version picker, built from a directory (`DOCS_ROOT`), never from a git provider.
- The runner has at least 16 GB of memory: `depot-ubuntu-22.04-4` (4 CPUs, 16 GB) when the repository owner is `coder`, `ubuntu-latest` otherwise.
- Every third-party action is pinned to a full commit SHA with the version in a trailing comment, matching `.github/workflows/ci.yml`; the Vercel CLI is pinned to `59.3.0`.
- Workflow inputs and event data never appear inside a `run:` script as `${{ … }}`; they pass through `env:` and are shape-validated before use.
- Committed files carry no issue-tracker identifiers.
- Markdown is written one sentence per line.
- Commit messages end with the trailer `Assisted-by: AI`; pull request bodies end with `🤖 Built with AI assistance.` after a `---` rule.

## Known deviations from the spec, decided here

- The spec names the coder/coder workflow `docs-preview.yml`; that file already exists there (it posts the changed-pages checklist).
  The new caller is `docs-preview-deploy.yaml` and its comment uses its own marker, so the two comments coexist.
- The spec says "a deploy token per Vercel project", and Vercel supports that: a token can be scoped to a single project (`vercel tokens add --project`).
  The token in the `docs-preview` environment is scoped to `coder-docs-pr-preview` only, so it cannot deploy to or promote anything on `coder-docs`.
  `VERCEL_PROJECT_ID` is fixed in the same environment, and the token is reachable only after approval.
- docs-engine is a private repository.
  Two one-time settings make the cross-repository call work: docs-engine's Actions access must allow "repositories in the coder organization" to use its workflows, and coder/coder's `docs-preview` environment needs a `DOCS_ENGINE_READ_TOKEN` (a GitHub App installation token or fine-grained token with contents read on coder/docs-engine) so the job can check the engine out.
- The build of approved content and the deploy token currently share one job.
  A build-time compromise of the content or its tooling could tamper with the `npx vercel` invocation before it runs.
  A two-job split, building in one job and deploying from its artifact in a second, is a later hardening for the security dossier, not part of S4.

## File structure

| File | Responsibility |
| --- | --- |
| `apps/offlinedocs/scripts/build-output-helpers.mjs` | Pure functions: derive the Build Output API `config.json` (routes from the app's `vercel.json` headers plus static-site fallbacks) and the `overrides` for extensionless files. |
| `apps/offlinedocs/scripts/build-output-helpers.test.mjs` | `node:test` coverage for the helpers. |
| `apps/offlinedocs/scripts/build-output.mjs` | Copies `out/` into `.vercel/output/static` and writes `.vercel/output/config.json` using the helpers. |
| `apps/offlinedocs/package.json` | Adds the `build:output` script. |
| `apps/offlinedocs/.gitignore` | Ignores `.vercel/`. |
| `apps/offlinedocs/README.md` | Documents the Build Output step and the pull request preview flow. |
| `.github/workflows/docs-pr-preview.yml` | The reusable (and manually dispatchable) preview workflow. |
| coder/coder `.github/workflows/docs-preview-deploy.yaml` | The caller: trigger, fork skip, concurrency, permissions, pinned `uses`. |

---

### Task 1: Build Output API layout for the offlinedocs export

**Files:**
- Create: `apps/offlinedocs/scripts/build-output-helpers.mjs`
- Create: `apps/offlinedocs/scripts/build-output-helpers.test.mjs`
- Create: `apps/offlinedocs/scripts/build-output.mjs`
- Modify: `apps/offlinedocs/package.json` (scripts)
- Modify: `apps/offlinedocs/.gitignore`

**Interfaces:**
- Consumes: `apps/offlinedocs/vercel.json` (`headers` array), the `out/` directory produced by `next build` with `trailingSlash: true` (pages at `<path>/index.html`, `404.html`, and the extensionless file `api/search`).
- Produces: `buildOutputConfig({ headers, staticFiles })` returning the `config.json` object; `staticOverrides(staticFiles)` returning the `overrides` map; the CLI script `node scripts/build-output.mjs` that writes `.vercel/output/`; the pnpm script `build:output`.
  Task 2 runs `pnpm --filter @coder/offlinedocs build:output` and then `vercel deploy --prebuilt` from `apps/offlinedocs`.

Background for the implementer: Vercel's Build Output API v3 is a directory `.vercel/output/` with `config.json` (`{"version": 3, ...}`) and `static/` holding the files to serve.
`vercel deploy --prebuilt` uploads it as-is, ignoring the project's build settings and `vercel.json`, so the security headers from `vercel.json` must be re-emitted as routes.
Routes before `{"handle": "filesystem"}` run on every request; routes after it run only when no static file matched; routes after `{"handle": "error"}` run when the response would be an error.
`check: true` makes a rewrite re-run the filesystem match on its `dest`.

- [ ] **Step 1: Write the failing helper tests**

Create `apps/offlinedocs/scripts/build-output-helpers.test.mjs`:

```js
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildOutputConfig, staticOverrides } from "./build-output-helpers.mjs";

const headers = [
  {
    source: "/(.*)",
    headers: [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    ],
  },
  {
    source: "/(.*).svg",
    headers: [{ key: "Content-Security-Policy", value: "sandbox; frame-ancestors 'self'" }],
  },
];

test("buildOutputConfig is version 3 and carries the vercel.json headers as continue routes", () => {
  const config = buildOutputConfig({ headers, staticFiles: ["index.html", "404.html"] });
  assert.equal(config.version, 3);
  assert.deepEqual(config.routes[0], {
    src: "^/(.*)$",
    headers: {
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
    },
    continue: true,
  });
  assert.deepEqual(config.routes[1], {
    src: "^/(.*).svg$",
    headers: { "Content-Security-Policy": "sandbox; frame-ancestors 'self'" },
    continue: true,
  });
});

test("buildOutputConfig serves directory indexes, adds trailing slashes, and falls back to 404.html", () => {
  const { routes } = buildOutputConfig({ headers: [], staticFiles: ["index.html", "404.html"] });
  const filesystem = routes.findIndex((route) => route.handle === "filesystem");
  const error = routes.findIndex((route) => route.handle === "error");
  assert.ok(filesystem >= 0 && error > filesystem);
  // Only header routes (continue: true) run before the filesystem phase, so a real
  // extensionless file such as the search index `api/search` is served untouched.
  for (const route of routes.slice(0, filesystem)) {
    assert.equal(route.continue, true);
    assert.equal(route.status, undefined);
    assert.equal(route.dest, undefined);
  }
  // After a filesystem miss: a directory URL resolves to its index.html, and an
  // extensionless path gets its trailing slash (the export was built with
  // trailingSlash: true, so every internal link carries one).
  assert.deepEqual(routes.slice(filesystem + 1, error), [
    { src: "^/$", dest: "/index.html", check: true },
    { src: "^/(.+)/$", dest: "/$1/index.html", check: true },
    { src: "^/((?:[^/]+/)*[^/.]+)$", headers: { Location: "/$1/" }, status: 308 },
  ]);
  // In the error phase: everything else is the exported 404 page.
  assert.deepEqual(routes.slice(error + 1), [{ src: "^.*$", dest: "/404.html", status: 404 }]);
});

test("buildOutputConfig omits the 404 fallback when the export has no 404.html", () => {
  const { routes } = buildOutputConfig({ headers: [], staticFiles: ["index.html"] });
  assert.equal(routes.some((route) => route.handle === "error"), false);
});

test("buildOutputConfig accepts every header entry in the real vercel.json and produces a valid regex for each", async () => {
  const vercelJsonPath = fileURLToPath(new URL("../vercel.json", import.meta.url));
  const vercelJson = JSON.parse(await readFile(vercelJsonPath, "utf8"));
  const { routes } = buildOutputConfig({
    headers: vercelJson.headers,
    staticFiles: ["index.html"],
  });
  const headerRoutes = routes.filter((route) => route.continue === true);
  assert.equal(headerRoutes.length, vercelJson.headers.length);
  for (const route of headerRoutes) {
    assert.doesNotThrow(() => new RegExp(route.src));
  }
});

test("buildOutputConfig throws on a path-to-regexp source it cannot translate", () => {
  assert.throws(
    () => buildOutputConfig({ headers: [{ source: "/:path*", headers: [] }], staticFiles: [] }),
    /:path\*/,
  );
});

test("buildOutputConfig throws on a headers entry with a has condition", () => {
  assert.throws(
    () =>
      buildOutputConfig({
        headers: [{ source: "/(.*)", headers: [], has: [{ type: "header", key: "x-test" }] }],
        staticFiles: [],
      }),
    /has/,
  );
});

test("the trailing-slash redirect regex matches an extensionless path and rejects a real static miss", () => {
  const { routes } = buildOutputConfig({ headers: [], staticFiles: ["index.html"] });
  const redirect = routes.find((route) => route.status === 308);
  const pattern = new RegExp(redirect.src);
  assert.deepEqual("/a/b".match(pattern)?.slice(1), ["a/b"]);
  assert.deepEqual("/admin".match(pattern)?.slice(1), ["admin"]);
  assert.equal(pattern.test("/api/search/"), false);
  assert.equal(pattern.test("/_next/static/x.js"), false);
  assert.equal(pattern.test("/missing/index.html"), false);
  assert.equal(pattern.test("/"), false);
});

test("the directory-index rewrite regex matches a trailing-slash path and rejects one with no slash", () => {
  const { routes } = buildOutputConfig({ headers: [], staticFiles: ["index.html"] });
  const rewrite = routes.find((route) => route.dest === "/$1/index.html");
  const pattern = new RegExp(rewrite.src);
  assert.deepEqual("/a/b/".match(pattern)?.slice(1), ["a/b"]);
  assert.equal(pattern.test("/a/b"), false);
});

test("staticOverrides gives the extensionless search index a JSON content type", () => {
  assert.deepEqual(staticOverrides(["index.html", "api/search", "images/a.png"]), {
    "api/search": { contentType: "application/json" },
  });
});

test("staticOverrides leaves an export without a search index alone", () => {
  assert.deepEqual(staticOverrides(["index.html"]), {});
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run from `apps/offlinedocs`: `node --test scripts/build-output-helpers.test.mjs`
Expected: FAIL with `Cannot find module './build-output-helpers.mjs'`.

- [ ] **Step 3: Write the helpers**

Create `apps/offlinedocs/scripts/build-output-helpers.mjs`:

```js
// Pure helpers for scripts/build-output.mjs, split out so the generated
// Build Output API config can be unit tested without a built export.

/**
 * Translate one vercel.json `headers` entry into a Build Output route.
 * Only the plain `(.*)`-style sources this app's vercel.json uses are
 * accepted, not the full path-to-regexp syntax vercel.json allows elsewhere
 * (`:param` segments) or the `has`/`missing` conditions an entry may carry:
 * an unrecognized key or a `:` in `source` throws rather than silently
 * dropping a condition or emitting a broken pattern.
 * The source is wrapped in `^…$` and compiled with `new RegExp` once so an
 * invalid pattern throws at build time too.
 * The source is used as a regular expression as-is, so an unescaped dot,
 * as in `/(.*).svg`, matches any character rather than a literal dot; that
 * only widens the match versus vercel.json's own semantics, which is a
 * safe-side drift.
 *
 * @param {{ source: string, headers: Array<{ key: string, value: string }> }} entry
 * @returns {{ src: string, headers: Record<string, string>, continue: true }}
 * @throws {Error} if `entry` carries a key other than `source`/`headers`, if
 *   `source` contains `:`, or if the resulting pattern is not a valid
 *   regular expression.
 */
function headerRoute(entry) {
  const extraKeys = Object.keys(entry).filter((key) => key !== "source" && key !== "headers");
  if (extraKeys.length > 0) {
    throw new Error(
      `headerRoute: unsupported key(s) ${extraKeys.join(", ")} on vercel.json headers source "${entry.source}"`,
    );
  }
  if (entry.source.includes(":")) {
    throw new Error(
      `headerRoute: source "${entry.source}" uses path-to-regexp syntax, which this build step does not translate`,
    );
  }
  const src = `^${entry.source}$`;
  new RegExp(src); // throws here, at build time, if the source is not a valid regular expression
  return {
    src,
    headers: Object.fromEntries(entry.headers.map((header) => [header.key, header.value])),
    continue: true,
  };
}

/**
 * The Build Output API v3 `config.json` for a Next.js static export built
 * with `trailingSlash: true`: the app's security headers on every response,
 * then, only after a filesystem miss, directory index resolution and a
 * redirect that gives extensionless paths their trailing slash, and the
 * exported 404 page for anything else. The redirect must follow the
 * filesystem phase: a real extensionless file such as the search index
 * `api/search` would otherwise be redirected to a path that does not exist.
 *
 * @param {{ headers?: Array<{ source: string, headers: Array<{ key: string, value: string }> }>, staticFiles: string[] }} input
 *   `staticFiles` are POSIX paths relative to the static root.
 * @returns {{ version: 3, routes: object[], overrides: Record<string, { contentType?: string }> }}
 */
export function buildOutputConfig({ headers = [], staticFiles }) {
  const routes = [
    ...headers.map(headerRoute),
    { handle: "filesystem" },
    { src: "^/$", dest: "/index.html", check: true },
    { src: "^/(.+)/$", dest: "/$1/index.html", check: true },
    { src: "^/((?:[^/]+/)*[^/.]+)$", headers: { Location: "/$1/" }, status: 308 },
  ];
  if (staticFiles.includes("404.html")) {
    routes.push({ handle: "error" }, { src: "^.*$", dest: "/404.html", status: 404 });
  }
  return { version: 3, routes, overrides: staticOverrides(staticFiles) };
}

/**
 * `overrides` for files Vercel cannot type from their extension. The static
 * search index is exported as the extensionless file `api/search`; without a
 * content type the client would receive `application/octet-stream`.
 *
 * @param {string[]} staticFiles - POSIX paths relative to the static root
 * @returns {Record<string, { contentType?: string }>}
 */
export function staticOverrides(staticFiles) {
  return staticFiles.includes("api/search")
    ? { "api/search": { contentType: "application/json" } }
    : {};
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run from `apps/offlinedocs`: `node --test scripts/build-output-helpers.test.mjs`
Expected: 11 passing, 0 failing.

- [ ] **Step 5: Write the script**

Create `apps/offlinedocs/scripts/build-output.mjs`:

```js
// Lay the static export out as a Vercel Build Output API directory so it can
// be uploaded with `vercel deploy --prebuilt` from any CI runner, with no
// Vercel-side build and no dependency on the project's build settings.
//
//   out/                      -> .vercel/output/static/
//   vercel.json headers       -> .vercel/output/config.json routes
//
// Requires a completed `next build` (out/ present).
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildOutputConfig } from "./build-output-helpers.mjs";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outDir = path.join(appDir, "out");
const outputDir = path.join(appDir, ".vercel", "output");
const staticDir = path.join(outputDir, "static");

const outStat = await stat(outDir).catch(() => undefined);
if (!outStat?.isDirectory()) {
  throw new Error(`build-output: ${outDir} is missing; run \`next build\` first`);
}

await rm(outputDir, { recursive: true, force: true });
await mkdir(outputDir, { recursive: true });
await cp(outDir, staticDir, { recursive: true });

const staticFiles = (await readdir(staticDir, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile())
  .map((entry) => path.relative(staticDir, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"))
  .sort();

const vercelJson = JSON.parse(await readFile(path.join(appDir, "vercel.json"), "utf8"));
const config = buildOutputConfig({ headers: vercelJson.headers ?? [], staticFiles });
await writeFile(path.join(outputDir, "config.json"), `${JSON.stringify(config, null, 2)}\n`);

console.log(
  `[build-output] ${staticFiles.length} files in ${path.relative(appDir, staticDir)}, ${config.routes.length} routes`,
);
```

Add the script to `apps/offlinedocs/package.json` after `"build"`:

```json
    "build:output": "node scripts/build-output.mjs",
```

Append to `apps/offlinedocs/.gitignore`:

```
/.vercel/
```

- [ ] **Step 6: Run the script against the fixture build and inspect the result**

Run from the repository root:

```sh
pnpm turbo run build --filter=@coder/offlinedocs
pnpm --filter @coder/offlinedocs build:output
node -e 'const c=require("./apps/offlinedocs/.vercel/output/config.json"); console.log(c.version, c.routes.length, Object.keys(c.overrides))'
find apps/offlinedocs/.vercel/output/static -maxdepth 2 | head
```

Expected: the script prints a file count and route count; the one-liner prints `3 8 [ 'api/search' ]` (two header routes, `filesystem`, two index rewrites, the slash redirect, `error`, the 404 route); the listing shows `index.html`, `404.html`, `admin/`, `api/`, `_next/`.

- [ ] **Step 7: Lint and run the app's test suite**

Run from `apps/offlinedocs`: `pnpm lint && pnpm test`
Expected: biome reports no errors; every `scripts/**/*.test.mjs` file passes, including the new one.

- [ ] **Step 8: Commit**

```sh
git add apps/offlinedocs/scripts/build-output.mjs apps/offlinedocs/scripts/build-output-helpers.mjs apps/offlinedocs/scripts/build-output-helpers.test.mjs apps/offlinedocs/package.json apps/offlinedocs/.gitignore
git commit -m "feat(offlinedocs): lay the export out as a Build Output API directory

Assisted-by: AI"
```

---

### Task 2: The reusable preview workflow in docs-engine

**Files:**
- Create: `.github/workflows/docs-pr-preview.yml`
- Modify: `apps/offlinedocs/README.md`

**Interfaces:**
- Consumes: `pnpm --filter @coder/offlinedocs build:output` from Task 1; the environment secrets `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, and (for cross-repository calls) `DOCS_ENGINE_READ_TOKEN`.
- Produces: the reusable workflow `coder/docs-engine/.github/workflows/docs-pr-preview.yml` with inputs `content_repository` (string), `content_ref` (string, a commit SHA), `pr_number` (string, empty to skip the comment), `runner` (string, default `depot-ubuntu-22.04-4`); the comment marker `<!-- docs-preview-deploy -->`.
  Task 4's caller passes these inputs.

- [ ] **Step 1: Write the workflow**

Create `.github/workflows/docs-pr-preview.yml`:

```yaml
# Build one pull request's docs/ tree with apps/offlinedocs and publish it as
# a protected Vercel preview, then keep the URL in a single comment on the
# pull request.
#
# The content is untrusted: compiling someone else's markdown runs the
# engine's plugins over it. Everything that touches the content happens in
# the one job below, and that job is bound to the `docs-preview` environment,
# so it does not start until one of the environment's required reviewers
# approves the run, and the Vercel secrets are only readable after that.
#
# Called from coder/coder (workflow_call) on pull requests, or run by hand
# here (workflow_dispatch) to test the pipeline against any coder/coder
# commit. `github.workflow_sha` is the commit of this file, so the engine is
# checked out at exactly the version the caller pinned. The first step
# validates every input's shape before anything else runs with it.
name: docs-pr-preview

on:
  workflow_call:
    inputs:
      content_repository:
        description: The repository holding docs/, as owner/name
        type: string
        required: true
      content_ref:
        description: The commit SHA of that repository to build
        type: string
        required: true
      pr_number:
        description: Pull request number to comment on; empty skips the comment. The comment can only be posted when this workflow is called from the repository that owns the pull request.
        type: string
        default: ""
      runner:
        description: runs-on label; needs 16 GB of memory
        type: string
        default: depot-ubuntu-22.04-4
  workflow_dispatch:
    inputs:
      content_repository:
        description: The repository holding docs/, as owner/name
        type: string
        default: coder/coder
      content_ref:
        description: The commit SHA of that repository to build
        type: string
        required: true
      pr_number:
        description: Pull request number to comment on; empty skips the comment. The comment can only be posted when this workflow is called from the repository that owns the pull request.
        type: string
        default: ""
      runner:
        description: runs-on label; needs 16 GB of memory
        type: string
        default: depot-ubuntu-22.04-4

permissions:
  contents: read

jobs:
  preview:
    name: build & deploy preview
    runs-on: ${{ inputs.runner }}
    timeout-minutes: 30
    # The gate. Required reviewers and the Vercel secrets are configured on
    # this environment in the repository that runs the workflow.
    environment: docs-preview
    permissions:
      contents: read
      pull-requests: write
    env:
      VERCEL_CLI_VERSION: 59.3.0
    steps:
      - name: Validate inputs
        shell: bash
        env:
          CONTENT_REPOSITORY: ${{ inputs.content_repository }}
          CONTENT_REF: ${{ inputs.content_ref }}
          PR_NUMBER: ${{ inputs.pr_number }}
        run: |
          set -euo pipefail
          # Inputs arrive from the caller. Refuse anything that is not the shape
          # the workflow expects before any step checks out, builds, deploys, or
          # calls an API with them.
          [[ "$CONTENT_REPOSITORY" =~ ^[A-Za-z0-9](-?[A-Za-z0-9])*/[A-Za-z0-9._-]+$ ]] || { echo "content_repository must be owner/name" >&2; exit 1; }
          case "${CONTENT_REPOSITORY#*/}" in
            .|..) echo "content_repository name must not be . or .." >&2; exit 1;;
          esac
          [[ "$CONTENT_REF" =~ ^[0-9a-f]{40}$ ]] || { echo "content_ref must be a full 40-hex commit SHA" >&2; exit 1; }
          [[ -z "$PR_NUMBER" || "$PR_NUMBER" =~ ^[0-9]+$ ]] || { echo "pr_number must be empty or numeric" >&2; exit 1; }

      - name: Check out docs-engine at the pinned workflow commit
        uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4
        with:
          repository: coder/docs-engine
          ref: ${{ github.workflow_sha }}
          path: engine
          # docs-engine is private. A caller in another repository supplies a
          # read token through its docs-preview environment; a run inside
          # docs-engine itself can use the job token.
          token: ${{ secrets.DOCS_ENGINE_READ_TOKEN || github.token }}
          persist-credentials: false

      - name: Check out the pull request's docs/ tree
        uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4
        with:
          repository: ${{ inputs.content_repository }}
          ref: ${{ inputs.content_ref }}
          path: content
          sparse-checkout: docs
          sparse-checkout-cone-mode: true
          persist-credentials: false

      - name: Install pnpm
        uses: pnpm/action-setup@b906affcce14559ad1aafd4ab0e942779e9f58b1 # v4
        with:
          package_json_file: engine/package.json

      - name: Set up Node
        uses: actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 # v4
        with:
          node-version: 22

      - name: Install dependencies
        working-directory: engine
        run: pnpm install --frozen-lockfile

      - name: Build the single-version static export
        working-directory: engine
        env:
          DOCS_ROOT: ${{ github.workspace }}/content/docs
        run: pnpm turbo run build --filter=@coder/offlinedocs

      - name: Lay the export out for the Build Output API
        working-directory: engine
        run: pnpm --filter @coder/offlinedocs build:output

      - name: Deploy the prebuilt output to the preview project
        id: deploy
        working-directory: engine/apps/offlinedocs
        env:
          VERCEL_TOKEN: ${{ secrets.VERCEL_TOKEN }}
          VERCEL_ORG_ID: ${{ secrets.VERCEL_ORG_ID }}
          VERCEL_PROJECT_ID: ${{ secrets.VERCEL_PROJECT_ID }}
          CONTENT_REPOSITORY: ${{ inputs.content_repository }}
          CONTENT_REF: ${{ inputs.content_ref }}
          PR_NUMBER: ${{ inputs.pr_number }}
        run: |
          set -euo pipefail
          npx --yes "vercel@${VERCEL_CLI_VERSION}" pull --yes --environment=preview --token="$VERCEL_TOKEN"
          url=$(npx --yes "vercel@${VERCEL_CLI_VERSION}" deploy --prebuilt --archive=tgz --yes \
            --meta content_repository="$CONTENT_REPOSITORY" \
            --meta content_ref="$CONTENT_REF" \
            --meta pr_number="$PR_NUMBER" \
            --token="$VERCEL_TOKEN")
          echo "url=$url" >> "$GITHUB_OUTPUT"
          echo "Preview: $url"

      - name: Upsert the preview comment
        if: inputs.pr_number != ''
        env:
          GH_TOKEN: ${{ github.token }}
          REPO: ${{ inputs.content_repository }}
          PR_NUMBER: ${{ inputs.pr_number }}
          SHA: ${{ inputs.content_ref }}
          URL: ${{ steps.deploy.outputs.url }}
        run: |
          set -euo pipefail
          marker='<!-- docs-preview-deploy -->'
          body=$(printf '## Docs preview deployment\n\nRendered with docs-engine for %s: %s\n\nThe preview is behind Vercel authentication; sign in with your Coder Vercel account.\n\n%s' "$SHA" "$URL" "$marker")
          # List first and fail loudly: a real API error must abort here rather
          # than fall through to a POST that duplicates the comment.
          comments=$(gh api --paginate "repos/${REPO}/issues/${PR_NUMBER}/comments" \
            --jq ".[] | select(.user.login == \"github-actions[bot]\") | select(.body | contains(\"${marker}\")) | .id")
          existing_id=$(printf '%s\n' "$comments" | head -n 1)
          if [ -n "$existing_id" ]; then
            gh api --method PATCH "repos/${REPO}/issues/comments/${existing_id}" --raw-field body="$body"
            echo "Updated comment ${existing_id}."
          else
            gh api --method POST "repos/${REPO}/issues/${PR_NUMBER}/comments" --raw-field body="$body"
            echo "Created the preview comment."
          fi
```

- [ ] **Step 2: Validate the workflow file**

Run from the repository root:

```sh
node -e 'const y=require("js-yaml"); y.load(require("fs").readFileSync(".github/workflows/docs-pr-preview.yml","utf8")); console.log("yaml ok")' 2>/dev/null || npx --yes yaml-lint .github/workflows/docs-pr-preview.yml
npx --yes @action-validator/cli .github/workflows/docs-pr-preview.yml || echo "action-validator unavailable; rely on the yaml check and the dispatch run in Task 3"
```

Expected: the YAML parses; if the validator runs it reports no schema errors.

- [ ] **Step 3: Document the flow**

Append to `apps/offlinedocs/README.md`:

```markdown
## Pull request previews

`pnpm build:output` lays a finished export out as a Vercel Build Output API directory (`.vercel/output/`): `out/` becomes `static/`, and `config.json` carries the security headers from `vercel.json`, directory-index resolution and the trailing-slash redirect after a filesystem miss, and the exported 404 page.
`vercel deploy --prebuilt` uploads that directory as-is, so a preview never depends on the Vercel project's build settings.

The workflow `.github/workflows/docs-pr-preview.yml` builds one commit of a content repository's `docs/` this way and deploys it to the `coder-docs-pr-preview` project.
coder/coder calls it on pull requests; run it by hand from the Actions tab with a coder/coder commit SHA to test the pipeline.
The job is bound to the `docs-preview` environment, so it waits for a required reviewer and the Vercel secrets are only available once approved.
```

- [ ] **Step 4: Commit**

```sh
git add .github/workflows/docs-pr-preview.yml apps/offlinedocs/README.md
git commit -m "ci: add the reusable pull request docs preview workflow

Assisted-by: AI"
```

---

### Task 3: Stand up the preview project and the docs-engine environment, then prove the pipeline by hand

This task changes external state (Vercel, GitHub settings).
Run it with Nick's approval; every command is listed so it can be reviewed first.
The Vercel CLI is authenticated as `ntv-coder` on team `codercom`.

**Files:** none in the repository.

**Interfaces:**
- Produces: the Vercel project `coder-docs-pr-preview` with Standard Protection, its project id, the docs-engine `docs-preview` environment with required reviewer and secrets, and docs-engine's Actions access setting.
  Task 4 needs the same project id and org id for coder/coder's environment.

- [ ] **Step 1: Create the preview project and switch protection on**

```sh
vercel project add coder-docs-pr-preview --scope codercom
vercel project inspect coder-docs-pr-preview --scope codercom
```

Expected: `inspect` prints the project with its `ID` (`prj_…`).
Then enable Standard Protection (Vercel Authentication on every deployment) through the dashboard, Project → Settings → Deployment Protection, or with the Vercel MCP `update_project_deployment_protection` tool.
Confirm with `get_project_deployment_protection`: `ssoProtection.deploymentType` is `all`.

- [ ] **Step 2: Create a Vercel token for the workflow**

```sh
vercel tokens add docs-pr-preview-ci --project coder-docs-pr-preview --scope codercom
```

Expected: the token value is printed once, scoped to the preview project alone; the dashboard's Create Token dialog offers the same project choice under the codercom team.
It goes only into environment secrets in the next step; it is never stored in a repository secret or a file.

- [ ] **Step 3: Create the docs-engine `docs-preview` environment with a required reviewer and the secrets**

```sh
nick_id=$(gh api users/nickvigilante --jq .id)
gh api --method PUT repos/coder/docs-engine/environments/docs-preview \
  --input - <<EOF
{ "reviewers": [{ "type": "User", "id": ${nick_id} }], "prevent_self_review": false }
EOF
gh secret set VERCEL_TOKEN --env docs-preview --repo coder/docs-engine
gh secret set VERCEL_ORG_ID --env docs-preview --repo coder/docs-engine --body team_tGkWfhEGGelkkqUUm9nXq17r
gh secret set VERCEL_PROJECT_ID --env docs-preview --repo coder/docs-engine --body <prj_id from Step 1>
gh api --method PUT repos/coder/docs-engine/actions/permissions/access -f access_level=organization
```

Expected: the environment appears under Settings → Environments with one required reviewer; three secrets listed on it; Actions → General → Access reads "Accessible from repositories in the coder organization".
`prevent_self_review` stays false in docs-engine only because Nick is both the sole reviewer and the person dispatching test runs.

- [ ] **Step 4: Dispatch the workflow against a coder/coder commit and approve it**

```sh
sha=$(gh api repos/coder/coder/commits/main --jq .sha)
gh workflow run docs-pr-preview.yml --repo coder/docs-engine --ref main -f content_ref="$sha"
gh run list --repo coder/docs-engine --workflow docs-pr-preview.yml --limit 1
```

Expected: the run appears with status `waiting`.
Approve it (Actions → the run → Review deployments → approve `docs-preview`).
It then completes in roughly 4–6 minutes and its log prints `Preview: https://coder-docs-pr-preview-….vercel.app`.

- [ ] **Step 5: Verify the deployment serves every acceptance path**

The preview is behind Vercel authentication, so mint a share link with the Vercel MCP `get_access_to_vercel_url` tool for the printed URL, establish the cookie with `curl -sL -c jar -o /dev/null <share link>`, then:

```sh
u=https://<deployment>.vercel.app
for p in / /admin/users/ /admin/users /api/search /does-not-exist/; do
  printf '%-22s ' "$p"; curl -s -b jar -o /dev/null -w '%{http_code} %{content_type} %{redirect_url}\n' "$u$p"
done
curl -s -b jar -I "$u/" | grep -iE 'x-content-type-options|referrer-policy|content-security-policy'
```

Expected: `/` → 200 text/html; `/admin/users/` → 200 text/html; `/admin/users` → 308 redirecting to `/admin/users/`; `/api/search` → 200 application/json; `/does-not-exist/` → 404 text/html (the exported 404 page); the three security headers present.
Replace `admin/users` with any page that exists in coder/coder's `docs/manifest.json` at that commit if it has moved.

If a path misbehaves, fix the routes in `buildOutputConfig` (Task 1) and its test, re-run from Step 4; the Vercel Build Output configuration reference (`https://vercel.com/docs/build-output-api/configuration`) documents the route phases.

- [ ] **Step 6: Record the result on the plan**

Note the run URL, deployment URL, and the five status codes in the pull request that carries this plan's implementation, so the security dossier can cite them.

---

### Task 4: The caller workflow in coder/coder

This task lands as a pull request to coder/coder.
The environment and secrets there are repository settings that need an admin; the commands are listed for that person.

**Files:**
- Create (in coder/coder): `.github/workflows/docs-preview-deploy.yaml`

**Interfaces:**
- Consumes: `coder/docs-engine/.github/workflows/docs-pr-preview.yml` at the merge commit of Task 2, and coder/coder's `docs-preview` environment secrets.

**Warning:** the `docs-preview` environment in coder/coder must exist, with its required reviewers configured, before the caller workflow in Step 2 lands.
GitHub auto-creates a referenced environment with no protection rules the first time a workflow references one that does not yet exist.
An ungated environment would build untrusted pull request content on every docs pull request with no approval gate at all.
The deploy step would still fail for want of secrets in that case, but the build of untrusted content would already have run by then.

- [ ] **Step 1: Create coder/coder's `docs-preview` environment**

Required reviewers are the documentation team (people with write access); `prevent_self_review` is on so an author cannot approve their own preview.
Run with an account that administers coder/coder:

```sh
docs_team_id=$(gh api orgs/coder/teams/docs --jq .id)
gh api --method PUT repos/coder/coder/environments/docs-preview \
  --input - <<EOF
{ "reviewers": [{ "type": "Team", "id": ${docs_team_id} }], "prevent_self_review": true }
EOF
gh secret set VERCEL_TOKEN --env docs-preview --repo coder/coder
gh secret set VERCEL_ORG_ID --env docs-preview --repo coder/coder --body team_tGkWfhEGGelkkqUUm9nXq17r
gh secret set VERCEL_PROJECT_ID --env docs-preview --repo coder/coder --body <prj_id from Task 3>
gh secret set DOCS_ENGINE_READ_TOKEN --env docs-preview --repo coder/coder
```

`DOCS_ENGINE_READ_TOKEN` is a token with contents read on `coder/docs-engine` only: preferably an installation token from a GitHub App installed on docs-engine (coder/coder already uses `actions/create-github-app-token` for the org-membership app, so the same pattern applies), otherwise a fine-grained personal access token restricted to that repository with a one-year expiry noted in the docs team's calendar.
If the team slug is not `docs`, substitute the documentation team's slug from `gh api orgs/coder/teams --paginate --jq '.[].slug'`.

- [ ] **Step 2: Write the caller workflow**

Create `.github/workflows/docs-preview-deploy.yaml` in coder/coder, replacing `<docs-engine merge sha>` with the full SHA of the docs-engine commit that merged Task 2:

```yaml
# Build this pull request's docs/ with the docs engine and publish a protected
# preview, via the reusable workflow in coder/docs-engine. The called job is
# bound to the `docs-preview` environment of this repository, so it waits for
# one of that environment's required reviewers; nothing is built before then.
#
# Fork pull requests are skipped: they carry no secrets, and their markdown
# must never be compiled without a person choosing to. The changed-pages
# checklist comment comes from docs-preview.yaml; this workflow adds the
# rendered preview's URL in its own comment.
name: docs-preview-deploy

on:
  pull_request:
    types: [opened, synchronize, reopened]
    paths:
      - "docs/**"
      - "!docs/.style/**"

concurrency:
  group: docs-preview-deploy-${{ github.event.pull_request.number }}
  cancel-in-progress: true

permissions:
  contents: read

jobs:
  preview:
    if: github.event.pull_request.head.repo.fork == false
    permissions:
      contents: read
      pull-requests: write
    uses: coder/docs-engine/.github/workflows/docs-pr-preview.yml@<docs-engine merge sha>
    with:
      content_repository: ${{ github.repository }}
      content_ref: ${{ github.event.pull_request.head.sha }}
      pr_number: ${{ format('{0}', github.event.pull_request.number) }}
      runner: ${{ github.repository_owner == 'coder' && 'depot-ubuntu-22.04-4' || 'ubuntu-latest' }}
    secrets: inherit
```

`format('{0}', …)` is required because `pr_number` is a `type: string` input, and passing the bare numeric `github.event.pull_request.number` there fails workflow parsing.

- [ ] **Step 3: Open the coder/coder pull request and run the two acceptance checks from the spec**

Open the pull request from a branch in coder/coder (not a fork) that also touches one file under `docs/`, so the workflow triggers on itself.

Guidance for required reviewers: on `pull_request`, the caller workflow file GitHub Actions reads is the one on the pull request's merge commit, not the one on the base branch.
A same-repository, non-fork author can therefore change `.github/workflows/docs-preview-deploy.yaml` itself within the same pull request that triggers the run.
Reviewers approving the `docs-preview` environment should check the `.github/workflows/` part of the diff before approving, not only the `docs/` content.
`prevent_self_review` stays on so the pull request's own author can never be its approving reviewer.

Check 1, organization member: the `docs-preview-deploy / preview` check appears as waiting, no build log exists before approval, a docs-team member approves, the job runs, and one comment with the marker `<!-- docs-preview-deploy -->` appears carrying a `coder-docs-pr-preview-…vercel.app` URL.
Push a second commit: the first run is cancelled, the second updates the same comment.
Confirm in Vercel that the deployment belongs to `coder-docs-pr-preview` (`vercel ls coder-docs-pr-preview --scope codercom`) and that `coder-docs` received nothing.

Check 2, fork: from a fork, open a pull request touching `docs/`; the workflow shows as skipped with no waiting job and no comment.

Record both results in the coder/coder pull request description.

- [ ] **Step 4: Merge and hand over**

After the coder/coder pull request merges, add a `Dependabot`-style reminder for the pinned SHA: docs-engine changes to the reusable workflow take effect in coder/coder only when the `uses:` SHA is bumped, so note the bump procedure in the coder/coder pull request body.

---

## Self-review

- Spec coverage: workflow in coder/coder on `pull_request` for `docs/**` (Task 4); build from the pull request's own `docs/` with `apps/offlinedocs`, single version, no picker (Tasks 1–2, `DOCS_ROOT`); protected preview with one comment per pull request (Task 2 upsert, Task 3 protection); environment `docs-preview` with write-access reviewers and build only after approval (Task 2 job binding, Tasks 3–4 environments); secrets only in the environment and none for forks (Tasks 3–4, fork skip); dedicated project `coder-docs-pr-preview` (Task 3); one preview per head with cancellation (Task 4 concurrency); 16 GB runner (`depot-ubuntu-22.04-4`); the spec's two acceptance tests (Task 4 Step 3).
- Placeholder scan: the only angle-bracket values are the two secrets and SHAs that exist only after earlier steps run (`<prj_id from Step 1>`, `<docs-engine merge sha>`, `<deployment>`), each pointing at the step that produces it.
- Type consistency: `buildOutputConfig({ headers, staticFiles })` and `staticOverrides(staticFiles)` are named identically in the test, helper, and script; the workflow inputs `content_repository`, `content_ref`, `pr_number`, `runner` match between the reusable workflow and the caller; the comment marker is `<!-- docs-preview-deploy -->` in both the workflow and the README.
