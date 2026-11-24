import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { keyMdxLoaders, mdxPipelineDigest } from "./mdx-cache-key.mjs";

// createMDX() compiles the config and writes .source/ on first use unless this
// is set; these tests only need the Next config it returns.
process.env._FUMADOCS_MDX = "1";

const fumadocsLoaders = (config) =>
  Object.values(config.turbopack.rules)
    .flatMap((rule) => rule.loaders)
    .filter((loader) => typeof loader === "object" && loader.loader.startsWith("fumadocs-mdx/"));

async function fakeRepo() {
  const root = await mkdtemp(path.join(tmpdir(), "mdx-cache-key-"));
  await writeFile(path.join(root, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
  await mkdir(path.join(root, "packages/docs-transforms/dist/nested"), { recursive: true });
  await mkdir(path.join(root, "packages/docs-config/src"), { recursive: true });
  await writeFile(
    path.join(root, "packages/docs-transforms/dist/mdx-config.js"),
    'themes: "github-light"',
  );
  await writeFile(path.join(root, "packages/docs-transforms/dist/nested/x.js"), "x");
  return root;
}

test("the digest is stable for an unchanged pipeline", async () => {
  const root = await fakeRepo();
  try {
    assert.equal(await mdxPipelineDigest(root), await mdxPipelineDigest(root));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the digest changes when a build-time input changes", async () => {
  const root = await fakeRepo();
  const input = path.join(root, "apps/docs/.generated/release-schedule.json");
  try {
    await mkdir(path.dirname(input), { recursive: true });
    await writeFile(input, "null\n");
    const before = await mdxPipelineDigest(root, [input]);
    assert.notEqual(before, await mdxPipelineDigest(root));
    await writeFile(input, '{"generatedAt":"2026-09-30T12:00:00.000Z"}\n');
    assert.notEqual(await mdxPipelineDigest(root, [input]), before);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the digest changes when a package's built output, or the lockfile, changes", async () => {
  const root = await fakeRepo();
  try {
    const before = await mdxPipelineDigest(root);
    await writeFile(
      path.join(root, "packages/docs-transforms/dist/mdx-config.js"),
      'themes: "github-light-high-contrast"',
    );
    const afterDist = await mdxPipelineDigest(root);
    assert.notEqual(afterDist, before);
    await writeFile(path.join(root, "packages/docs-transforms/dist/nested/x.js"), "y");
    const afterNested = await mdxPipelineDigest(root);
    assert.notEqual(afterNested, afterDist);
    await writeFile(path.join(root, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n# bump\n");
    assert.notEqual(await mdxPipelineDigest(root), afterNested);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the digest ignores package sources, which only reach pages through dist", async () => {
  const root = await fakeRepo();
  try {
    const before = await mdxPipelineDigest(root);
    await writeFile(path.join(root, "packages/docs-config/src/index.ts"), "export {}");
    assert.equal(await mdxPipelineDigest(root), before);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("every fumadocs-mdx loader createMDX registers gets the digest", async () => {
  const { createMDX } = await import("fumadocs-mdx/next");
  const config = keyMdxLoaders(createMDX()({}), "abc");
  const loaders = fumadocsLoaders(config);
  assert.ok(loaders.length > 0);
  for (const loader of loaders) {
    assert.equal(loader.options.pipelineDigest, "abc");
    assert.ok(loader.options.compiledConfigPath, "fumadocs' own options survive");
  }
});

test("a config with no fumadocs-mdx loader is an error, not a silent no-op", () => {
  assert.throws(() => keyMdxLoaders({ turbopack: { rules: {} } }, "abc"), /no fumadocs-mdx loader/);
});

test("the shorthand rule form and bare-name loaders are keyed too", () => {
  const config = keyMdxLoaders(
    {
      turbopack: {
        rules: {
          "*.mdx": ["fumadocs-mdx/loader-mdx", { loader: "other-loader", options: { x: 1 } }],
          "*.json": { loaders: [{ loader: "fumadocs-mdx/loader-meta", options: { y: 2 } }] },
        },
      },
    },
    "abc",
  );
  const [mdx, other] = config.turbopack.rules["*.mdx"];
  assert.deepEqual(mdx, { loader: "fumadocs-mdx/loader-mdx", options: { pipelineDigest: "abc" } });
  assert.deepEqual(other, { loader: "other-loader", options: { x: 1 } });
  assert.deepEqual(config.turbopack.rules["*.json"].loaders[0].options, {
    y: 2,
    pipelineDigest: "abc",
  });
});

// This checks the wiring, not the digest's content: the digest is 64 hex characters
// even when no package is built, since the lockfile alone still hashes.
test("the site's Next config keys its MDX loaders to the pipeline", async () => {
  const { default: config } = await import("../next.config.mjs");
  const loaders = fumadocsLoaders(config);
  assert.ok(loaders.length > 0);
  for (const loader of loaders) assert.match(loader.options.pipelineDigest ?? "", /^[0-9a-f]{64}$/);
});
