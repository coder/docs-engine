import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { normalizeConfiguredBasePath, siteOriginFor } from "@coder/docs-manifest/path-safety";
import { DEFAULT_SITE, SITES, selectSite, siteOutputs, validateSites } from "./sites.mjs";

const docs = {
  id: "docs",
  basePath: "/docs",
  siteUrl: "https://coder.com/docs",
  routerUrl: "https://coder-docs.coderite.app/docs",
  environment: "docs-publish-docs",
  readEnvironment: "docs-read-docs",
  analytics: true,
};
// A second, made-up site for the collision checks.
const other = {
  id: "other",
  basePath: "/other-docs",
  siteUrl: "https://coder.com/other-docs",
  routerUrl: "https://other.coderite.app/other-docs",
  environment: "docs-publish-other",
  readEnvironment: "docs-read-other",
  analytics: false,
};

test("the site table names docs alone, as the default", () => {
  assert.deepEqual(Object.keys(SITES), ["docs"]);
  assert.equal(DEFAULT_SITE, "docs");
  assert.deepEqual({ ...SITES.docs }, docs);
  assert.ok(Object.isFrozen(SITES) && Object.isFrozen(SITES.docs));
  assert.doesNotThrow(() => validateSites(SITES));
});

test("every site's base path, site URL and router URL agree, by the publisher's own checks", () => {
  for (const site of Object.values(SITES)) {
    assert.equal(normalizeConfiguredBasePath(site.basePath, "basePath"), site.basePath);
    assert.equal(siteOriginFor(site.siteUrl, site.basePath), "https://coder.com");
    assert.match(
      siteOriginFor(site.routerUrl, site.basePath),
      /^https:\/\/[a-z0-9-]+\.coderite\.app$/,
    );
  }
});

test("validateSites refuses a table whose entries disagree or collide", () => {
  const table = (...sites) => Object.fromEntries(sites.map((s) => [s.id, s]));
  assert.throws(() => validateSites({}), /no sites/);
  assert.throws(() => validateSites({ other: { ...other, id: "docs" } }), /key other.*id docs/);
  assert.throws(
    () => validateSites(table(other, { ...docs, siteUrl: "https://coder.com/other-docs" })),
    /site URL .* path is not its base path \/docs/,
  );
  assert.throws(
    () => validateSites(table(other, { ...docs, routerUrl: "https://r.coderite.app/other-docs" })),
    /router URL .* path is not its base path \/docs/,
  );
  assert.throws(
    () => validateSites(table(other, { ...docs, siteUrl: "http://coder.com/docs" })),
    /https/,
  );
  assert.throws(
    () => validateSites(table(other, { ...docs, routerUrl: "https://u:p@r.coderite.app/docs" })),
    /credentials, a query or a fragment/,
  );
  assert.throws(
    () => validateSites(table(other, { ...docs, siteUrl: "https://coder.com/docs?x" })),
    /credentials, a query or a fragment/,
  );
  assert.throws(
    () => validateSites(table(other, { ...docs, basePath: "/other-docs" })),
    /base path/,
  );
  assert.throws(
    () => validateSites(table(other, { ...docs, environment: "docs-publish-other" })),
    /environment docs-publish-other is used twice/,
  );
  assert.throws(() => validateSites(table(other, { ...docs, basePath: "docs" })), /base path/);
  assert.throws(() => validateSites(table(other, { ...docs, basePath: "" })), /base path/);
  assert.throws(
    () => validateSites(table(other, { ...docs, environment: "docs publish\n::x::" })),
    /environment/,
  );
  assert.throws(() => validateSites(table(other, { ...docs, analytics: "1" })), /analytics/);
  assert.throws(
    () => validateSites(table(other, { ...docs, readEnvironment: undefined })),
    /read environment/,
  );
  assert.throws(
    () => validateSites(table(other, { ...docs, readEnvironment: "docs read\n::x::" })),
    /read environment/,
  );
  assert.throws(
    () => validateSites(table(other, { ...docs, readEnvironment: "docs-publish-docs" })),
    /read environment docs-publish-docs is the site's write environment/,
  );
  assert.throws(
    () => validateSites(table(other, { ...docs, readEnvironment: "docs-read-other" })),
    /environment docs-read-other is used twice/,
  );
  assert.throws(
    () => validateSites(table(other, { ...docs, readEnvironment: "docs-publish-other" })),
    /environment docs-publish-other is used twice/,
  );
});

test("selectSite takes the input, then the variable, then the default", () => {
  const sites = { docs: SITES.docs, other };
  assert.equal(selectSite({}).site.id, "docs");
  assert.equal(selectSite({ input: "", variable: "" }).site.id, "docs");
  assert.equal(selectSite({ input: "", variable: "" }).source, "default");
  assert.equal(selectSite({ variable: "docs" }).site.id, "docs");
  assert.equal(selectSite({ variable: "docs" }).source, "DOCS_PUBLISH_SITE");
  assert.equal(selectSite({ variable: "other" }, sites).site.id, "other");
  assert.equal(selectSite({ input: "other", variable: "docs" }, sites).site.id, "other");
  assert.equal(selectSite({ input: "other", variable: "docs" }, sites).source, "site input");
  assert.equal(selectSite({ input: "docs" }).site.id, "docs");
});

