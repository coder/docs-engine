#!/usr/bin/env node
// The public docs sites the publisher can write to, and the choice of one.
// Publishes go to one site at a time: the workflow's `site` input when given,
// else the DOCS_PUBLISH_SITE repository variable, else DEFAULT_SITE.
// Dependency-free so it runs straight from a sparse checkout, before `pnpm install`.

export const DEFAULT_SITE = "docs";

export const SITES = Object.freeze({
  docs: Object.freeze({
    id: "docs",
    basePath: "/docs",
    siteUrl: "https://coder.com/docs",
    // The coder-docs project's production domain.
    routerUrl: "https://coder-docs.coderite.app/docs",
    environment: "docs-publish-docs",
    // Holds only the manifest's read connection, for the jobs that never write.
    readEnvironment: "docs-read-docs",
    analytics: true,
  }),
});

const ID = /^[a-z][a-z0-9-]*$/;
const BASE_PATH = /^\/[a-z0-9-]+$/;
const ENVIRONMENT = /^[A-Za-z0-9_-]+$/;

function checkUrl(site, field, label) {
  const raw = site[field];
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`site ${site.id}: ${label} ${raw} is not an absolute URL`);
  }
  if (url.protocol !== "https:") throw new Error(`site ${site.id}: ${label} ${raw} is not https`);
  if (url.username || url.password || url.search || url.hash || /[?#]/.test(raw)) {
    throw new Error(`site ${site.id}: ${label} ${raw} carries credentials, a query or a fragment`);
  }
  if (url.pathname.replace(/\/$/, "") !== site.basePath) {
    throw new Error(`site ${site.id}: ${label} ${raw} path is not its base path ${site.basePath}`);
  }
}

/** Throws unless every site is well formed and no two share an id, base path or environment of either kind. */
export function validateSites(sites) {
  const entries = Object.entries(sites);
  if (entries.length === 0) throw new Error("the site table has no sites");
  const basePaths = new Set();
  const environments = new Set();
  for (const [key, site] of entries) {
    if (key !== site.id) throw new Error(`site table key ${key} holds a site with id ${site.id}`);
    if (!ID.test(site.id))
      throw new Error(`site id ${JSON.stringify(site.id)} is not a plain name`);
    if (typeof site.basePath !== "string" || !BASE_PATH.test(site.basePath)) {
      throw new Error(`site ${site.id}: base path ${JSON.stringify(site.basePath)} is not /<name>`);
    }
    if (typeof site.environment !== "string" || !ENVIRONMENT.test(site.environment)) {
      throw new Error(
        `site ${site.id}: environment ${JSON.stringify(site.environment)} is not a plain name`,
      );
    }
    if (typeof site.readEnvironment !== "string" || !ENVIRONMENT.test(site.readEnvironment)) {
      throw new Error(
        `site ${site.id}: read environment ${JSON.stringify(site.readEnvironment)} is not a plain name`,
      );
    }
    if (site.readEnvironment === site.environment) {
      throw new Error(
        `site ${site.id}: read environment ${site.readEnvironment} is the site's write environment`,
      );
    }
    if (typeof site.analytics !== "boolean") {
      throw new Error(`site ${site.id}: analytics must be true or false`);
    }
    checkUrl(site, "siteUrl", "site URL");
    checkUrl(site, "routerUrl", "router URL");
    if (basePaths.has(site.basePath)) throw new Error(`base path ${site.basePath} is used twice`);
    basePaths.add(site.basePath);
    for (const environment of [site.environment, site.readEnvironment]) {
      if (environments.has(environment)) {
        throw new Error(`environment ${environment} is used twice`);
      }
      environments.add(environment);
    }
  }
}

/**
 * The site a publish writes to: `input` (the workflow's `site` input) when
 * non-empty, else `variable` (DOCS_PUBLISH_SITE) when non-empty, else the
 * default. An unknown id from either source is refused, never replaced.
 */
export function selectSite({ input, variable } = {}, sites = SITES) {
  const [id, source] = input
    ? [input, "site input"]
    : variable
      ? [variable, "DOCS_PUBLISH_SITE"]
      : [DEFAULT_SITE, "default"];
  if (!Object.hasOwn(sites, id)) {
    const from = source === "site input" ? "the site input" : source;
    throw new Error(
      `unknown site ${JSON.stringify(id)} from ${from}; expected one of ${Object.keys(sites).join(", ")}`,
    );
  }
  return { site: sites[id], source };
}

/** The site's values as GITHUB_OUTPUT lines. */
export function siteOutputs(site) {
  return [
    `site=${site.id}`,
    `base_path=${site.basePath}`,
    `site_url=${site.siteUrl}`,
    `router_url=${site.routerUrl}`,
    `environment=${site.environment}`,
    `read_environment=${site.readEnvironment}`,
    `analytics=${site.analytics ? "1" : "0"}`,
    "",
  ].join("\n");
}

if (process.argv[1]?.endsWith("sites.mjs")) {
  validateSites(SITES);
  const { SITE_INPUT, DOCS_PUBLISH_SITE, GITHUB_OUTPUT } = process.env;
  const { site, source } = selectSite({ input: SITE_INPUT, variable: DOCS_PUBLISH_SITE });
  console.error(`publishing to site ${site.id} (${site.siteUrl}), chosen by ${source}`);
  if (GITHUB_OUTPUT) {
    const { appendFileSync } = await import("node:fs");
    appendFileSync(GITHUB_OUTPUT, siteOutputs(site));
  } else {
    process.stdout.write(siteOutputs(site));
  }
}
