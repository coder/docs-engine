#!/usr/bin/env node
// Early "is this tag already published?" answer read from the site router's
// public /versions.json, so the build job can be skipped without holding a
// secret. The router's own host, not coder.com: a site coder.com does not
// serve yet answers there with something else.
// Fails open: any doubt runs the build, and the publish job's manifest check
// stays the authoritative guard.
// Dependency-free so it runs straight from a checkout, before `pnpm install`.
const TAG = /^v(\d+\.\d+\.\d+)$/;

export async function checkTagPublished({
  ref,
  force = false,
  routerUrl,
  fetch = globalThis.fetch,
}) {
  const match = TAG.exec(ref);
  if (!match) return { skipped: false };
  const id = match[1];
  if (force) return { skipped: false, id };
  const url = `${routerUrl.replace(/\/+$/, "")}/versions.json`;
  try {
    const response = await fetch(url, { headers: { accept: "application/json" } });
    if (!response.ok) throw new Error(`${url} answered ${response.status}`);
    const document = await response.json();
    if (!Array.isArray(document?.tags)) throw new Error(`${url} has no tags list`);
    return { skipped: document.tags.some((tag) => tag?.id === id), id };
  } catch (error) {
    return {
      skipped: false,
      id,
      warning: `could not read ${url} (${error.message}); building anyway`,
    };
  }
}

if (process.argv[1]?.endsWith("published.mjs")) {
  const { REF, FORCE, ROUTER_URL, GITHUB_OUTPUT } = process.env;
  if (!REF || !ROUTER_URL) {
    throw new Error(
      "REF and ROUTER_URL must be set (ROUTER_URL is the site's routerUrl in sites.mjs)",
    );
  }
  const result = await checkTagPublished({
    ref: REF,
    force: FORCE === "true",
    routerUrl: ROUTER_URL,
  });
  if (result.warning) console.log(`::warning::${result.warning}`);
  if (result.skipped) {
    console.log(
      `tag ${result.id} is already published; a tag is published once (use force to republish)`,
    );
  }
  const line = `skipped=${result.skipped}\n`;
  if (GITHUB_OUTPUT) {
    const { appendFileSync } = await import("node:fs");
    appendFileSync(GITHUB_OUTPUT, line);
  } else {
    process.stdout.write(line);
  }
}
