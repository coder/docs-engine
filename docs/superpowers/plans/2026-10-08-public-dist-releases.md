# Public Engine Releases Implementation Plan

> Superseded for where releases go: releases are now GitHub Releases on `coder/docs-engine` itself; see `apps/dist-release/README.md`.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task.
> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** docs-engine can build, check and publish `v0.1.0` of the `@coder/*` packages and the offline-docs builder kit to `coder/docs-engine-dist`, with a dry run on every pull request.

**Architecture:** A new private workspace app, `apps/dist-release`, holds the release tooling as plain `.mjs` modules with `node:test` tests and one CLI.
The CLI packs each package with `pnpm pack`, rewrites the packed manifests so every `@coder/*` dependency is a release URL, assembles the builder kit from a `pnpm pack` of `apps/offlinedocs`, checks every tarball, and writes `SHA256SUMS`.
CI runs the CLI as a dry run; `release-dist.yml` runs it on a tag and publishes through a GitHub App.

**Tech Stack:** Node 22 ESM (`.mjs`), `node:test`, pnpm 10.33.2 (`pnpm pack`, `.pnpmfile.cjs`), GNU/BSD `tar`, gitleaks (pinned release binary), GitHub Actions (`actions/attest-build-provenance`, `actions/create-github-app-token`).

**Spec:** `docs/superpowers/specs/2026-09-30-public-dist-releases-design.md`

## Global Constraints

- Never publish to the npm registry; packed manifests keep `"private": true`.
- Dist repository: `coder/docs-engine-dist`; release URL base `https://github.com/coder/docs-engine-dist/releases/download/v<version>/`.
- Release tag regex: `^v(\d+)\.(\d+)\.(\d+)$`; first release `v0.1.0`.
- Published packages, exactly: `docs-build`, `docs-config`, `docs-manifest`, `docs-next`, `docs-sources`, `docs-theme`, `docs-transforms`, `docs-ui`.
- Asset names: `coder-<package>-<version>.tgz`, `coder-docs-builder-<version>.tgz`, `SHA256SUMS`.
- Every `@coder/docs-*` dependency in a packed manifest is a URL of the same release; anything else fails the run.
- No `.map` file in any tarball; gitleaks finds nothing; each tarball's entries match its allowlist.
- The license comes from one setting; `--release` refuses to run while it is unset.
- The publish job only creates releases and uploads assets; it never deletes or edits.
- AGENTS.md applies: commits end `Assisted-by: AI`, no Linear IDs in code, tests first, one-line comments at most, actions pinned by SHA with a version comment, new test-bearing packages added to the CI `test` matrix, new CI jobs added to the `build & check` aggregator's `needs:`.

## Review Focus

- The finalized kit lockfile installs from the real release URLs: its tarball URLs and integrity hashes must match the published assets byte for byte, or every customer's `--frozen-lockfile` install fails. Pinned by `finalizeKitLockfile` tests in Task 6 and the post-publish check in Task 8.
- A vendored script in the kit importing a module the kit doesn't ship (for example `@coder/docs-manifest` once version-segment code reaches `archive-layout-helpers.mjs`). Pinned by the import-resolution check in Task 6.
- `DOCS_VERSION` values a person will actually type (`v2.38.1`, `2.38.1`, `v2.38`, `main`, empty, `latest`). Pinned in Task 5.
- An air-gapped kit build: the release-schedule fetch must fail soft, not hang or fail the build. Pinned by running the Task 7 smoke build with `DOCS_GITHUB_TOKEN` unset and network-free assets.
- A tag pushed on a commit that isn't on `main`, or re-pushed after a release exists. Pinned in Task 8.

## Pull requests

| PR | Tasks | Branch |
| --- | --- | --- |
| A: pack step and tarball checks | 1–4 | `vigilante/dist-pack` |
| B: builder kit and dry run | 5–7 | `vigilante/dist-kit`, stacked on A |
| C: release workflow and dist-repo files | 8–9 | `vigilante/dist-release-workflow`, stacked on B |

---

### Task 1: `apps/dist-release` scaffold, settings and tag parsing

**Files:**
- Create: `apps/dist-release/package.json`
- Create: `apps/dist-release/README.md`
- Create: `apps/dist-release/src/config.mjs`
- Create: `apps/dist-release/src/tag.mjs`
- Test: `apps/dist-release/src/tag.test.mjs`, `apps/dist-release/src/config.test.mjs`
- Modify: `.github/workflows/ci.yml` (add `"@coder/dist-release"` to `jobs.test.strategy.matrix.package`, kept sorted)

**Interfaces:**
- Produces: `DIST_REPO`, `PUBLISHED_PACKAGES`, `LICENSE` (`{ spdx: string | null, text: string | null }`), `releaseBaseUrl(version: string): string`, `packageTarballName(pkg: string, version: string): string`, `KIT_NAME = "coder-docs-builder"`, `kitTarballName(version: string): string`, `parseReleaseTag(tag: string): string` (returns `"0.1.0"` for `"v0.1.0"`, throws otherwise).

- [ ] **Step 1: Write `package.json`**

```json
{
  "name": "@coder/dist-release",
  "version": "0.0.0",
  "private": true,
  "description": "Packs, checks and assembles the public engine releases for coder/docs-engine-dist.",
  "license": "UNLICENSED",
  "type": "module",
  "scripts": {
    "test": "node --test \"src/**/*.test.mjs\"",
    "lint": "oxlint . && oxfmt --check ."
  },
  "devDependencies": {
    "@types/node": "^22"
  }
}
```

Run: `pnpm install` (updates `pnpm-lock.yaml` with the new importer).

- [ ] **Step 2: Write the failing tests**

`apps/dist-release/src/tag.test.mjs`:

```js
import assert from "node:assert/strict";
import test from "node:test";
import { parseReleaseTag } from "./tag.mjs";

test("a release tag yields its version", () => {
  assert.equal(parseReleaseTag("v0.1.0"), "0.1.0");
  assert.equal(parseReleaseTag("v12.0.34"), "12.0.34");
});

test("anything else is refused", () => {
  for (const tag of ["0.1.0", "v0.1", "v0.1.0-rc.1", "v01.0.0x", "refs/tags/v0.1.0", "", "v0.1.0 "]) {
    assert.throws(() => parseReleaseTag(tag), /release tag/, tag);
  }
});
```

`apps/dist-release/src/config.test.mjs`:

```js
import assert from "node:assert/strict";
import test from "node:test";
import {
  PUBLISHED_PACKAGES,
  kitTarballName,
  packageTarballName,
  releaseBaseUrl,
} from "./config.mjs";

test("release URLs and asset names", () => {
  assert.equal(
    releaseBaseUrl("0.1.0"),
    "https://github.com/coder/docs-engine-dist/releases/download/v0.1.0/",
  );
  assert.equal(packageTarballName("docs-config", "0.1.0"), "coder-docs-config-0.1.0.tgz");
  assert.equal(kitTarballName("0.1.0"), "coder-docs-builder-0.1.0.tgz");
});

test("the published packages are exactly the spec's list", () => {
  assert.deepEqual(PUBLISHED_PACKAGES, [
    "docs-build",
    "docs-config",
    "docs-manifest",
    "docs-next",
    "docs-sources",
    "docs-theme",
    "docs-transforms",
    "docs-ui",
  ]);
});
```

- [ ] **Step 3: Run them to see them fail**

