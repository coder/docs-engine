import { execFile } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { copyFile, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { builtinModules } from "node:module";
import path from "node:path";
import { promisify } from "node:util";
import { init, parse } from "es-module-lexer";
import { KIT_NAME, PUBLISHED_PACKAGES, kitTarballName, releaseBaseUrl } from "./config.mjs";
import { checkEntries, listTarball, readTarballEntry } from "./contents.mjs";
import { assertReleaseDependencies, rewriteManifest } from "./manifest.mjs";

const run = promisify(execFile);
await init;

export const KIT_ALLOW = [
  "package.json",
  "pnpm-lock.yaml",
  "README.md",
  "LICENSE",
  "next.config.mjs",
  "postcss.config.mjs",
  "source.config.ts",
  "tsconfig.json",
  "app/",
  "lib/",
  "fixtures/",
  "code-server-docs.json",
  "scripts/code-server-docs.mjs",
  "scripts/sync-docs.mjs",
  "scripts/sync-helpers.mjs",
  "scripts/vendor/",
];

const VENDORED = ["relocate-twins.mjs", "archive-layout-helpers.mjs"];
const KIT_SCRIPTS = ["sync", "postsync", "dev", "prebuild", "build", "pretypecheck", "typecheck"];
const DEP_FIELDS = ["dependencies", "peerDependencies", "optionalDependencies"];
const SCOPE = "@coder/";

async function pruneToAllowlist(dir, rel = "") {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const relPath = rel + entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const prefix = `${relPath}/`;
      if (KIT_ALLOW.includes(prefix)) continue;
      if (KIT_ALLOW.some((a) => a.startsWith(prefix))) await pruneToAllowlist(full, prefix);
      else await rm(full, { recursive: true, force: true });
    } else if (!KIT_ALLOW.includes(relPath)) {
      await rm(full, { force: true });
    }
  }
}

const packageNameOf = (specifier) => specifier.match(/^(?:@[^/]+\/)?[^/]+/)[0];

export function checkVendoredImports(kitDir, manifest) {
  const out = structuredClone(manifest);
  out.dependencies ??= {};
  const vendorDir = path.join(kitDir, "scripts", "vendor");
  const problems = [];
  for (const file of readdirSync(vendorDir).filter((f) => /\.[cm]?js$/.test(f))) {
    const [imports] = parse(readFileSync(path.join(vendorDir, file), "utf8"), file);
    for (const { n: specifier, d } of imports) {
      if (d === -2) continue; // import.meta
      if (specifier === undefined) {
        problems.push(`${file}: an import whose specifier is not a string literal`);
      } else if (specifier.startsWith(".")) {
        const target = path.resolve(vendorDir, specifier);
        if (path.dirname(target) !== vendorDir || !existsSync(target)) {
          problems.push(`${file}: ${specifier} is not vendored`);
        }
      } else if (specifier.startsWith("node:") || builtinModules.includes(specifier)) {
        continue;
      } else if (specifier.startsWith(SCOPE)) {
        out.dependencies[packageNameOf(specifier)] ??= "*";
      } else if (!(packageNameOf(specifier) in out.dependencies)) {
        problems.push(`${file}: ${specifier} is not a kit dependency`);
      }
    }
  }
  if (problems.length) throw new Error(`vendored scripts:\n  ${problems.join("\n  ")}`);
  return out;
}

export function assertNoCoderDevDependencies(manifest) {
  const coder = Object.keys(manifest.devDependencies ?? {}).filter((n) => n.startsWith(SCOPE));
  if (coder.length) {
    throw new Error(`the kit's devDependencies would resolve from npm: ${coder.join(", ")}`);
  }
}

export function assertCoderDepsArePublished(manifest) {
  const unpublished = DEP_FIELDS.flatMap((field) =>
    Object.keys(manifest[field] ?? {}).filter(
      (name) => name.startsWith(SCOPE) && !PUBLISHED_PACKAGES.includes(name.slice(SCOPE.length)),
    ),
  );
  if (unpublished.length) {
    throw new Error(`the kit depends on unpublished packages: ${unpublished.join(", ")}`);
  }
}

