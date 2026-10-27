import assert from "node:assert/strict";
import test from "node:test";
import releases from "./fixtures/github-releases.json" with { type: "json" };
import {
  buildReleaseSchedule,
  fetchReleaseSchedule,
  type GitHubRelease,
  parseEsrVersions,
  parseReleaseSchedule,
  releaseScheduleAsOf,
  releaseScheduleDisplayRows,
} from "./release-schedule.js";

// Captured from the GitHub REST API on 2026-09-30, when GitHub's latest
// release was v2.36.6 and esr_versions.txt listed 2.29 and 2.34.
const NOW = new Date("2026-09-30T12:00:00Z");
const ESR = new Set(["2.29", "2.34"]);

const ESR_FILE = `# Active ESR (Extended Support Release) versions.
#
# This file is the single source of truth for the active ESR set.
2.29
2.34
`;

const schedule = (overrides: Partial<Parameters<typeof buildReleaseSchedule>[0]> = {}) =>
  buildReleaseSchedule({
    releases: releases as GitHubRelease[],
    latestTag: "v2.36.6",
    esrMinors: ESR,
    now: NOW,
    ...overrides,
  });

const summary = (s: ReturnType<typeof schedule>) =>
  s.rows.map((r) => [r.minor, r.status, r.esr, r.firstTag, r.latestTag]);

test("buildReleaseSchedule lays out the channels around GitHub's latest release", () => {
  assert.deepEqual(summary(schedule()), [
    ["2.29", "extended", true, "v2.29.0", "v2.29.19"],
    ["2.32", "unsupported", false, "v2.32.0", "v2.32.10"],
    ["2.33", "unsupported", false, "v2.33.0", "v2.33.11"],
    ["2.34", "extended", true, "v2.34.0", "v2.34.11"],
    ["2.35", "security", false, "v2.35.1", "v2.35.8"],
    ["2.36", "stable", false, "v2.36.0", "v2.36.6"],
    ["2.37", "mainline", false, "v2.37.0", "v2.37.3"],
    ["2.38", "unreleased", false, null, null],
  ]);
});

test("buildReleaseSchedule dates a minor from its first GA release, skipping RCs", () => {
  const rows = schedule().rows;
  assert.equal(rows.find((r) => r.minor === "2.34")?.releasedAt, "2026-06-02T19:34:23Z");
  // 2.35 shipped no .0, so its first release is v2.35.1.
  assert.equal(rows.find((r) => r.minor === "2.35")?.releasedAt, "2026-07-07T19:16:29Z");
  assert.equal(rows.find((r) => r.minor === "2.38")?.releasedAt, null);
});

test("buildReleaseSchedule drops an ESR 365 days after its first release", () => {
  // v2.29.0 shipped 2025-12-02T20:52:09Z.
  const inside = schedule({ now: new Date("2026-12-02T20:52:08Z") });
  assert.equal(inside.rows[0]?.minor, "2.29");
  const after = schedule({ now: new Date("2026-12-02T20:52:10Z") });
  assert.ok(!after.rows.some((r) => r.minor === "2.29"));
});

test("buildReleaseSchedule marks an ESR that still holds a channel", () => {
  const rows = schedule({ esrMinors: new Set(["2.36"]) }).rows;
  assert.deepEqual(
    rows.map((r) => [r.minor, r.status, r.esr]),
    [
      ["2.32", "unsupported", false],
      ["2.33", "unsupported", false],
      ["2.34", "unsupported", false],
      ["2.35", "security", false],
      ["2.36", "stable", true],
      ["2.37", "mainline", false],
      ["2.38", "unreleased", false],
    ],
  );
});

test("buildReleaseSchedule shows the next minor as unreleased before mainline ships", () => {
  const withoutMainline = (releases as GitHubRelease[]).filter(
    (r) => !r.tag_name.startsWith("v2.37."),
  );
  const rows = schedule({ releases: withoutMainline }).rows;
  assert.deepEqual(rows.at(-1), {
    minor: "2.37",
    status: "unreleased",
    esr: false,
    releasedAt: null,
    firstTag: null,
    latestTag: null,
  });
  assert.ok(!rows.some((r) => r.status === "mainline"));
});