Run: `pnpm --filter @coder/dist-release test`
Expected: FAIL, `Cannot find module './tag.mjs'`.

- [ ] **Step 4: Implement**

`apps/dist-release/src/tag.mjs`:

```js
const TAG = /^v(\d+)\.(\d+)\.(\d+)$/;

export function parseReleaseTag(tag) {
  const match = TAG.exec(tag);
  if (!match) throw new Error(`not a release tag (want vMAJOR.MINOR.PATCH): ${JSON.stringify(tag)}`);
  return `${match[1]}.${match[2]}.${match[3]}`;
}
```

`apps/dist-release/src/config.mjs`:

```js
export const DIST_REPO = "coder/docs-engine-dist";

export const PUBLISHED_PACKAGES = [
  "docs-build",
  "docs-config",
  "docs-manifest",
  "docs-next",
  "docs-sources",
  "docs-theme",
  "docs-transforms",
  "docs-ui",
];

// Set from Legal's decision; --release refuses to run while spdx is null.
export const LICENSE = { spdx: null, text: null };

export const KIT_NAME = "coder-docs-builder";

export const releaseBaseUrl = (version) =>
  `https://github.com/${DIST_REPO}/releases/download/v${version}/`;

export const packageTarballName = (pkg, version) => `coder-${pkg}-${version}.tgz`;

export const kitTarballName = (version) => `${KIT_NAME}-${version}.tgz`;
```

- [ ] **Step 5: Run the tests to see them pass**

Run: `pnpm --filter @coder/dist-release test`
Expected: PASS, 4 tests.

- [ ] **Step 6: Add the package to the CI test matrix and write the README**

In `.github/workflows/ci.yml`, add `- "@coder/dist-release"` to `jobs.test.strategy.matrix.package` before `"@coder/docs-build"` (the list is sorted; `dist` sorts before `docs`).
`README.md`: one paragraph saying what the app does, and the CLI usage from Task 4 Step 6 (add the usage line when Task 4 lands).

- [ ] **Step 7: Lint and commit**

```bash
cd apps/dist-release && ../../node_modules/.bin/oxfmt . && ../../node_modules/.bin/oxlint . && cd ../..
git add apps/dist-release .github/workflows/ci.yml pnpm-lock.yaml
git commit -m "feat(dist-release): add the release settings and tag parsing

The public releases need one place that names the dist repository, the
published packages, the asset names and the license setting.

