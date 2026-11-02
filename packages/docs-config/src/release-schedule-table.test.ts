import assert from "node:assert/strict";
import test from "node:test";
import type { z } from "zod";
import releases from "./fixtures/github-releases.json" with { type: "json" };
import {
  buildReleaseSchedule,
  type GitHubRelease,
  releaseScheduleRowSchema,
  releaseScheduleSchema,
} from "./release-schedule.js";
import {
  readReleaseSchedule,
  type ReleaseSchedule,
  type ReleaseScheduleRow,
} from "./release-schedule-table.js";

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const scheduleTypeMatches: Same<z.infer<typeof releaseScheduleSchema>, ReleaseSchedule> = true;
const rowTypeMatches: Same<z.infer<typeof releaseScheduleRowSchema>, ReleaseScheduleRow> = true;

const built = buildReleaseSchedule({
  releases: releases as GitHubRelease[],
  latestTag: "v2.36.6",
  esrMinors: new Set(["2.29", "2.34"]),
  now: new Date("2026-09-30T12:00:00Z"),
});
const row = built.rows[0] as ReleaseScheduleRow;
const withRow = (patch: Record<string, unknown>) => ({ ...built, rows: [{ ...row, ...patch }] });
const without = <T extends object>(value: T, key: keyof T) => {
  const copy = { ...value };
  delete copy[key];
  return copy;
};

const sparse = [row, row, row];
delete sparse[1];

const zodVerdict = (value: unknown) => {
  const result = releaseScheduleSchema.safeParse(value);
  return result.success ? result.data : null;
};

const DATETIMES = [
  "2026-09-30T12:00:00Z",
  "2026-09-30T12:00:00.123456Z",
  "2026-09-30T12:00:00+05:30",
  "2026-09-30T12:00:00-23:59",
  "2024-02-29T00:00:00Z",
  "2000-02-29T00:00:00Z",
  "1900-02-29T00:00:00Z",
  "2025-02-29T00:00:00Z",
  "2026-02-30T00:00:00Z",
  "2026-04-31T00:00:00Z",
  "2026-13-01T00:00:00Z",
  "2026-09-30T24:00:00Z",
  "2026-09-30T12:60:00Z",
  "2026-09-30T12:00:60Z",
  "2026-09-30T12:00Z",
  "2026-09-30T12:00:00",
  "2026-09-30T12:00:00z",
  "2026-09-30t12:00:00Z",
  "2026-09-30 12:00:00Z",
  "2026-09-30T12:00:00+0530",
  "2026-09-30T12:00:00+24:00",
  "2026-09-30T12:00:00.Z",
  "2026-09-30",
  "2026-09-30T12:00:00Z\n",
  " 2026-09-30T12:00:00Z",
  "",
];

const CASES: [string, unknown][] = [
  ["the built schedule", built],
  ["unknown keys at both levels", { ...withRow({ extra: 1 }), extra: true }],
  [
    "every status",
    {
      ...built,
      rows: built.rows.map((r, i) => ({
        ...r,
        status: [
          "mainline",
          "pending",
          "stable",
          "security",
          "extended",
          "unsupported",
          "unreleased",
        ][i % 7],
      })),
    },
  ],
  ["null release fields", withRow({ releasedAt: null, firstTag: null, latestTag: null })],
  ["null", null],
  ["an array", [built]],
  ["a string", JSON.stringify(built)],
  ["schemaVersion 2", { ...built, schemaVersion: 2 }],
  ["schemaVersion '1'", { ...built, schemaVersion: "1" }],
  ["no schemaVersion", without(built, "schemaVersion")],
  ["no generatedAt", without(built, "generatedAt")],
  ["no rows", without(built, "rows")],
  ["empty rows", { ...built, rows: [] }],
  ["rows as an object", { ...built, rows: { 0: row } }],
  ["a sparse row list", { ...built, rows: sparse }],
  ["a null row", { ...built, rows: [null] }],
  ["an array row", { ...built, rows: [[row]] }],
  ["a minor with a patch", withRow({ minor: "2.29.1" })],
  ["a v-prefixed minor", withRow({ minor: "v2.29" })],
  ["a numeric minor", withRow({ minor: 2.29 })],
  ["a minor with a trailing newline", withRow({ minor: "2.29\n" })],
  ["an unknown status", withRow({ status: "beta" })],
  ["a capitalised status", withRow({ status: "Stable" })],
  ["a prototype status", withRow({ status: "toString" })],
  ["a string esr", withRow({ esr: "true" })],
  ["a missing esr", without(row, "esr")],
  ["a tag without v", withRow({ firstTag: "2.29.0" })],
  ["a release-candidate tag", withRow({ latestTag: "v2.29.0-rc.1" })],
  ["an undefined tag", withRow({ latestTag: undefined })],
  ["a missing releasedAt", { ...built, rows: [without(row, "releasedAt")] }],
  ...DATETIMES.flatMap((value): [string, unknown][] => [
    [`generatedAt ${JSON.stringify(value)}`, { ...built, generatedAt: value }],
    [`releasedAt ${JSON.stringify(value)}`, withRow({ releasedAt: value })],
  ]),
];

test("readReleaseSchedule's and zod's types are the same", () => {
  assert.equal(scheduleTypeMatches && rowTypeMatches, true);
});

test("readReleaseSchedule accepts and returns exactly what releaseScheduleSchema does", () => {
  for (const [name, value] of CASES) {
    assert.deepEqual(readReleaseSchedule(value), zodVerdict(value), name);
  }
});

test("the comparison covers shapes zod accepts and shapes it rejects", () => {
  const verdicts = CASES.map(([, value]) => zodVerdict(value) !== null);
  assert.ok(verdicts.filter(Boolean).length >= 10);
  assert.ok(verdicts.filter((ok) => !ok).length >= 40);
});

test("readReleaseSchedule drops unknown keys and returns new objects", () => {
  const input = { ...withRow({ extra: 1 }), extra: true };
  const read = readReleaseSchedule(input);
  assert.deepEqual(Object.keys(read ?? {}), ["schemaVersion", "generatedAt", "rows"]);
  assert.deepEqual(Object.keys(read?.rows[0] ?? {}), Object.keys(row));
  assert.notEqual(read?.rows[0], input.rows[0]);
});