const kitReadme = (version) => `# ${KIT_NAME}

Builds the offline Coder documentation from a \`docs/\` tree with the docs-engine v${version} release.

\`\`\`sh
curl -fsSLO ${releaseBaseUrl(version)}${kitTarballName(version)}
tar -xzf ${kitTarballName(version)} && cd ${KIT_NAME}
pnpm install --frozen-lockfile
DOCS_ROOT=/path/to/coder/docs DOCS_VERSION=v2.38.1 pnpm build
tar -czf coder_docs_v2.38.1.tgz -C out .
\`\`\`

- \`DOCS_ROOT\` is the path to any \`docs/\` tree on disk, such as \`docs/\` in a coder/coder checkout or an exported tree with no git history.
  Without it, the build uses the small fixture corpus under \`fixtures/docs\`.
- \`DOCS_VERSION\` is the version the export names itself: \`v2.38.1\`, \`2.38.1\`, \`v2.38\` or \`main\` (the default).
  Anything else fails the build.
- The \`@coder\` packages come from the same docs-engine release, and every other package from the public npm registry, all pinned by \`pnpm-lock.yaml\`.

Semantic search is not included: its model is not shipped, so the export has keyword search only.
`;

export async function assembleKit({ repoRoot, version, license, workDir }) {
  if (!license.text?.trim()) throw new Error("the kit: no license text to write as LICENSE");
  await run("pnpm", ["pack", "--pack-destination", workDir], {
    cwd: path.join(repoRoot, "apps", "offlinedocs"),
  });
  const [packed] = (await readdir(workDir)).filter((f) => f.endsWith(".tgz"));
  if (!packed) throw new Error("pnpm pack wrote no tarball for apps/offlinedocs");
  await run("tar", ["-xzf", path.join(workDir, packed), "-C", workDir]);
  await rm(path.join(workDir, packed));
  const kitDir = path.join(workDir, KIT_NAME);
  await rename(path.join(workDir, "package"), kitDir);
  await pruneToAllowlist(kitDir);

  const vendorDir = path.join(kitDir, "scripts", "vendor");
  await mkdir(vendorDir, { recursive: true });
  for (const file of VENDORED) {
    await copyFile(
      path.join(repoRoot, "apps", "docs", "scripts", file),
      path.join(vendorDir, file),
    );
  }

  const manifestPath = path.join(kitDir, "package.json");
  const packedManifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const withVendored = checkVendoredImports(kitDir, packedManifest);
  assertCoderDepsArePublished(withVendored);
  const manifest = rewriteManifest(withVendored, { version, license, keepScripts: true });
  manifest.name = KIT_NAME;
  // The build tools (tsx, Tailwind, TypeScript) are devDependencies the kit's build needs.
  assertNoCoderDevDependencies(packedManifest);
  manifest.devDependencies = packedManifest.devDependencies;
  // Newer pnpm refuses URL dependencies of URL dependencies, so pin the pnpm that wrote the lockfile.
  manifest.packageManager = JSON.parse(
    await readFile(path.join(repoRoot, "package.json"), "utf8"),
  ).packageManager;
  manifest.scripts = Object.fromEntries(
    KIT_SCRIPTS.filter((s) => s in manifest.scripts).map((s) => [s, manifest.scripts[s]]),
  );
  manifest.scripts.build = "next build && node scripts/vendor/relocate-twins.mjs out";
  assertReleaseDependencies(manifest, version);
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  await writeFile(path.join(kitDir, "README.md"), kitReadme(version));
  await writeFile(path.join(kitDir, "LICENSE"), license.text);
  return kitDir;
}

export async function packKit({ workDir, version, license, outDir }) {
  const kitDir = path.join(workDir, KIT_NAME);
  await rm(path.join(kitDir, ".pnpmfile.cjs"), { force: true });
  await rm(path.join(kitDir, "pnpm-lock.local.yaml"), { force: true });
  const out = path.join(outDir, kitTarballName(version));
  await run("tar", ["-czf", out, "-C", workDir, KIT_NAME]);
  const problems = checkEntries(
    await listTarball(out),
    KIT_ALLOW.map((entry) => `${KIT_NAME}/${entry}`),
  );
  if ((await readTarballEntry(out, `${KIT_NAME}/LICENSE`)) !== license.text) {
    problems.push(`${KIT_NAME}/LICENSE is not the configured license text`);
  }
  if (problems.length) {
    await rm(out, { force: true });
    throw new Error(`${kitTarballName(version)}:\n  ${problems.join("\n  ")}`);
  }
  return out;
}