Assisted-by: AI"
```

---

### Task 2: Rewrite packed manifests to release URLs

**Files:**
- Create: `apps/dist-release/src/manifest.mjs`
- Test: `apps/dist-release/src/manifest.test.mjs`

**Interfaces:**
- Consumes: `releaseBaseUrl`, `packageTarballName` from Task 1.
- Produces:
  - `rewriteManifest(manifest: object, { version: string, license: { spdx: string | null }, keepScripts?: boolean }): object` — returns a new object: `version` set, `license` set to `spdx ?? "UNLICENSED"`, `private: true`, `devDependencies` removed, `scripts` removed unless `keepScripts`, and every `@coder/*` entry in `dependencies`, `peerDependencies` and `optionalDependencies` replaced with `releaseBaseUrl(version) + packageTarballName(name.slice("@coder/".length), version)`.
  - `assertCoderDepsAreReleaseUrls(manifest: object, version: string): void` — throws one error listing every `@coder/*` dependency (any of the three fields) whose value is not exactly that URL.

- [ ] **Step 1: Write the failing tests**

```js
import assert from "node:assert/strict";
import test from "node:test";
import { assertCoderDepsAreReleaseUrls, rewriteManifest } from "./manifest.mjs";

const base = "https://github.com/coder/docs-engine-dist/releases/download/v0.1.0/";

// The shape pnpm pack leaves behind: workspace:* already turned into a plain version.
const packed = {
  name: "@coder/docs-next",
  version: "0.0.0",
  private: true,
  license: "UNLICENSED",
  scripts: { build: "tsc" },
  dependencies: { "@coder/docs-config": "0.0.0", "@coder/docs-ui": "0.0.0", zod: "4.4.3" },
  peerDependencies: { react: "19.2.7" },
  devDependencies: { typescript: "5.9.3" },
};

test("every @coder dependency becomes the same release's URL", () => {
  const out = rewriteManifest(packed, { version: "0.1.0", license: { spdx: "Apache-2.0" } });
  assert.deepEqual(out.dependencies, {
    "@coder/docs-config": `${base}coder-docs-config-0.1.0.tgz`,
    "@coder/docs-ui": `${base}coder-docs-ui-0.1.0.tgz`,
    zod: "4.4.3",
  });
  assert.deepEqual(out.peerDependencies, { react: "19.2.7" });
  assert.equal(out.version, "0.1.0");
  assert.equal(out.license, "Apache-2.0");
  assert.equal(out.private, true);
  assert.equal(out.devDependencies, undefined);
  assert.equal(out.scripts, undefined);
  assert.equal(packed.version, "0.0.0", "input left untouched");
});

test("an unset license stamps UNLICENSED, and scripts can be kept", () => {
  const out = rewriteManifest(packed, { version: "0.1.0", license: { spdx: null }, keepScripts: true });
  assert.equal(out.license, "UNLICENSED");
  assert.deepEqual(out.scripts, { build: "tsc" });
});

test("a rewritten manifest passes the check", () => {
  const out = rewriteManifest(packed, { version: "0.1.0", license: { spdx: null } });
  assert.doesNotThrow(() => assertCoderDepsAreReleaseUrls(out, "0.1.0"));
});

test("a range, a workspace protocol, another release or a lookalike host fails, naming each", () => {
  const bad = {
    dependencies: {
      "@coder/docs-config": "^0.1.0",
      "@coder/docs-ui": "workspace:*",
    },
    peerDependencies: { "@coder/docs-theme": `${base.replace("v0.1.0", "v0.0.9")}coder-docs-theme-0.0.9.tgz` },
    optionalDependencies: { "@coder/docs-build": "https://example.com/coder-docs-build-0.1.0.tgz" },
  };
  assert.throws(
    () => assertCoderDepsAreReleaseUrls(bad, "0.1.0"),
    (error) =>
      ["@coder/docs-config", "@coder/docs-ui", "@coder/docs-theme", "@coder/docs-build"].every((n) =>
        error.message.includes(n),
      ),
  );
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm --filter @coder/dist-release test`
Expected: FAIL, `Cannot find module './manifest.mjs'`.

- [ ] **Step 3: Implement**

```js
import { packageTarballName, releaseBaseUrl } from "./config.mjs";

const DEP_FIELDS = ["dependencies", "peerDependencies", "optionalDependencies"];
const SCOPE = "@coder/";

const releaseUrlFor = (name, version) =>
  releaseBaseUrl(version) + packageTarballName(name.slice(SCOPE.length), version);

export function rewriteManifest(manifest, { version, license, keepScripts = false }) {
  const out = structuredClone(manifest);
  out.version = version;
  out.license = license.spdx ?? "UNLICENSED";
  out.private = true;
  delete out.devDependencies;
  if (!keepScripts) delete out.scripts;
  for (const field of DEP_FIELDS) {
    for (const name of Object.keys(out[field] ?? {})) {
      if (name.startsWith(SCOPE)) out[field][name] = releaseUrlFor(name, version);
    }
  }
  return out;
}

export function assertCoderDepsAreReleaseUrls(manifest, version) {
  const offenders = [];
  for (const field of DEP_FIELDS) {
    for (const [name, spec] of Object.entries(manifest[field] ?? {})) {
      if (name.startsWith(SCOPE) && spec !== releaseUrlFor(name, version)) {
        offenders.push(`${field}.${name} = ${JSON.stringify(spec)}`);
      }
    }
  }
  if (offenders.length) {
    throw new Error(`@coder dependencies that are not v${version} release URLs:\n  ${offenders.join("\n  ")}`);
  }
}
```

- [ ] **Step 4: Run the tests to see them pass**

Run: `pnpm --filter @coder/dist-release test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/dist-release/src/manifest.mjs apps/dist-release/src/manifest.test.mjs
git commit -m "feat(dist-release): point packed @coder dependencies at release URLs

A version range would make pnpm resolve @coder/docs-* from the npm
registry, where anyone could register the name; a URL of the same
release cannot be substituted.

Assisted-by: AI"
```

---

### Task 3: Tarball content checks

**Files:**
- Create: `apps/dist-release/src/contents.mjs`
- Test: `apps/dist-release/src/contents.test.mjs`

**Interfaces:**
- Produces:
  - `allowedEntriesFor(manifest: object): string[]` — prefixes under `package/`: `package/package.json`, `package/README.md`, `package/LICENSE`, plus `package/<f>` for each entry in `manifest.files` (a directory entry gets a trailing `/`).
  - `checkEntries(entries: string[], allowed: string[]): string[]` — problems, empty when clean: any entry ending `.map`, and any file entry (not ending `/`) that neither equals an allowed file nor starts with an allowed directory prefix.
  - `listTarball(file: string): Promise<string[]>` — `tar -tzf` output lines, without `./` prefixes.

- [ ] **Step 1: Write the failing tests**

```js
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { allowedEntriesFor, checkEntries, listTarball } from "./contents.mjs";

const manifest = { files: ["dist"] };

test("a clean package passes", () => {
  const allowed = allowedEntriesFor(manifest);
  assert.deepEqual(
    checkEntries(["package/package.json", "package/LICENSE", "package/dist/", "package/dist/index.js", "package/dist/index.d.ts"], allowed),
    [],
  );
});

test("source maps and declaration maps fail", () => {
  const problems = checkEntries(["package/dist/index.js.map", "package/dist/index.d.ts.map"], allowedEntriesFor(manifest));
  assert.equal(problems.length, 2);
  assert.match(problems[0], /\.map/);
});

test("a stray file outside the allowlist fails", () => {
  const problems = checkEntries(["package/.env", "package/src/index.ts", "package/distractor.js"], allowedEntriesFor(manifest));
  assert.equal(problems.length, 3);
});

test("lists a real tarball", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "contents-"));
  mkdirSync(path.join(dir, "package", "dist"), { recursive: true });
  writeFileSync(path.join(dir, "package", "package.json"), "{}");
  writeFileSync(path.join(dir, "package", "dist", "index.js.map"), "{}");
  const file = path.join(dir, "p.tgz");
  execFileSync("tar", ["-czf", file, "-C", dir, "package"]);
  const entries = await listTarball(file);
  assert.ok(entries.includes("package/dist/index.js.map"));
  assert.deepEqual(checkEntries(entries, allowedEntriesFor(manifest)).length, 1);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm --filter @coder/dist-release test`
Expected: FAIL, `Cannot find module './contents.mjs'`.

- [ ] **Step 3: Implement**

```js
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export function allowedEntriesFor(manifest) {
  const allowed = ["package/package.json", "package/README.md", "package/LICENSE"];
  for (const f of manifest.files ?? []) {
    const entry = `package/${f.replace(/^\.\//, "")}`;
    allowed.push(entry.includes(".") && !entry.endsWith("/") ? entry : `${entry.replace(/\/$/, "")}/`);
  }
  return allowed;
}

export function checkEntries(entries, allowed) {
  const problems = [];
  for (const entry of entries) {
    if (entry.endsWith(".map")) {
      problems.push(`source map: ${entry}`);
      continue;
    }
    if (entry.endsWith("/")) continue;
    const ok = allowed.some((a) => (a.endsWith("/") ? entry.startsWith(a) : entry === a));
    if (!ok) problems.push(`not in the allowlist: ${entry}`);
  }
  return problems;
}

export async function listTarball(file) {
  const { stdout } = await run("tar", ["-tzf", file]);
  return stdout.split("\n").filter(Boolean).map((line) => line.replace(/^\.\//, ""));
}
```

- [ ] **Step 4: Run the tests to see them pass**

Run: `pnpm --filter @coder/dist-release test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/dist-release/src/contents.mjs apps/dist-release/src/contents.test.mjs
git commit -m "feat(dist-release): fail a tarball with source maps or files outside its allowlist

Releases are public and immutable, so anything packed by mistake can
never be taken back.

Assisted-by: AI"
```

---

### Task 4: The pack step, `SHA256SUMS` and the CLI

**Files:**
- Create: `apps/dist-release/src/pack.mjs`
- Create: `apps/dist-release/src/sums.mjs`
- Create: `apps/dist-release/src/cli.mjs`
- Test: `apps/dist-release/src/pack.test.mjs`, `apps/dist-release/src/sums.test.mjs`
- Modify: `apps/dist-release/README.md`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces:
  - `buildPackagesWithoutMaps(repoRoot: string): Promise<void>` — runs `pnpm turbo run build --filter=./packages/* --force -- --sourceMap false --declarationMap false` in `repoRoot`.
  - `packPackage({ repoRoot, pkg, version, license, outDir }): Promise<string>` — returns the written tarball path; throws on any `checkEntries` problem or `assertCoderDepsAreReleaseUrls` failure.
  - `writeSha256Sums(dir: string): Promise<string>` — writes `dir/SHA256SUMS` (`<hex>  <file>` lines, sorted by file name, every `.tgz` in `dir`), returns its path.
  - CLI: `node apps/dist-release/src/cli.mjs build --tag <tag> --out <dir> [--release]`.

- [ ] **Step 1: Write the failing tests**

`sums.test.mjs`:

```js
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { writeSha256Sums } from "./sums.mjs";

test("SHA256SUMS lists every tarball, sorted, in sha256sum format", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sums-"));
  writeFileSync(path.join(dir, "b.tgz"), "bee");
  writeFileSync(path.join(dir, "a.tgz"), "ay");
  writeFileSync(path.join(dir, "notes.txt"), "skip");
  const file = await writeSha256Sums(dir);
  const hex = (s) => createHash("sha256").update(s).digest("hex");
  assert.equal(readFileSync(file, "utf8"), `${hex("ay")}  a.tgz\n${hex("bee")}  b.tgz\n`);
});
```

`pack.test.mjs` packs a real package, so it builds `docs-config` first (small, no `@coder` deps) and `docs-ui` (has one):

```js
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { listTarball } from "./contents.mjs";
import { buildPackagesWithoutMaps, packPackage } from "./pack.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

test("packs a package with release URLs, the version, and no maps", { timeout: 600_000 }, async () => {
  await buildPackagesWithoutMaps(repoRoot);
  const outDir = mkdtempSync(path.join(tmpdir(), "pack-"));
  const file = await packPackage({
    repoRoot,
    pkg: "docs-ui",
    version: "0.1.0",
    license: { spdx: "Apache-2.0", text: "Apache License\n" },
    outDir,
  });
  assert.equal(path.basename(file), "coder-docs-ui-0.1.0.tgz");
  const entries = await listTarball(file);
  assert.ok(entries.includes("package/LICENSE"));
  assert.ok(!entries.some((e) => e.endsWith(".map")));
  const manifest = JSON.parse(execFileSync("tar", ["-xzOf", file, "package/package.json"], { encoding: "utf8" }));
  assert.equal(manifest.version, "0.1.0");
  assert.equal(manifest.license, "Apache-2.0");
  assert.equal(
    manifest.dependencies["@coder/docs-config"],
    "https://github.com/coder/docs-engine-dist/releases/download/v0.1.0/coder-docs-config-0.1.0.tgz",
  );
  assert.ok(!JSON.stringify(manifest).includes("catalog:"));
  assert.ok(!JSON.stringify(manifest).includes("workspace:"));
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm --filter @coder/dist-release test`
Expected: FAIL, missing `./sums.mjs` and `./pack.mjs`.

- [ ] **Step 3: Implement `sums.mjs`**

```js
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export async function writeSha256Sums(dir) {
  const files = (await readdir(dir)).filter((f) => f.endsWith(".tgz")).sort();
  let body = "";
  for (const f of files) {
    body += `${createHash("sha256").update(await readFile(path.join(dir, f))).digest("hex")}  ${f}\n`;
  }
  const out = path.join(dir, "SHA256SUMS");
  await writeFile(out, body);
  return out;
}
```

- [ ] **Step 4: Implement `pack.mjs`**

`pnpm pack` resolves `catalog:` and turns `workspace:*` into the workspace version; the step then rewrites the packed manifest and repacks.

```js
import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { packageTarballName } from "./config.mjs";
import { allowedEntriesFor, checkEntries, listTarball } from "./contents.mjs";
import { assertCoderDepsAreReleaseUrls, rewriteManifest } from "./manifest.mjs";

const run = promisify(execFile);

export async function buildPackagesWithoutMaps(repoRoot) {
  await run(
    "pnpm",
    ["turbo", "run", "build", "--filter=./packages/*", "--force", "--", "--sourceMap", "false", "--declarationMap", "false"],
    { cwd: repoRoot, maxBuffer: 64 * 1024 * 1024 },
  );
}

export async function packPackage({ repoRoot, pkg, version, license, outDir }) {
  const work = await mkdtemp(path.join(tmpdir(), `pack-${pkg}-`));
  try {
    await run("pnpm", ["pack", "--pack-destination", work], { cwd: path.join(repoRoot, "packages", pkg) });
    const [packed] = (await readdir(work)).filter((f) => f.endsWith(".tgz"));
    if (!packed) throw new Error(`pnpm pack wrote no tarball for ${pkg}`);
    await run("tar", ["-xzf", path.join(work, packed), "-C", work]);
    const manifestPath = path.join(work, "package", "package.json");
    const manifest = rewriteManifest(JSON.parse(await readFile(manifestPath, "utf8")), { version, license });
    assertCoderDepsAreReleaseUrls(manifest, version);
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    if (license.text) await writeFile(path.join(work, "package", "LICENSE"), license.text);
    const out = path.join(outDir, packageTarballName(pkg, version));
    await run("tar", ["-czf", out, "-C", work, "package"]);
    const problems = checkEntries(await listTarball(out), allowedEntriesFor(manifest));
    if (problems.length) throw new Error(`${pkg}:\n  ${problems.join("\n  ")}`);
    return out;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
```

- [ ] **Step 5: Run the tests to see them pass**

Run: `pnpm --filter @coder/dist-release test`
Expected: PASS. If `pnpm pack` leaves `catalog:` unresolved, stop and report: the design depends on it.

- [ ] **Step 6: Implement the CLI and document it**

`cli.mjs`, with the kit lines added in Task 6:

```js
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { LICENSE, PUBLISHED_PACKAGES } from "./config.mjs";
import { buildPackagesWithoutMaps, packPackage } from "./pack.mjs";
import { writeSha256Sums } from "./sums.mjs";
import { parseReleaseTag } from "./tag.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { tag: { type: "string" }, out: { type: "string" }, release: { type: "boolean", default: false } },
});

if (positionals[0] !== "build" || !values.tag || !values.out) {
  console.error("usage: cli.mjs build --tag vX.Y.Z --out <dir> [--release]");
  process.exit(2);
}
if (values.release && !LICENSE.spdx) {
  console.error("refusing to build a release: LICENSE.spdx in src/config.mjs is unset");
  process.exit(1);
}

const version = parseReleaseTag(values.tag);
const outDir = path.resolve(values.out);
await mkdir(outDir, { recursive: true });
await buildPackagesWithoutMaps(repoRoot);
for (const pkg of PUBLISHED_PACKAGES) {
  console.log(`packed ${path.basename(await packPackage({ repoRoot, pkg, version, license: LICENSE, outDir }))}`);
}
console.log(`wrote ${await writeSha256Sums(outDir)}`);
```

Add to `README.md`: `node apps/dist-release/src/cli.mjs build --tag v0.0.0 --out dist-out` builds a dry run; `--release` also requires the license to be set.

Run: `node apps/dist-release/src/cli.mjs build --tag v0.0.0 --out "$TMPDIR/dist-out" && cat "$TMPDIR/dist-out/SHA256SUMS"`
Expected: eight `packed` lines and eight sums. Then `node apps/dist-release/src/cli.mjs build --tag v0.0.0 --out "$TMPDIR/x" --release; echo $?` prints the refusal and `1`.

- [ ] **Step 7: Commit and open PR A**

```bash
git add apps/dist-release
git commit -m "feat(dist-release): pack the engine packages for a public release

Each package is packed with pnpm, its @coder dependencies rewritten to
the release's URLs, its license stamped, and its contents checked before
SHA256SUMS is written. --release refuses to run without a license.

Assisted-by: AI"
```

Open draft PR A per AGENTS.md: nothing to see on the site; point to the CI run of the new `test (@coder/dist-release)` job.

---

### Task 5: `DOCS_VERSION` for the offline export

**Files:**
- Modify: `apps/offlinedocs/scripts/sync-helpers.mjs`
- Modify: `apps/offlinedocs/scripts/sync-docs.mjs:25-30`
- Test: `apps/offlinedocs/scripts/sync-helpers.test.mjs`
- Modify: `apps/offlinedocs/README.md` (document `DOCS_VERSION`)

**Interfaces:**
- Produces: `exportVersionFromEnv(env): { id: string, label: string, ref: string, latest: true }`.

- [ ] **Step 1: Write the failing tests**

Append to `sync-helpers.test.mjs`:

```js
import { exportVersionFromEnv } from "./sync-helpers.mjs";

test("DOCS_VERSION names the export's version", () => {
  assert.deepEqual(exportVersionFromEnv({}), { id: "main", label: "main", ref: "main", latest: true });
  assert.deepEqual(exportVersionFromEnv({ DOCS_VERSION: "main" }), { id: "main", label: "main", ref: "main", latest: true });
  assert.deepEqual(exportVersionFromEnv({ DOCS_VERSION: "v2.38.1" }), { id: "2.38.1", label: "v2.38.1", ref: "main", latest: true });
  assert.deepEqual(exportVersionFromEnv({ DOCS_VERSION: "2.38.1", DOCS_REF: "v2.38.1" }), { id: "2.38.1", label: "v2.38.1", ref: "v2.38.1", latest: true });
  assert.deepEqual(exportVersionFromEnv({ DOCS_VERSION: "v2.38" }), { id: "2.38", label: "v2.38", ref: "main", latest: true });
  assert.deepEqual(exportVersionFromEnv({ DOCS_VERSION: "" }), exportVersionFromEnv({}));
});

test("a DOCS_VERSION that isn't a version or main fails the sync", () => {
  for (const value of ["latest", "v2", "2.38.1-rc.1", "release/2.38", " v2.38.1"]) {
    assert.throws(() => exportVersionFromEnv({ DOCS_VERSION: value }), /DOCS_VERSION/, value);
  }
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm --filter @coder/offlinedocs test`
Expected: FAIL, `exportVersionFromEnv` is not exported.

- [ ] **Step 3: Implement**

Add to `sync-helpers.mjs`:

```js
const VERSION = /^v?(\d+\.\d+(?:\.\d+)?)$/;

/**
 * The single version an offline export renders, from DOCS_VERSION (`v2.38.1`, `2.38`, or `main`).
 *
 * @param {Record<string, string | undefined>} env - process.env
 */
