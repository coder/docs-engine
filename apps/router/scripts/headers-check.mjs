#!/usr/bin/env node
// Checks production's security headers against the router's; usage in ARCHITECTURE.md's CSP section.
// Kept out of the publish smoke tests on purpose: a failure there rolls back a good publish for a coder.com problem.
import { appendFile } from "node:fs/promises";
import { TARGETS, checkResponse, expectedHeadersFor, formatReport } from "./headers-check-lib.mjs";

const base = new URL(process.env.HEADERS_CHECK_BASE_URL ?? "https://coder.com/beta-docs");
const basePath = base.pathname.replace(/\/$/, "");

const results = [];
for (const target of TARGETS) {
  const url = `${base.origin}${basePath}${target.path}`;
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
