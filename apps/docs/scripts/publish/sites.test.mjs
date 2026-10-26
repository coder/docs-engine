import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { normalizeConfiguredBasePath, siteOriginFor } from "@coder/docs-manifest/path-safety";
import { DEFAULT_SITE, SITES, selectSite, siteOutputs, validateSites } from "./sites.mjs";

const beta = {
  id: "beta",
  basePath: "/beta-docs",
  siteUrl: "https://coder.com/beta-docs",
  routerUrl: "https://coder-docs-router.coderite.app/beta-docs",
  environment: "docs-publish",
  analytics: false,
};
const docs = {
  id: "docs",
  basePath: "/docs",
  siteUrl: "https://coder.com/docs",
  routerUrl: "https://coder-docs-router-docs.coderite.app/docs",
  environment: "docs-publish-docs",
  analytics: true,
};

test("the site table names beta and docs, with beta as the default", () => {
  assert.deepEqual(Object.keys(SITES).sort(), ["beta", "docs"]);
  assert.equal(DEFAULT_SITE, "beta");
  assert.deepEqual({ ...SITES.beta }, beta);
  assert.equal(SITES.docs.basePath, "/docs");
  assert.equal(SITES.docs.siteUrl, "https://coder.com/docs");
  assert.equal(SITES.docs.environment, "docs-publish-docs");
  assert.equal(SITES.docs.analytics, true);
  assert.ok(Object.isFrozen(SITES) && Object.isFrozen(SITES.beta) && Object.isFrozen(SITES.docs));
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
  assert.throws(() => validateSites({ beta: { ...beta, id: "docs" } }), /key beta.*id docs/);
  assert.throws(
    () => validateSites(table(beta, { ...docs, siteUrl: "https://coder.com/beta-docs" })),
    /site URL .* path is not its base path \/docs/,
  );
  assert.throws(
    () => validateSites(table(beta, { ...docs, routerUrl: "https://r.coderite.app/beta-docs" })),
    /router URL .* path is not its base path \/docs/,
  );
  assert.throws(
    () => validateSites(table(beta, { ...docs, siteUrl: "http://coder.com/docs" })),
    /https/,
  );
  assert.throws(
    () => validateSites(table(beta, { ...docs, routerUrl: "https://u:p@r.coderite.app/docs" })),
    /credentials, a query or a fragment/,
  );
  assert.throws(
    () => validateSites(table(beta, { ...docs, siteUrl: "https://coder.com/docs?x" })),
    /credentials, a query or a fragment/,
  );
  assert.throws(() => validateSites(table(beta, { ...docs, basePath: "/beta-docs" })), /base path/);
  assert.throws(
    () => validateSites(table(beta, { ...docs, environment: "docs-publish" })),
    /environment docs-publish is used twice/,
  );
  assert.throws(() => validateSites(table(beta, { ...docs, basePath: "docs" })), /base path/);
  assert.throws(() => validateSites(table(beta, { ...docs, basePath: "" })), /base path/);
  assert.throws(
    () => validateSites(table(beta, { ...docs, environment: "docs publish\n::x::" })),
    /environment/,
  );
  assert.throws(() => validateSites(table(beta, { ...docs, analytics: "1" })), /analytics/);
});

test("selectSite takes the input, then the variable, then the default", () => {
  assert.equal(selectSite({}).site.id, "beta");
  assert.equal(selectSite({ input: "", variable: "" }).site.id, "beta");
  assert.equal(selectSite({ input: "", variable: "" }).source, "default");
  assert.equal(selectSite({ variable: "docs" }).site.id, "docs");
  assert.equal(selectSite({ variable: "docs" }).source, "DOCS_PUBLISH_SITE");
  assert.equal(selectSite({ input: "beta", variable: "docs" }).site.id, "beta");
  assert.equal(selectSite({ input: "beta", variable: "docs" }).source, "site input");
  assert.equal(selectSite({ input: "docs" }).site.id, "docs");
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
      "analytics=1",
      "",
    ].join("\n"),
  );
  assert.match(siteOutputs(SITES.beta), /^analytics=0$/m);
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
  assert.equal(runCli({}), siteOutputs(SITES.beta));
  assert.equal(runCli({ DOCS_PUBLISH_SITE: "docs" }), siteOutputs(SITES.docs));
  assert.equal(runCli({ SITE_INPUT: "beta", DOCS_PUBLISH_SITE: "docs" }), siteOutputs(SITES.beta));
  assert.throws(() => runCli({ SITE_INPUT: "staging" }), /unknown site "staging"/);
});