export function exportVersionFromEnv(env) {
  const ref = env.DOCS_REF ?? "main";
  const value = env.DOCS_VERSION ?? "";
  if (value === "" || value === "main") return { id: "main", label: "main", ref, latest: true };
  const match = VERSION.exec(value);
  if (!match) throw new Error(`DOCS_VERSION must look like v2.38.1, v2.38 or main, got ${JSON.stringify(value)}`);
  return { id: match[1], label: `v${match[1]}`, ref, latest: true };
}
```

In `sync-docs.mjs`, replace the hard-coded `const version = { … }` with:

```js
const version = exportVersionFromEnv(process.env);
```

and add `exportVersionFromEnv` to the `./sync-helpers.mjs` import.

- [ ] **Step 4: Run the tests and the fixture build**

Run: `pnpm --filter @coder/offlinedocs test && DOCS_VERSION=v0.0.1 pnpm --filter @coder/offlinedocs build`
Expected: tests PASS; the build finishes. Then load `apps/offlinedocs/out/index.html` with jsdom in a one-off `node -e` and confirm the version label text `v0.0.1` appears in the version control; if the single-version export shows no version label anywhere, note that in the PR rather than adding one.

- [ ] **Step 5: Commit**

```bash
git add apps/offlinedocs
git commit -m "feat(offlinedocs): name the export's version with DOCS_VERSION

