#!/usr/bin/env node
// Fetch the release schedule with the job's token, so the build step that
// compiles the corpus can read it from a file and never holds the token.
import { writeReleaseSchedule } from "@coder/docs-build";
import { resolveGitHubToken } from "@coder/docs-config";

const flagAt = process.argv.indexOf("--out");
const out = flagAt === -1 ? undefined : process.argv[flagAt + 1];
if (!out || out.startsWith("--")) {
  process.stderr.write(
    "usage: DOCS_GITHUB_TOKEN=... release-schedule.mjs --out release-schedule.json\n" +
      "   or: DOCS_GITHUB_APP_ID=... DOCS_GITHUB_APP_PRIVATE_KEY=... release-schedule.mjs --out release-schedule.json\n",
  );
  process.exit(1);
}
const { token } = await resolveGitHubToken({ log: (message) => console.warn(message) });
if (!token) {
  throw new Error(
    "DOCS_GITHUB_TOKEN, or DOCS_GITHUB_APP_ID and DOCS_GITHUB_APP_PRIVATE_KEY, must be set",
  );
}
const schedule = await writeReleaseSchedule({
  outFile: out,
  token,
  required: true,
});
console.log(`release schedule: ${schedule?.generatedAt}`);
