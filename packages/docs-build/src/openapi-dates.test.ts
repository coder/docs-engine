import assert from "node:assert/strict";
import { test } from "node:test";
import type { ApiDocumentHistory, ApiDocumentRevision } from "@coder/docs-config";
import { dateApiPages, fingerprint } from "./openapi-dates.js";

test("a fingerprint ignores key order at every depth and changes with any value", () => {
  const a = { op: { summary: "List", params: [{ name: "q", in: "query" }] }, tag: "Users" };
  const b = { tag: "Users", op: { params: [{ in: "query", name: "q" }], summary: "List" } };
  assert.equal(fingerprint(a), fingerprint(b));
  assert.notEqual(fingerprint(a), fingerprint({ ...a, tag: "Teams" }));
  assert.notEqual(
    fingerprint({ list: [1, 2] }),
    fingerprint({ list: [2, 1] }),
    "array order is content",
  );
});

/**
 * A history whose revisions are newest first, each holding a page-to-content
 * map as its "text": `fingerprintsOf` parses it back, so a revision fingerprints
 * a page by its content there.
 */
function history(
  revisions: { date: string; pages?: Record<string, string> }[],
  complete = true,
): { history: ApiDocumentHistory; reads: string[][] } {
  const reads: string[][] = [];
  const blobs = new Map<string, string>();
  const listed: ApiDocumentRevision[] = revisions.map(({ date, pages }, index) => {
    const commit = index.toString(16).padStart(40, "0");
    if (pages === undefined) return { commit, date };
    const blob = `b${commit.slice(1)}`;
    blobs.set(blob, JSON.stringify(pages));
    return { commit, date, blob };
  });
  return {
    reads,
    history: {
      revisions: listed,
      complete,
      read: async (wanted) => {
        reads.push([...wanted]);
        return wanted.map((blob) => blobs.get(blob) ?? "");
      },
    },
  };
}

const fingerprintsOf = async (text: string) =>
  new Map(Object.entries(JSON.parse(text) as Record<string, string>));

test("each page dates from the newest commit that changed it", async () => {
  const { history: h } = history([
    { date: "2026-03-01T00:00:00Z", pages: { a: "a2", b: "b1" } },
    { date: "2026-02-01T00:00:00+02:00", pages: { a: "a1", b: "b1" } },
    { date: "2026-01-01T00:00:00Z", pages: { b: "b0" } },
  ]);
  const dating = await dateApiPages(
    new Map([
      ["a", "a2"],
      ["b", "b1"],
    ]),
    h,
    fingerprintsOf,
  );
  assert.deepEqual(
    dating.dates,
    new Map([
      ["a", "2026-03-01T00:00:00Z"],
      ["b", "2026-02-01T00:00:00+02:00"],
    ]),
  );
  assert.equal(dating.stoppedAt, undefined);
});

test("a page changed and changed back dates from the commit that changed it back", async () => {
  const { history: h } = history([
    { date: "2026-03-01T00:00:00Z", pages: { a: "a1" } },
    { date: "2026-02-01T00:00:00Z", pages: { a: "a2" } },
    { date: "2026-01-01T00:00:00Z", pages: { a: "a1" } },
  ]);
  const dating = await dateApiPages(new Map([["a", "a1"]]), h, fingerprintsOf);
  assert.equal(dating.dates.get("a"), "2026-03-01T00:00:00Z");
});

test("a page unchanged since the commit that added the document dates from that commit", async () => {
  const { history: h } = history([
    { date: "2026-02-01T00:00:00Z", pages: { a: "a1", b: "b2" } },
    { date: "2026-01-01T00:00:00Z", pages: { a: "a1", b: "b1" } },
  ]);
  const dating = await dateApiPages(
    new Map([
      ["a", "a1"],
      ["b", "b2"],
    ]),
    h,
    fingerprintsOf,
  );
  assert.equal(dating.dates.get("a"), "2026-01-01T00:00:00Z");
});

