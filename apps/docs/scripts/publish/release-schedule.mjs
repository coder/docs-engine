#!/usr/bin/env node
// Fetch the release schedule with the job's token, so the build step that
// compiles the corpus can read it from a file and never holds the token.
import { writeReleaseSchedule } from "@coder/docs-build";
import { need } from "./env.mjs";

const flagAt = process.argv.indexOf("--out");
const out = flagAt === -1 ? undefined : process.argv[flagAt + 1];
if (!out || out.startsWith("--")) {
  process.stderr.write(
    "usage: DOCS_GITHUB_TOKEN=... release-schedule.mjs --out release-schedule.json\n",
  );
  process.exit(1);
}
const schedule = await writeReleaseSchedule({
  outFile: out,
  token: need("DOCS_GITHUB_TOKEN"),
  required: true,
});
console.log(`release schedule: ${schedule?.generatedAt}`);