const ga = (tag: string, published_at: string): GitHubRelease => ({
  tag_name: tag,
  published_at,
  draft: false,
  prerelease: false,
});

const acrossMajors = [
  ga("v2.39.0", "2027-01-05T00:00:00Z"),
  ga("v2.40.0", "2027-02-02T00:00:00Z"),
  ga("v2.41.0", "2027-03-02T00:00:00Z"),
  ga("v2.41.2", "2027-03-20T00:00:00Z"),
  ga("v3.0.0", "2027-04-06T00:00:00Z"),
];

test("buildReleaseSchedule treats a new major's .0 as the minor after the last one", () => {
  const asMainline = buildReleaseSchedule({
    releases: acrossMajors,
    latestTag: "v2.41.2",
    esrMinors: new Set(),
    now: new Date("2027-04-10T00:00:00Z"),
  });
  assert.deepEqual(
    asMainline.rows.map((r) => [r.minor, r.status]),
    [
      ["2.39", "unsupported"],
      ["2.40", "security"],
      ["2.41", "stable"],
      ["3.0", "mainline"],
      ["3.1", "unreleased"],
    ],
  );
  const asStable = buildReleaseSchedule({
    releases: acrossMajors,
    latestTag: "v3.0.0",
    esrMinors: new Set(),
    now: new Date("2027-05-10T00:00:00Z"),
  });
  assert.deepEqual(
    asStable.rows.map((r) => [r.minor, r.status]),
    [
      ["2.39", "unsupported"],
      ["2.40", "unsupported"],
      ["2.41", "security"],
      ["3.0", "stable"],
      ["3.1", "unreleased"],
    ],
  );
});

test("buildReleaseSchedule refuses a latest release it cannot place", () => {
  assert.throws(() => schedule({ latestTag: "v2.36.0-rc.1" }), /not a vX\.Y\.Z tag/);
  assert.throws(() => schedule({ latestTag: "v2.99.0" }), /not in the list/);
});

// v2.38.0 shipped 2026-10-06 while GitHub's latest release was still v2.36.x.
const V238 = ga("v2.38.0", "2026-10-06T14:29:14Z");
const withV238 = [...(releases as GitHubRelease[]), V238];

test("buildReleaseSchedule lists a minor above mainline as pending instead of throwing", () => {
  assert.deepEqual(summary(schedule({ releases: withV238 })).slice(-4), [
    ["2.36", "stable", false, "v2.36.0", "v2.36.6"],
    ["2.37", "mainline", false, "v2.37.0", "v2.37.3"],
    ["2.38", "pending", false, "v2.38.0", "v2.38.0"],
    ["2.39", "unreleased", false, null, null],
  ]);
});

test("buildReleaseSchedule keeps every released minor above mainline pending", () => {
  const built = schedule({
    releases: [...withV238, ga("v2.39.0", "2026-11-03T00:00:00Z")],
  });
  assert.deepEqual(
    built.rows.slice(-5).map((r) => [r.minor, r.status]),
    [
      ["2.36", "stable"],
      ["2.37", "mainline"],
      ["2.38", "pending"],
      ["2.39", "pending"],
      ["2.40", "unreleased"],
    ],
  );
});

test("buildReleaseSchedule follows GitHub's latest release when it trails the newest minors", () => {
  const built = schedule({ releases: withV238, latestTag: "v2.35.8" });
  assert.deepEqual(
    built.rows.slice(-5).map((r) => [r.minor, r.status]),
    [
      ["2.35", "stable"],
      ["2.36", "mainline"],
      ["2.37", "pending"],
      ["2.38", "pending"],
      ["2.39", "unreleased"],
    ],
  );
});