test("a page unchanged back to a shallow boundary or the cap stays undated", async () => {
  const revisions = [
    { date: "2026-03-01T00:00:00Z", pages: { a: "a2", b: "b1" } },
    { date: "2026-02-01T00:00:00Z", pages: { a: "a1", b: "b1" } },
    { date: "2026-01-01T00:00:00Z", pages: { a: "a1", b: "b1" } },
  ];
  const current = new Map([
    ["a", "a2"],
    ["b", "b1"],
  ]);

  const shallow = await dateApiPages(current, history(revisions, false).history, fingerprintsOf);
  assert.deepEqual(shallow.dates, new Map([["a", "2026-03-01T00:00:00Z"]]));
  assert.equal(shallow.stoppedAt, "boundary");

  const capped = await dateApiPages(current, history(revisions).history, fingerprintsOf, {
    maxRevisions: 2,
  });
  assert.deepEqual(capped.dates, new Map([["a", "2026-03-01T00:00:00Z"]]));
  assert.equal(capped.stoppedAt, "cap");
  assert.equal(capped.revisionsRead, 2);
});

test("an API document with no history dates nothing and says so", async () => {
  const dating = await dateApiPages(new Map([["a", "a1"]]), history([]).history, fingerprintsOf);
  assert.deepEqual(dating.dates, new Map());
  assert.equal(dating.stoppedAt, "no-history");
});

test("a page changed since the newest commit is not dated from it", async () => {
  const { history: h } = history([
    { date: "2026-02-01T00:00:00Z", pages: { a: "a1", b: "b1" } },
    { date: "2026-01-01T00:00:00Z", pages: { a: "a0", b: "b1" } },
  ]);
  const dating = await dateApiPages(
    new Map([
      ["a", "edited"],
      ["b", "b1"],
    ]),
    h,
    fingerprintsOf,
  );
  assert.deepEqual(dating.dates, new Map([["b", "2026-01-01T00:00:00Z"]]));
  assert.equal(dating.uncommitted, 1);
});

test("a commit that deleted the document dates every page added after it", async () => {
  const { history: h } = history([
    { date: "2026-03-01T00:00:00Z", pages: { a: "a1" } },
    { date: "2026-02-01T00:00:00Z" },
    { date: "2026-01-01T00:00:00Z", pages: { a: "a1" } },
  ]);
  const dating = await dateApiPages(new Map([["a", "a1"]]), h, fingerprintsOf);
  assert.equal(dating.dates.get("a"), "2026-03-01T00:00:00Z");
});

test("a revision that cannot be fingerprinted stops the walk without guessing", async () => {
  const { history: h } = history([
    { date: "2026-03-01T00:00:00Z", pages: { a: "a2", b: "b1" } },
    { date: "2026-02-01T00:00:00Z", pages: { a: "a1", b: "b1" } },
    { date: "2026-01-01T00:00:00Z", pages: { a: "a1", b: "b0" } },
  ]);
  const dating = await dateApiPages(
    new Map([
      ["a", "a2"],
      ["b", "b1"],
    ]),
    h,
    async (text) => {
      if (text.includes("b0")) throw new Error("not convertible");
      return fingerprintsOf(text);
    },
  );
  assert.deepEqual(dating.dates, new Map([["a", "2026-03-01T00:00:00Z"]]));
  assert.equal(dating.stoppedAt, "unreadable");
  assert.match(dating.error ?? "", /not convertible/);
});

test("the walk stops reading once every page is dated", async () => {
  const revisions = Array.from({ length: 80 }, (_, index) => ({
    date: new Date(Date.UTC(2026, 0, 80 - index)).toISOString(),
    pages: { a: index === 0 ? "new" : "old" },
  }));
  const { history: h, reads } = history(revisions);
  const dating = await dateApiPages(new Map([["a", "new"]]), h, fingerprintsOf);
  assert.equal(dating.dates.get("a"), revisions[0]?.date);
  assert.equal(reads.length, 1, "one batch read dates the page");
});