test("selectSite refuses the retired beta site from either source", () => {
  assert.throws(() => selectSite({ input: "beta" }), /unknown site "beta" from the site input/);
  assert.throws(
    () => selectSite({ variable: "beta" }),
    /unknown site "beta" from DOCS_PUBLISH_SITE/,
  );
});

test("selectSite refuses an unknown site from either source, never falling back", () => {
  assert.throws(() => selectSite({ input: "prod" }), /unknown site "prod" from the site input/);
  assert.throws(
    () => selectSite({ input: "", variable: "Docs" }),
    /unknown site "Docs" from DOCS_PUBLISH_SITE/,
  );
  assert.throws(() => selectSite({ variable: " docs" }), /unknown site/);
  assert.throws(() => selectSite({ input: "constructor" }), /unknown site/);
  assert.throws(() => selectSite({ input: "__proto__" }), /unknown site/);
  // An unknown input is refused even when the variable names a real site.
  assert.throws(() => selectSite({ input: "doc", variable: "docs" }), /unknown site "doc"/);
  // The refusal quotes the value, so a newline cannot start a workflow command.
  assert.throws(
    () => selectSite({ input: "x\n::error::y" }),
    (error) => !error.message.includes("\n"),
  );
});

test("siteOutputs prints the chosen site as GITHUB_OUTPUT lines", () => {
  assert.equal(
    siteOutputs(SITES.docs),
    [
      "site=docs",
      "base_path=/docs",
      "site_url=https://coder.com/docs",
      `router_url=${SITES.docs.routerUrl}`,
      "environment=docs-publish-docs",
      "read_environment=docs-read-docs",
      "analytics=1",
      "",
    ].join("\n"),
  );
  assert.match(siteOutputs(other), /^analytics=0$/m);
});

const cli = fileURLToPath(new URL("./sites.mjs", import.meta.url));
function runCli(env) {
  const out = join(mkdtempSync(join(tmpdir(), "sites-")), "output");
  execFileSync(process.execPath, [cli], {
    env: { PATH: process.env.PATH, GITHUB_OUTPUT: out, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  return readFileSync(out, "utf8");
}

test("the CLI appends the selected site to GITHUB_OUTPUT and refuses an unknown one", () => {
  assert.equal(runCli({}), siteOutputs(SITES.docs));
  assert.equal(runCli({ DOCS_PUBLISH_SITE: "docs" }), siteOutputs(SITES.docs));
  assert.equal(runCli({ SITE_INPUT: "docs", DOCS_PUBLISH_SITE: "" }), siteOutputs(SITES.docs));
  assert.throws(() => runCli({ SITE_INPUT: "staging" }), /unknown site "staging"/);
  assert.throws(() => runCli({ DOCS_PUBLISH_SITE: "beta" }), /unknown site "beta"/);
});

const workflowsDir = fileURLToPath(new URL("../../../../.github/workflows/", import.meta.url));

function jobBlock(file, job) {
  const lines = readFileSync(join(workflowsDir, file), "utf8").split("\n");
  const start = lines.indexOf(`  ${job}:`);
  assert.notEqual(start, -1, `${file} has no job ${job}`);
  const end = lines.findIndex((line, i) => i > start && /^ {2}[^\s#]/.test(line));
  return lines.slice(start, end === -1 ? undefined : end).join("\n");
}

const secretsIn = (text) => [
  ...new Set([...text.matchAll(/secrets\.([A-Za-z0-9_]+)/g)].map((m) => m[1])),
];

// The jobs that only read the manifest, and how each names the site's read environment.
const READ_JOBS = [
  ["reconcile-versions.yml", "reconcile", "${{ needs.site.outputs.read_environment }}"],
  ["republish-lines.yml", "enumerate", "${{ needs.site.outputs.read_environment }}"],
  ["historical-sync.yml", "floor", SITES.docs.readEnvironment],
];

test("the manifest-reading jobs bind the read environment and read only its connection string", () => {
  for (const [file, job, environment] of READ_JOBS) {
    const block = jobBlock(file, job);
    const bound = block.match(/^ {4}environment: (.+)$/m)?.[1];
    assert.equal(bound, environment, `${file} ${job}`);
    assert.deepEqual(secretsIn(block), ["DOCS_VERSIONS_GLOBAL_CONFIG"], `${file} ${job}`);
    for (const write of ["DOCS_VERSIONS_WRITE_TOKEN", "BLOB_READ_WRITE_TOKEN", "VERCEL_TOKEN"]) {
      assert.ok(!block.includes(write), `${file} ${job} references ${write}`);
    }
  }
  for (const file of ["reconcile-versions.yml", "republish-lines.yml"]) {
    const site = jobBlock(file, "site");
    assert.match(
      site,
      /^ {6}read_environment: \$\{\{ steps\.site\.outputs\.read_environment \}\}$/m,
      `${file} site job passes the read environment on`,
    );
    assert.doesNotMatch(
      site,
      /^ {6}environment:/m,
      `${file} site job outputs the write environment`,
    );
    assert.doesNotMatch(
      readFileSync(join(workflowsDir, file), "utf8"),
      /outputs\.environment\b/,
      `${file} references the write environment`,
    );
  }
});

test("the publish job still binds the write environment, never the read one", () => {
  const block = jobBlock("publish-version.yml", "publish");
  assert.match(block, /^ {4}environment: \$\{\{ needs\.\w+\.outputs\.environment \}\}$/m);
  assert.ok(!block.includes("read_environment"));
});
