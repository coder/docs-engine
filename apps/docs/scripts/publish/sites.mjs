#!/usr/bin/env node
// The public docs sites the publisher can write to, and the choice of one.
// Publishes go to one site at a time: the workflow's `site` input when given,
// else the DOCS_PUBLISH_SITE repository variable, else DEFAULT_SITE.
// Dependency-free so it runs straight from a sparse checkout, before `pnpm install`.

// The /docs site's router; its Vercel project name is not final yet.
export const DOCS_ROUTER_HOST = "coder-docs-router-docs.coderite.app";

export const DEFAULT_SITE = "beta";

export const SITES = Object.freeze({
  beta: Object.freeze({
    id: "beta",
    basePath: "/beta-docs",
    siteUrl: "https://coder.com/beta-docs",
    routerUrl: "https://coder-docs-router.coderite.app/beta-docs",
    environment: "docs-publish",
    analytics: false,
  }),
  docs: Object.freeze({
    id: "docs",
    basePath: "/docs",
    siteUrl: "https://coder.com/docs",
    routerUrl: `https://${DOCS_ROUTER_HOST}/docs`,
    environment: "docs-publish-docs",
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

/** Throws unless every site is well formed and no two share an id, base path or environment. */
export function validateSites(sites) {
  const entries = Object.entries(sites);
  if (entries.length === 0) throw new Error("the site table has no sites");
  const seen = { basePath: new Set(), environment: new Set() };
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
    if (typeof site.analytics !== "boolean") {
      throw new Error(`site ${site.id}: analytics must be true or false`);
    }
    checkUrl(site, "siteUrl", "site URL");
    checkUrl(site, "routerUrl", "router URL");
    for (const field of ["basePath", "environment"]) {
      if (seen[field].has(site[field])) {
        throw new Error(
          `${field === "basePath" ? "base path" : "environment"} ${site[field]} is used twice`,
        );
      }
      seen[field].add(site[field]);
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
