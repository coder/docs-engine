import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { ReleaseSchedule } from "@coder/docs-config";
import { writeReleaseSchedule } from "./release-schedule.js";

const schedule: ReleaseSchedule = {
  schemaVersion: 1,
  generatedAt: "2026-09-30T12:00:00.000Z",
  rows: [
    {
      minor: "2.36",
      status: "stable",
      esr: false,
      releasedAt: "2026-08-04T10:36:41Z",
      firstTag: "v2.36.0",
      latestTag: "v2.36.6",
    },
  ],
};

const failing = (async () => new Response("rate limited", { status: 403 })) as typeof fetch;

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "release-schedule-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const read = async (file: string) => JSON.parse(await readFile(file, "utf8"));

test("writes a given schedule, or null, without fetching", async () => {
  const outFile = path.join(dir, ".generated", "release-schedule.json");
  await writeReleaseSchedule({ outFile, schedule, fetchImpl: failing });
  assert.deepEqual(await read(outFile), schedule);
  await writeReleaseSchedule({ outFile, schedule: null, fetchImpl: failing, required: true });
  assert.equal(await read(outFile), null);
});

test("a failed fetch writes null so the page keeps its fallback", async (t) => {
  t.mock.method(console, "warn", () => {});
  const outFile = path.join(dir, "release-schedule.json");
  assert.equal(await writeReleaseSchedule({ outFile, fetchImpl: failing }), null);
  assert.equal(await read(outFile), null);
});

test("a failed fetch fails a build that requires the schedule", async () => {
  const outFile = path.join(dir, "release-schedule.json");
  await assert.rejects(
    writeReleaseSchedule({ outFile, fetchImpl: failing, required: true }),
    /403/,
  );
});
