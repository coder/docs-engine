#!/usr/bin/env node
// Checks production's security headers against the router's; usage in ARCHITECTURE.md's CSP section.
// Kept out of the publish smoke tests on purpose: a failure there rolls back a good publish for a coder.com problem.
import { appendFile } from "node:fs/promises";
import { normalizeConfiguredBasePath, siteOriginFor } from "@coder/docs-manifest/path-safety";
import { TARGETS, checkResponse, expectedHeadersFor, formatReport } from "./headers-check-lib.mjs";

const { DOCS_SITE_URL, DOCS_BASE_PATH } = process.env;
if (!DOCS_BASE_PATH)
  throw new Error("DOCS_BASE_PATH must be set (the repository variable vars.DOCS_BASE_PATH)");
const origin = siteOriginFor(DOCS_SITE_URL, DOCS_BASE_PATH);
const basePath = normalizeConfiguredBasePath(DOCS_BASE_PATH, "DOCS_BASE_PATH");

const results = [];
for (const target of TARGETS) {
  const url = `${origin}${basePath}${target.path}`;
  const expected = expectedHeadersFor(`${basePath}${target.path}`);
  try {
    // A redirect is coder.com's answer, not the router's, so it counts as drift.
    const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(15_000) });
    await response.body?.cancel();
    results.push({ url, target, problems: checkResponse(response, expected) });
  } catch (error) {
    results.push({ url, target, problems: [`request failed: ${error.message}`] });
  }
}

const report = formatReport(results);
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) {
  await appendFile(
    process.env.GITHUB_STEP_SUMMARY,
    `### Production security headers\n\n\`\`\`\n${report}\n\`\`\`\n`,
  );
}
if (results.some((result) => result.problems.length)) process.exit(1);