test("buildReleaseSchedule sorts a pending new major after the last minor", () => {
  const built = buildReleaseSchedule({
    releases: acrossMajors,
    latestTag: "v2.40.0",
    esrMinors: new Set(),
    now: new Date("2027-04-10T00:00:00Z"),
  });
  assert.deepEqual(
    built.rows.map((r) => [r.minor, r.status]),
    [
      ["2.39", "security"],
      ["2.40", "stable"],
      ["2.41", "mainline"],
      ["3.0", "pending"],
      ["3.1", "unreleased"],
    ],
  );
});

test("releaseScheduleDisplayRows labels a pending minor Development and keeps its date and tag", () => {
  const expected = {
    minor: "2.38",
    releaseHref: "https://github.com/coder/coder/releases/tag/v2.38.0",
    releaseDate: "October 06, 2026",
    status: "Development",
    latestTag: "v2.38.0",
    latestHref: "https://github.com/coder/coder/releases/tag/v2.38.0",
  };
  const plain = releaseScheduleDisplayRows(schedule({ releases: withV238 }));
  assert.deepEqual(
    plain.find((r) => r.minor === "2.38"),
    expected,
  );
  // An ESR-listed pending minor never reads "Development (ESR)": only a channel line does.
  const esr = releaseScheduleDisplayRows(
    schedule({ releases: withV238, esrMinors: new Set(["2.38"]) }),
  );
  assert.deepEqual(
    esr.find((r) => r.minor === "2.38"),
    expected,
  );
});

test("parseReleaseSchedule accepts a built schedule that has a pending row", () => {
  const built = schedule({ releases: withV238 });
  assert.ok(built.rows.some((r) => r.status === "pending"));
  assert.deepEqual(parseReleaseSchedule(JSON.parse(JSON.stringify(built))), built);
});

test("buildReleaseSchedule ignores a draft or pre-release of the next minor", () => {
  const draftAndRc: GitHubRelease[] = [
    ...(releases as GitHubRelease[]),
    {
      tag_name: "v2.38.0-rc.1",
      published_at: "2026-09-24T00:00:00Z",
      draft: false,
      prerelease: true,
    },
    { tag_name: "v2.38.0", published_at: null, draft: true, prerelease: false },
  ];
  const built = schedule({ releases: draftAndRc });
  assert.ok(!built.rows.some((r) => r.status === "pending"));
  assert.deepEqual(built.rows.at(-1), {
    minor: "2.38",
    status: "unreleased",
    esr: false,
    releasedAt: null,
    firstTag: null,
    latestTag: null,
  });
});

test("parseEsrVersions reads the file coder/coder ships and rejects a malformed line", () => {
  assert.deepEqual([...parseEsrVersions(ESR_FILE)], ["2.29", "2.34"]);
  assert.throws(() => parseEsrVersions("2.29\nv2.34\n"), /line 2/);
});

test("parseReleaseSchedule round-trips a built schedule and rejects another shape", () => {
  const built = schedule();
  assert.deepEqual(parseReleaseSchedule(JSON.parse(JSON.stringify(built))), built);
  assert.throws(() => parseReleaseSchedule({ ...built, schemaVersion: 2 }), /schemaVersion/);
  assert.throws(
    () => parseReleaseSchedule({ ...built, rows: [{ ...built.rows[0], latestTag: "<b>" }] }),
    /rows\.0\.latestTag/,
  );
});

test("releaseScheduleDisplayRows renders the columns readers see", () => {
  const rows = releaseScheduleDisplayRows(schedule({ esrMinors: new Set(["2.29", "2.36"]) }));
  assert.deepEqual(rows[0], {
    minor: "2.29",
    releaseHref: "https://github.com/coder/coder/releases/tag/v2.29.0",
    releaseDate: "December 02, 2025",
    status: "Extended Support Release",
    latestTag: "v2.29.19",
    latestHref: "https://github.com/coder/coder/releases/tag/v2.29.19",
  });
  assert.deepEqual(
    rows.map((r) => r.status),
    [
      "Extended Support Release",
      "Not Supported",
      "Not Supported",
      "Not Supported",
      "Security Support",
      "Stable (ESR)",
      "Mainline",
      "Not Released",
    ],
  );
  assert.deepEqual(rows.at(-1), {
    minor: "2.38",
    releaseHref: null,
    releaseDate: "",
    status: "Not Released",
    latestTag: null,
    latestHref: null,
  });
  assert.equal(
    releaseScheduleAsOf(schedule()),
    "Release data from GitHub as of September 30, 2026.",
  );
});