The export always called itself main, whatever ref it was built from;
a release's offline docs need to say which release they are.

Assisted-by: AI"
```

---

### Task 6: Assemble the builder kit and its lockfile

**Files:**
- Create: `apps/dist-release/src/kit.mjs`
- Create: `apps/dist-release/src/lockfile.mjs`
- Create: `apps/dist-release/src/serve.mjs`
- Test: `apps/dist-release/src/kit.test.mjs`, `apps/dist-release/src/lockfile.test.mjs`
- Modify: `apps/dist-release/src/cli.mjs`

**Interfaces:**
- Consumes: Tasks 1–4.
- Produces:
  - `KIT_ALLOW: string[]` — kit entries under `coder-docs-builder/`: `package.json`, `pnpm-lock.yaml`, `README.md`, `LICENSE`, `next.config.mjs`, `postcss.config.mjs`, `source.config.ts`, `tsconfig.json`, `app/`, `lib/`, `fixtures/`, `scripts/sync-docs.mjs`, `scripts/sync-helpers.mjs`, `scripts/vendor/`.
  - `assembleKit({ repoRoot, version, license, workDir }): Promise<string>` — returns the kit directory (`workDir/coder-docs-builder`).
  - `serveDirectory(dir: string): Promise<{ url: string, close(): Promise<void> }>` — static file server on `127.0.0.1`, random port.
  - `writeLocalPnpmfile(kitDir: string, releaseBase: string, localBase: string): Promise<void>` — writes `.pnpmfile.cjs` whose `readPackage` hook rewrites any dependency value starting with `releaseBase` to `localBase` + the same file name.
  - `finalizeKitLockfile(text: string, { localBase: string, releaseBase: string }): string` — replaces every `localBase` with `releaseBase`, drops the `pnpmfileChecksum:` line, and throws if `127.0.0.1` remains.
  - `generateKitLockfile({ kitDir, assetsDir, version }): Promise<void>` — serves `assetsDir`, writes the pnpmfile, runs `pnpm install --lockfile-only --ignore-workspace`, keeps the local lockfile as `pnpm-lock.local.yaml` for the smoke test, and writes the finalized `pnpm-lock.yaml`.
  - `packKit({ workDir, version, outDir }): Promise<string>` — removes `.pnpmfile.cjs` and `pnpm-lock.local.yaml`, checks entries against `KIT_ALLOW` (no `.map`), and writes `coder-docs-builder-<version>.tgz`.

How the kit is built:

1. `pnpm pack` `apps/offlinedocs` (resolves `catalog:`), extract it, and rename `package/` to `coder-docs-builder/`.
2. Delete every entry not in `KIT_ALLOW`.
3. Copy `apps/docs/scripts/relocate-twins.mjs` and `apps/docs/scripts/archive-layout-helpers.mjs` into `scripts/vendor/`.
4. Check the vendored scripts' imports: each relative import must exist in `scripts/vendor/`, and each bare `@coder/<pkg>` import adds `@coder/<pkg>` to the kit's dependencies (then rewritten to a URL like the others). Any other bare import must already be a kit dependency, or the assembly throws.
5. Rewrite `package.json` with `rewriteManifest(…, { keepScripts: true })`, set `name` to `coder-docs-builder`, and set `scripts.build` to `next build && node scripts/vendor/relocate-twins.mjs out`. Semantic search is opt-in and its model isn't shipped, so the kit omits `semantic-index.mjs`.
6. Write the kit README: the commands from spec section 5, what `DOCS_ROOT` and `DOCS_VERSION` take, and that semantic search isn't included.

The lockfile can't be generated against the real URLs before they exist.
Generating it against a local server and then swapping the base works because a tarball's integrity hash depends only on its bytes, and the packed bytes already carry the real URLs.

- [ ] **Step 1: Write the failing lockfile tests**

```js
import assert from "node:assert/strict";
import test from "node:test";
import { finalizeKitLockfile } from "./lockfile.mjs";

const releaseBase = "https://github.com/coder/docs-engine-dist/releases/download/v0.1.0/";
const localBase = "http://127.0.0.1:51234/";

const local = `lockfileVersion: '9.0'

pnpmfileChecksum: sha256-abc

importers:
  .:
    dependencies:
      '@coder/docs-ui':
        specifier: ${localBase}coder-docs-ui-0.1.0.tgz
        version: ${localBase}coder-docs-ui-0.1.0.tgz

packages:
  '@coder/docs-ui@${localBase}coder-docs-ui-0.1.0.tgz':
    resolution: {integrity: sha512-XYZ, tarball: ${localBase}coder-docs-ui-0.1.0.tgz}
`;

