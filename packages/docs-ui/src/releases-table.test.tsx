import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import type { ReleaseSchedule } from "@coder/docs-config";
import { act, type ReactNode } from "react";
import { type Root, createRoot } from "react-dom/client";
import { ReleasesTable } from "./releases-table.js";

const stable = {
  minor: "2.36",
  status: "stable",
  esr: false,
  releasedAt: "2026-08-04T10:36:41Z",
  firstTag: "v2.36.0",
  latestTag: "v2.36.4",
} as const;

const built: ReleaseSchedule = {
  schemaVersion: 1,
  generatedAt: "2026-09-01T12:00:00.000Z",
  rows: [
    stable,
    {
      minor: "2.37",
      status: "unreleased",
      esr: false,
      releasedAt: null,
      firstTag: null,
      latestTag: null,
    },
  ],
};

const fresher: ReleaseSchedule = {
  schemaVersion: 1,
  generatedAt: "2026-09-30T12:00:00.000Z",
  rows: [
    { ...stable, latestTag: "v2.36.6" },
    {
      minor: "2.37",
      status: "mainline",
      esr: false,
      releasedAt: "2026-09-01T09:11:24Z",
      firstTag: "v2.37.0",
      latestTag: "v2.37.3",
    },
  ],
};

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

async function render(node: ReactNode) {
  await act(async () => {
    root.render(node);
  });
}

function cells(): string[][] {
  return [...container.querySelectorAll("tbody tr")].map((tr) =>
    [...tr.querySelectorAll("td")].map((td) => td.textContent ?? ""),
  );
}

function answering(body: unknown, status = 200) {
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    calls.push(String(input));
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

test("renders the build-time schedule with its headings, links, and date", async () => {
  await render(<ReleasesTable schedule={JSON.stringify(built)} />);
  assert.deepEqual(
    [...container.querySelectorAll("th")].map((th) => th.textContent),
    ["Release name", "Release Date", "Status", "Latest Release"],
  );
  assert.ok(
    [...container.querySelectorAll("th")].every((th) => th.getAttribute("scope") === "col"),
  );
  assert.deepEqual(cells(), [
    ["2.36", "August 04, 2026", "Stable", "v2.36.4"],
    ["2.37", "", "Not Released", "N/A"],
  ]);
  const latest = container.querySelector(
    'a[href="https://github.com/coder/coder/releases/tag/v2.36.4"]',
  );
  assert.equal(latest?.getAttribute("target"), "_blank");
  assert.equal(latest?.getAttribute("rel"), "noopener noreferrer");
  assert.equal(
    container.querySelector("p")?.textContent,
    "Release data from GitHub as of September 01, 2026.",
  );
});

test("swaps in a fresher schedule from the refresh URL", async () => {
  const { calls, fetchImpl } = answering(fresher);
  await render(
    <ReleasesTable
      schedule={JSON.stringify(built)}
      refreshUrl="/beta-docs/releases.json"
      fetchImpl={fetchImpl}
    />,
  );
  assert.deepEqual(calls, ["/beta-docs/releases.json"]);
  assert.deepEqual(cells(), [
    ["2.36", "August 04, 2026", "Stable", "v2.36.6"],
    ["2.37", "September 01, 2026", "Mainline", "v2.37.3"],
  ]);
  assert.match(container.textContent ?? "", /as of September 30, 2026/);
});

test("keeps the build-time schedule when the refresh fails, is malformed, or is older", async () => {
  const older = { ...fresher, generatedAt: "2026-08-01T00:00:00.000Z" };
  // Later as a string, earlier as an instant: 2026-09-01T09:00:00Z.
  const offsetOlder = { ...fresher, generatedAt: "2026-09-01T12:00:00+03:00" };
  for (const [body, status] of [
    [{ error: "release schedule unavailable" }, 503],
    ["{not json", 200],
    [{ ...fresher, rows: [{ ...fresher.rows[0], latestTag: "<img src=x>" }] }, 200],
    [older, 200],
    [offsetOlder, 200],
  ] as const) {
    const { fetchImpl } = answering(body, status);
    await render(
      <ReleasesTable
        schedule={JSON.stringify(built)}
        refreshUrl="/r"
        fetchImpl={fetchImpl}
        key={String(status) + JSON.stringify(body)}
      />,
    );
    assert.deepEqual(cells()[0], ["2.36", "August 04, 2026", "Stable", "v2.36.4"]);
  }
});

test("compares generation times as instants, not strings", async () => {
  // Earlier as a string, later as an instant: 2026-09-01T15:00:00Z.
  const { fetchImpl } = answering({ ...fresher, generatedAt: "2026-09-01T08:00:00-07:00" });
  await render(
    <ReleasesTable schedule={JSON.stringify(built)} refreshUrl="/r" fetchImpl={fetchImpl} />,
  );
  assert.deepEqual(cells()[0], ["2.36", "August 04, 2026", "Stable", "v2.36.6"]);
});

test("does not fetch without a refresh URL", async () => {
  const { calls, fetchImpl } = answering(fresher);
  await render(<ReleasesTable schedule={JSON.stringify(built)} fetchImpl={fetchImpl} />);
  assert.deepEqual(calls, []);
});

test("renders its Markdown children when the build-time schedule is unreadable", async () => {
  await render(
    <ReleasesTable schedule="{}">
      <p>static table</p>
    </ReleasesTable>,
  );
  assert.equal(container.querySelector("table"), null);
  assert.equal(container.textContent, "static table");
});