function fakeGitHub(pages: GitHubRelease[][], latest: string, esr: string) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith("/releases/latest")) return Response.json({ tag_name: latest });
    if (pathname.endsWith("/esr_versions.txt")) return new Response(esr);
    if (pathname.endsWith("/releases")) {
      return Response.json(pages[Number(searchParams.get("page")) - 1] ?? []);
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

test("fetchReleaseSchedule pages through releases and authenticates every request", async () => {
  const all = releases as GitHubRelease[];
  const pages = [all.slice(0, 100), all.slice(100, 200), all.slice(200, 300), all.slice(300)];
  const { calls, fetchImpl } = fakeGitHub(pages, "v2.36.6", ESR_FILE);
  const fetched = await fetchReleaseSchedule({ token: "t0ken", fetchImpl, now: () => NOW });
  assert.deepEqual(fetched, schedule());
  assert.ok(calls.every((c) => c.headers.authorization === "Bearer t0ken"));
  assert.ok(
    calls.some((c) =>
      c.url.endsWith("/contents/scripts/release_channels/esr_versions.txt?ref=main"),
    ),
  );
});

test("fetchReleaseSchedule stops paging once a page reaches past the lookback", async () => {
  const all = releases as GitHubRelease[];
  const old = {
    tag_name: "v2.1.0",
    published_at: "2023-01-01T00:00:00Z",
    draft: false,
    prerelease: false,
  };
  const full = Array.from({ length: 99 }, () => all[0] as GitHubRelease).concat(old);
  const { calls, fetchImpl } = fakeGitHub([full, full], "v2.37.3", "2.34\n");
  await fetchReleaseSchedule({ fetchImpl, now: () => NOW });
  assert.equal(calls.filter((c) => new URL(c.url).pathname.endsWith("/releases")).length, 1);
  assert.ok(calls.every((c) => c.headers.authorization === undefined));
});

test("fetchReleaseSchedule throws when GitHub answers with an error", async () => {
  const fetchImpl = (async () => new Response("rate limited", { status: 403 })) as typeof fetch;
  await assert.rejects(fetchReleaseSchedule({ fetchImpl, now: () => NOW }), /answered 403/);
});

test("fetchReleaseSchedule names the rate limit state when GitHub refuses a request", async () => {
  const limited = (async () =>
    new Response("rate limited", {
      status: 403,
      headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1760000000" },
    })) as typeof fetch;
  await assert.rejects(
    fetchReleaseSchedule({ fetchImpl: limited, now: () => NOW }),
    /answered 403 \(anonymous request; x-ratelimit-remaining=0; x-ratelimit-reset=1760000000\)/,
  );
  await assert.rejects(
    fetchReleaseSchedule({ token: "t0ken", fetchImpl: limited, now: () => NOW }),
    (error: Error) =>
      /answered 403 \(authenticated request; x-ratelimit-remaining=0/.test(error.message) &&
      !error.message.includes("t0ken"),
  );
});

test("fetchReleaseSchedule leaves out rate limit headers GitHub did not send", async () => {
  const tooMany = (async () => new Response("slow down", { status: 429 })) as typeof fetch;
  await assert.rejects(
    fetchReleaseSchedule({ fetchImpl: tooMany, now: () => NOW }),
    (error: Error) =>
      error.message.endsWith("answered 429 (anonymous request)") &&
      !error.message.includes("x-ratelimit"),
  );
});