test("swaps the local base for the release base and keeps the integrity", () => {
  const out = finalizeKitLockfile(local, { localBase, releaseBase });
  assert.ok(!out.includes("127.0.0.1"));
  assert.ok(!out.includes("pnpmfileChecksum"));
  assert.ok(out.includes(`tarball: ${releaseBase}coder-docs-ui-0.1.0.tgz`));
  assert.ok(out.includes("integrity: sha512-XYZ"));
});

test("a leftover local URL fails", () => {
  assert.throws(
    () => finalizeKitLockfile(`${local}  extra: http://127.0.0.1:9/x.tgz\n`, { localBase, releaseBase }),
    /127\.0\.0\.1/,
  );
});
```

- [ ] **Step 2: Write the failing kit test**

```js
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { assembleKit } from "./kit.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

test("the kit holds the offline app, vendored scripts, and URL dependencies", { timeout: 300_000 }, async () => {
  const kitDir = await assembleKit({
    repoRoot,
    version: "0.1.0",
    license: { spdx: null, text: null },
    workDir: mkdtempSync(path.join(tmpdir(), "kit-")),
  });
  const manifest = JSON.parse(readFileSync(path.join(kitDir, "package.json"), "utf8"));
  assert.equal(manifest.name, "coder-docs-builder");
  assert.equal(manifest.scripts.build, "next build && node scripts/vendor/relocate-twins.mjs out");
  for (const [name, spec] of Object.entries(manifest.dependencies)) {
    if (name.startsWith("@coder/")) assert.match(spec, /^https:\/\/github\.com\/coder\/docs-engine-dist\/releases\/download\/v0\.1\.0\//);
    assert.ok(!spec.startsWith("catalog:") && !spec.startsWith("workspace:"), name);
  }
  assert.ok(existsSync(path.join(kitDir, "scripts/vendor/relocate-twins.mjs")));
  assert.ok(existsSync(path.join(kitDir, "scripts/vendor/archive-layout-helpers.mjs")));
  assert.ok(existsSync(path.join(kitDir, "fixtures/docs/manifest.json")));
  for (const gone of ["vercel.json", "scripts/build-output.mjs", "scripts/sync-helpers.test.mjs"]) {
    assert.ok(!existsSync(path.join(kitDir, gone)), gone);
  }
});
```

Add a third test for step 4 of the assembly: call the exported `checkVendoredImports(kitDir, manifest)` on a temp kit whose `scripts/vendor/x.mjs` imports `./missing.mjs`, and on one that imports `left-pad`, expecting a throw naming the import each time; and on one that imports `@coder/docs-manifest/version-segment`, expecting `@coder/docs-manifest` to be added to the returned dependencies.

- [ ] **Step 3: Run them to see them fail**

Run: `pnpm --filter @coder/dist-release test`
Expected: FAIL, missing modules.

- [ ] **Step 4: Implement `serve.mjs`, `lockfile.mjs` and `kit.mjs`**

`serve.mjs`:

```js
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";

export async function serveDirectory(dir) {
  const server = createServer(async (req, res) => {
    const name = path.basename(decodeURIComponent(new URL(req.url, "http://x").pathname));
    const file = path.join(dir, name);
    if (!(await stat(file).catch(() => null))?.isFile()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": "application/gzip" });
    createReadStream(file).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}/`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
```

`lockfile.mjs`:

```js
import { execFile } from "node:child_process";
import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { releaseBaseUrl } from "./config.mjs";
import { serveDirectory } from "./serve.mjs";

const run = promisify(execFile);

export async function writeLocalPnpmfile(kitDir, releaseBase, localBase) {
  const hook = `module.exports = { hooks: { readPackage(pkg) {
  for (const field of ["dependencies", "peerDependencies", "optionalDependencies"]) {
    for (const [name, spec] of Object.entries(pkg[field] || {})) {
      if (typeof spec === "string" && spec.startsWith(${JSON.stringify(releaseBase)})) {
        pkg[field][name] = ${JSON.stringify(localBase)} + spec.slice(${releaseBase.length});
      }
    }
  }
  return pkg;
} } };
`;
  await writeFile(path.join(kitDir, ".pnpmfile.cjs"), hook);
}

export function finalizeKitLockfile(text, { localBase, releaseBase }) {
  const out = text
    .split(localBase)
    .join(releaseBase)
    .split("\n")
    .filter((line) => !line.startsWith("pnpmfileChecksum:"))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");
  if (out.includes("127.0.0.1")) throw new Error("finalized kit lockfile still references 127.0.0.1");
  return out;
}

export async function generateKitLockfile({ kitDir, assetsDir, version }) {
  const releaseBase = releaseBaseUrl(version);
  const server = await serveDirectory(assetsDir);
  try {
    await writeLocalPnpmfile(kitDir, releaseBase, server.url);
    await run("pnpm", ["install", "--lockfile-only", "--ignore-workspace"], { cwd: kitDir, maxBuffer: 64 * 1024 * 1024 });
  } finally {
    await server.close();
  }
  const lockfile = path.join(kitDir, "pnpm-lock.yaml");
  const local = await readFile(lockfile, "utf8");
  await rename(lockfile, path.join(kitDir, "pnpm-lock.local.yaml"));
  await writeFile(lockfile, finalizeKitLockfile(local, { localBase: server.url, releaseBase }));
}
```

The local lockfile records the server's port. The smoke test in Task 7 starts its own server, so it rewrites `pnpm-lock.local.yaml` to its port with the same split/join before installing.

`kit.mjs`: implement the six assembly steps listed above, exporting `KIT_ALLOW`, `assembleKit`, `checkVendoredImports(kitDir, manifest): object` (returns the manifest with any added `@coder` dependencies) and `packKit`.
Find imports in the vendored scripts with `es-module-lexer` if it is already in `pnpm-lock.yaml` (check with `grep -n "es-module-lexer" pnpm-lock.yaml`); otherwise add it as a devDependency of `@coder/dist-release` and say why in the commit.
Reuse `rewriteManifest`, `assertCoderDepsAreReleaseUrls`, `checkEntries` and `listTarball`; `packKit` builds its allowed list from `KIT_ALLOW` mapped to `coder-docs-builder/<entry>`.

- [ ] **Step 5: Wire the kit into the CLI**

After the package loop in `cli.mjs`, before `writeSha256Sums`:

```js
const workDir = await mkdtemp(path.join(tmpdir(), "kit-"));
const kitDir = await assembleKit({ repoRoot, version, license: LICENSE, workDir });
await generateKitLockfile({ kitDir, assetsDir: outDir, version });
console.log(`packed ${path.basename(await packKit({ workDir, version, outDir }))}`);
```

`packKit` must run after the smoke test in Task 7, so leave a clearly named `smokeTestKit` call site for Task 7 between `generateKitLockfile` and `packKit`.

- [ ] **Step 6: Run the tests to see them pass**

Run: `pnpm --filter @coder/dist-release test`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add apps/dist-release pnpm-lock.yaml
git commit -m "feat(dist-release): assemble the offline-docs builder kit

The kit is the offline app with its two build scripts vendored, its
@coder dependencies pointed at the release, and a lockfile whose
integrity hashes match the published tarballs.

Assisted-by: AI"
```

---

### Task 7: Kit smoke test, gitleaks, and the CI dry run

**Files:**
- Create: `apps/dist-release/src/smoke.mjs`
- Test: `apps/dist-release/src/smoke.test.mjs`
- Modify: `apps/dist-release/src/cli.mjs`
- Modify: `.github/workflows/ci.yml` (new job `dist-dry-run`, added to `check.needs`)

**Interfaces:**
- Consumes: Task 6's `serveDirectory`, `writeLocalPnpmfile`, kit directory and `pnpm-lock.local.yaml`.
- Produces: `smokeTestKit({ kitDir, assetsDir, version }): Promise<void>` — copies the kit to a temp dir, serves `assetsDir`, rewrites `pnpm-lock.local.yaml` to the server's port as `pnpm-lock.yaml`, writes the pnpmfile, runs `pnpm install --frozen-lockfile --ignore-workspace`, then `pnpm build` with `DOCS_VERSION=v<version>` and an env that has no `DOCS_ROOT`, `DOCS_REPO`, `DOCS_GITHUB_TOKEN` or `VERCEL`, and asserts `out/index.html` exists.

- [ ] **Step 1: Write the failing smoke test**

`smoke.test.mjs` runs the whole CLI path on a fresh output dir, because the smoke test needs real packed assets:

```js
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), "cli.mjs");

test("a dry run packs, smoke-builds the kit, and writes every asset", { timeout: 1_800_000 }, () => {
  const out = mkdtempSync(path.join(tmpdir(), "dry-"));
  execFileSync("node", [cli, "build", "--tag", "v0.0.0", "--out", out], { stdio: "inherit" });
  for (const f of ["coder-docs-builder-0.0.0.tgz", "coder-docs-config-0.0.0.tgz", "SHA256SUMS"]) {
    assert.ok(existsSync(path.join(out, f)), f);
  }
});
```

Gate it behind `DIST_SMOKE=1` with `{ skip: !process.env.DIST_SMOKE }`, so the package's ordinary `test` job stays fast; the `dist-dry-run` CI job sets it.

- [ ] **Step 2: Run it to see it fail**

First add `import { smokeTestKit } from "./smoke.mjs";` and the `smokeTestKit({ kitDir, assetsDir: outDir, version })` call to `cli.mjs` at the Task 6 call site, without creating `smoke.mjs`.
Without that, the test would pass before any smoke test exists.

Run: `DIST_SMOKE=1 pnpm --filter @coder/dist-release test`
Expected: FAIL, `Cannot find module './smoke.mjs'`.

- [ ] **Step 3: Implement `smoke.mjs` and call it from the CLI**

Implement `smokeTestKit` as described in the Interfaces block, using `execFile` with `maxBuffer: 64 * 1024 * 1024`, and a minimal env built from `PATH`, `HOME` and `TMPDIR` only, plus `DOCS_VERSION`.
After `pnpm build`, parse `out/index.html` with `jsdom` (already a devDependency elsewhere; add it to `@coder/dist-release` devDependencies at the same `25.0.1`) and assert `document.title` is non-empty, rather than only checking the file exists.
Call it at the Task 6 call site in `cli.mjs`.

- [ ] **Step 4: Run it to see it pass**

Run: `DIST_SMOKE=1 pnpm --filter @coder/dist-release test`
Expected: PASS in under 30 minutes on a laptop.

- [ ] **Step 5: Build the planted secret at run time and pin gitleaks**

Never commit a secret-shaped fixture.
AWS's documented example key (`AKIAIOSFODNN7EXAMPLE`) is safe to commit, but gitleaks allowlists it, so it cannot prove the scan works.
The CI step below builds a throwaway secret at run time from two halves that are not secret-shaped on their own, writes it under `$RUNNER_TEMP`, and requires gitleaks to flag it.

Pin gitleaks the way `ci.yml` pins actionlint: pick the latest release, then record its version and sha256.

```bash
v=$(gh api repos/gitleaks/gitleaks/releases/latest --jq .tag_name | sed 's/^v//')
curl -fsSL "https://github.com/gitleaks/gitleaks/releases/download/v$v/gitleaks_${v}_checksums.txt" | grep linux_x64.tar.gz
```

- [ ] **Step 6: Add the `dist-dry-run` CI job**

Add to `ci.yml` before `check:`, and add `dist-dry-run` to `check.needs`:

```yaml
  dist-dry-run:
    name: public release dry run
    runs-on: ubuntu-latest
    env:
      GITLEAKS_VERSION: <version from Step 5>
      GITLEAKS_SHA256: <sha256 from Step 5>
    steps:
      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4
      - uses: ./.github/actions/setup
      - name: Install gitleaks
        run: |
          set -euo pipefail
          tarball="gitleaks_${GITLEAKS_VERSION}_linux_x64.tar.gz"
          cd "$RUNNER_TEMP"
          curl -fsSLO "https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}/$tarball"
          echo "$GITLEAKS_SHA256  $tarball" | sha256sum -c -
          tar -xzf "$tarball" gitleaks
          echo "$RUNNER_TEMP" >> "$GITHUB_PATH"
      - name: gitleaks catches a planted secret
        run: |
          mkdir -p "$RUNNER_TEMP/leak"
          printf 'AWS_ACCESS_KEY_ID=%s%s\n' AKIA ABCDEFGHIJKLMNOP > "$RUNNER_TEMP/leak/config.env"
          if gitleaks dir --no-banner "$RUNNER_TEMP/leak"; then
            echo "::error::gitleaks did not flag the planted secret"
            exit 1
          fi
      - name: Pack, assemble and smoke-test the kit
        env:
          DIST_SMOKE: "1"
        run: pnpm --filter @coder/dist-release test
      - name: Build the dry-run assets
        run: node apps/dist-release/src/cli.mjs build --tag v0.0.0 --out "$RUNNER_TEMP/dist-out"
      - name: Scan the unpacked assets
        run: |
          set -euo pipefail
          mkdir -p "$RUNNER_TEMP/unpacked"
          for f in "$RUNNER_TEMP"/dist-out/*.tgz; do
            d="$RUNNER_TEMP/unpacked/$(basename "$f" .tgz)"
            mkdir -p "$d" && tar -xzf "$f" -C "$d"
          done
          gitleaks dir --no-banner --redact "$RUNNER_TEMP/unpacked"
```

The smoke test and the asset build both run the CLI, so drop the separate "Build the dry-run assets" step and have the smoke test write to `$RUNNER_TEMP/dist-out` (pass the directory through `DIST_OUT`) if the job takes more than 25 minutes.

Run: `pnpm lint:actions`
Expected: no findings.

- [ ] **Step 7: Commit and open PR B**

```bash
git add apps/dist-release .github/workflows/ci.yml pnpm-lock.yaml
git commit -m "ci: dry-run the public release on every pull request

Packs every package, assembles and builds the kit from the packed files
alone, and runs gitleaks over the unpacked assets, so a release that
cannot install or carries a secret fails before anything is public.

Assisted-by: AI"
```

Open draft PR B, stacked on A; its QA points to the `public release dry run` job.

---

### Task 8: `release-dist.yml`

**Files:**
- Create: `.github/workflows/release-dist.yml`
- Test: `apps/dist-release/src/workflow.test.mjs`

**Interfaces:**
- Consumes: the CLI (`--release`), Task 7's gitleaks pinning.

- [ ] **Step 1: Write the failing workflow test**

Reading the workflow as YAML text is fine here; it isn't HTML.

```js
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const workflow = readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../.github/workflows/release-dist.yml"),
  "utf8",
);

test("the release workflow never deletes or edits a release or tag", () => {
  for (const banned of [/gh release (delete|edit|upload)/, /-X\s*(DELETE|PATCH)/i, /--method\s*(DELETE|PATCH)/i, /deleteRelease|updateRelease|git push .*--delete|git tag -d/]) {
    assert.doesNotMatch(workflow, banned);
  }
});

test("publishing is bound to the docs-dist environment and builds with --release", () => {
  assert.match(workflow, /environment:\s*docs-dist/);
  assert.match(workflow, /cli\.mjs build --tag "\$\{\{ github\.ref_name \}\}" --out [^\n]* --release/);
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `pnpm --filter @coder/dist-release test`
Expected: FAIL, `ENOENT` for `release-dist.yml`.

- [ ] **Step 3: Resolve the action pins**

```bash
for a in actions/attest-build-provenance actions/create-github-app-token; do
  tag=$(gh api repos/$a/releases/latest --jq .tag_name)
  echo "$a $tag $(gh api repos/$a/git/ref/tags/$tag --jq .object.sha)"
done
```

If an `object.type` is `tag` rather than `commit`, dereference it with `gh api repos/$a/git/tags/<sha> --jq .object.sha`.

- [ ] **Step 4: Write the workflow**

```yaml
name: Release to docs-engine-dist

on:
  push:
    tags: ["v*"]

permissions:
  contents: read

concurrency:
  group: release-dist
  cancel-in-progress: false

jobs:
  build:
    name: build release assets
    runs-on: ubuntu-latest
    env:
      GITLEAKS_VERSION: <same as ci.yml>
      GITLEAKS_SHA256: <same as ci.yml>
    steps:
      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4
        with:
          fetch-depth: 0
      - name: Require a release tag on main
        env:
          TAG: ${{ github.ref_name }}
        run: |
          set -euo pipefail
          [[ "$TAG" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "::error::$TAG is not vMAJOR.MINOR.PATCH"; exit 1; }
          git fetch --no-tags origin main
          git merge-base --is-ancestor "$GITHUB_SHA" origin/main || { echo "::error::$TAG is not on main"; exit 1; }
      - uses: ./.github/actions/setup
      - name: Install gitleaks
        run: <same script as ci.yml's dist-dry-run>
      - name: Pack, assemble and smoke-test
        env:
          DIST_SMOKE: "1"
        run: node apps/dist-release/src/cli.mjs build --tag "${{ github.ref_name }}" --out "$RUNNER_TEMP/dist-out" --release
      - name: Scan the unpacked assets
        run: <same script as ci.yml's dist-dry-run>
      - uses: actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a # v7.0.1
        with:
          name: release-assets
          path: ${{ runner.temp }}/dist-out/
          if-no-files-found: error

  publish:
    name: publish to docs-engine-dist
    needs: build
    runs-on: ubuntu-latest
    environment: docs-dist
    permissions:
      contents: read
      id-token: write
      attestations: write
    steps:
      - uses: actions/download-artifact@d3f86a106a0bac45b974a628896c90dbdf5c8093 # v4
        with:
          name: release-assets
          path: assets
      - name: Check the sums
        working-directory: assets
        run: sha256sum -c SHA256SUMS
      - uses: actions/attest-build-provenance@<sha> # <tag>
        with:
          subject-path: assets/*
      - uses: actions/create-github-app-token@<sha> # <tag>
        id: app
        with:
          app-id: ${{ vars.DIST_APP_ID }}
          private-key: ${{ secrets.DIST_APP_PRIVATE_KEY }}
          owner: coder
          repositories: docs-engine-dist
      - name: Create the release
        env:
          GH_TOKEN: ${{ steps.app.outputs.token }}
          TAG: ${{ github.ref_name }}
        run: |
          set -euo pipefail
          if gh release view "$TAG" --repo coder/docs-engine-dist >/dev/null 2>&1; then
            echo "::error::$TAG already exists on coder/docs-engine-dist"; exit 1
          fi
          gh release create "$TAG" assets/* --repo coder/docs-engine-dist --target main \
            --title "$TAG" --notes "Built from coder/docs-engine@${GITHUB_SHA}. Verify with SHA256SUMS."
```

Replace each `<…>` with the values from Step 3 and Task 7 Step 5; no placeholder may remain (`grep -n '<' .github/workflows/release-dist.yml` shows only YAML, no `<sha>`).

- [ ] **Step 5: Run the tests and actionlint**

Run: `pnpm --filter @coder/dist-release test && pnpm lint:actions`
Expected: PASS, no findings.

- [ ] **Step 6: Commit**

```bash
git add .github/workflows/release-dist.yml apps/dist-release/src/workflow.test.mjs
git commit -m "ci: publish a tagged release to docs-engine-dist

A v* tag on main builds and checks the assets without secrets, then the
docs-dist environment attests them and creates the release with a
short-lived app token. The job only creates; it never edits or deletes.

Assisted-by: AI"
```

---

### Task 9: Dist-repository files and the operator runbook

**Files:**
- Create: `apps/dist-release/dist-repo/README.md`
- Create: `apps/dist-release/dist-repo/CODEOWNERS`
- Modify: `apps/dist-release/README.md` (the release runbook)

These files are the source for `coder/docs-engine-dist`; Nick copies them there in a pull request, since agents don't push to that repository.

- [ ] **Step 1: Write `dist-repo/CODEOWNERS`**

```
* @nickvigilante
```

- [ ] **Step 2: Write `dist-repo/README.md`**

It says, in one sentence per line:

- The repository holds built releases of Coder's docs engine, for building Coder's documentation; it holds no source.
- The engine is not a general-purpose docs framework and isn't supported for other uses.
- How to build offline docs from any `coder/coder` commit: the spec section 5 commands with `v0.1.0`.
- How to check a download: `sha256sum -c SHA256SUMS`.
- A bad release: a vulnerable release is superseded by a fixed one and a GitHub Security Advisory; a release containing something that must not be downloadable is deleted by an admin after any secret is rotated, and its tag is never reused.

- [ ] **Step 3: Write the runbook in `apps/dist-release/README.md`**

The order, from spec "Setup Nick does": the two GitHub Apps; the **Tag creation** ruleset with the publishing app's id; secret scanning and push protection; the `docs-dist` environment limited to `main` with `DIST_APP_ID` (variable) and `DIST_APP_PRIVATE_KEY` (secret); `LICENSE.spdx` and `LICENSE.text` set in `src/config.mjs` from Legal's decision; the dist-repo files merged; then `git tag v0.1.0 origin/main && git push origin v0.1.0`.
Then the post-publish check from a machine with no GitHub credentials: download the kit and one package, `sha256sum -c SHA256SUMS`, `pnpm install --frozen-lockfile` in the kit, `DOCS_ROOT=<coder/coder>/docs DOCS_VERSION=v2.37.3 pnpm build`; and from a machine with docs-engine access, `gh attestation verify coder-docs-builder-0.1.0.tgz --repo coder/docs-engine`.

- [ ] **Step 4: Commit and open PR C**

```bash
git add apps/dist-release
git commit -m "docs(dist-release): add the dist repository's README and CODEOWNERS, and the release runbook

Assisted-by: AI"
```

Open draft PR C, stacked on B. Its body lists the operator steps from the runbook and says the `v0.1.0` tag waits for Legal's license decision.
