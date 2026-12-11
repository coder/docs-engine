import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  RuntimeVersionSwitcher,
  runtimeVersionHref,
  versionSwitcherOptionsFromDocument,
} from "./runtime-version-switcher.js";
import { filterVersionSwitcherOptions, type VersionSwitcherOption } from "./version-switcher.js";
import {
  resetVersionsDocumentCache,
  type VersionsDocumentShape,
} from "./versions-document-client.js";

// The live document's shape, trimmed to what the router publishes today.
const document: VersionsDocumentShape = {
  schemaVersion: 1,
  banner: null,
  lines: [
    { id: "2.37", label: "v2.37", ref: "release/2.37", root: true, channel: "mainline" },
    { id: "2.36", label: "v2.36", ref: "release/2.36", root: false, channel: "stable" },
    { id: "2.29", label: "v2.29", ref: "release/2.29", root: false, channel: "esr" },
    // A line missing its fields is skipped, not fatal.
    { id: "broken" },
  ],
  development: { id: "main", label: "main", ref: "main" },
  tags: [
    { id: "2.36.3", line: "2.36", ref: "v2.36.3", publishedAt: "2026-08-01T00:00:00Z" },
    { id: "2.36.10", line: "2.36", ref: "v2.36.10", publishedAt: "2026-09-10T00:00:00Z" },
    { id: "2.36.4", line: "2.36", ref: "v2.36.4", publishedAt: "2026-08-20T00:00:00Z" },
    { id: "2.37.0", line: "2.37", ref: "v2.37.0", publishedAt: "2026-09-01T00:00:00Z" },
    { id: "2.35.7", line: "2.35", ref: "v2.35.7", publishedAt: "2026-07-01T00:00:00Z" },
    { line: "2.36" },
  ],
};

const slug = ["admin", "users"];
const base = "/beta-docs";

function own(id: string, label: string, href: string, channel?: string): VersionSwitcherOption {
  const option: VersionSwitcherOption = { id, label, href, current: true };
  if (channel) option.channel = channel;
  return option;
}

test("runtimeVersionHref joins base path, version prefix, and slug like versionHref", () => {
  assert.equal(runtimeVersionHref([], slug, base), "/beta-docs/admin/users");
  assert.equal(runtimeVersionHref(["v2.36"], slug, base), "/beta-docs/v2.36/admin/users");
  assert.equal(runtimeVersionHref(["@main"], [], base), "/beta-docs/@main");
  assert.equal(runtimeVersionHref([], [], base), "/beta-docs");
  assert.equal(runtimeVersionHref([], []), "/");
  assert.equal(runtimeVersionHref(["v2.36"], slug), "/v2.36/admin/users");
  // A trailing slash on the base path does not double up.
  assert.equal(runtimeVersionHref([], slug, "/beta-docs/"), "/beta-docs/admin/users");
});

test("versionSwitcherOptionsFromDocument lists every line then main, same slug, current marked", () => {
  const options = versionSwitcherOptionsFromDocument(
    document,
    "2.37",
    slug,
    own("2.37", "v2.37", "/beta-docs/admin/users", "mainline"),
    base,
  );
  assert.ok(options);
  assert.deepEqual(
    options.map(({ tags: _tags, ...option }) => option),
    [
      {
        id: "2.37",
        label: "v2.37",
        href: "/beta-docs/admin/users",
        channel: "mainline",
        current: true,
      },
      {
        id: "2.36",
        label: "v2.36",
        href: "/beta-docs/v2.36/admin/users",
        channel: "stable",
        current: false,
      },
      {
        id: "2.29",
        label: "v2.29",
        href: "/beta-docs/v2.29/admin/users",
        channel: "esr",
        current: false,
      },
      {
        id: "main",
        label: "main",
        href: "/beta-docs/@main/admin/users",
        channel: "development",
        current: false,
        support: "development",
      },
    ],
  );
});

test("versionSwitcherOptionsFromDocument nests each line's tags under it, newest first, same slug", () => {
  const options = versionSwitcherOptionsFromDocument(document, "2.37", slug, undefined, base);
  assert.ok(options);
  const tagsOf = (id: string) => options.find((option) => option.id === id)?.tags;
  assert.deepEqual(tagsOf("2.36"), [
    { id: "2.36.10", label: "v2.36.10", href: "/beta-docs/@v2.36.10/admin/users", current: false },
    { id: "2.36.4", label: "v2.36.4", href: "/beta-docs/@v2.36.4/admin/users", current: false },
    { id: "2.36.3", label: "v2.36.3", href: "/beta-docs/@v2.36.3/admin/users", current: false },
  ]);
  assert.deepEqual(tagsOf("2.37"), [
    { id: "2.37.0", label: "v2.37.0", href: "/beta-docs/@v2.37.0/admin/users", current: false },
  ]);
  assert.equal(tagsOf("2.29"), undefined);
  assert.equal(tagsOf("main"), undefined);
});

test("versionSwitcherOptionsFromDocument uses a tag's own label when the document carries one", () => {
  const options = versionSwitcherOptionsFromDocument(
    { ...document, tags: [{ id: "2.36.4", line: "2.36", label: "2.36.4 (hotfix)" }] },
    "2.37",
    [],
    undefined,
    base,
  );
  assert.equal(
    options?.find((option) => option.id === "2.36")?.tags?.[0]?.label,
    "2.36.4 (hotfix)",
  );
});

test("versionSwitcherOptionsFromDocument marks a tag build's own entry current under its line", () => {
  const options = versionSwitcherOptionsFromDocument(
    document,
    "2.36.4",
    ["install"],
    own("2.36.4", "v2.36.4", "/beta-docs/@v2.36.4/install", "stable"),
    base,
  );
  assert.ok(options);
  assert.deepEqual(
    options.map((option) => [option.id, option.href, option.current]),
    [
      ["2.37", "/beta-docs/install", false],
      ["2.36", "/beta-docs/v2.36/install", false],
      ["2.29", "/beta-docs/v2.29/install", false],
      ["main", "/beta-docs/@main/install", false],
    ],
  );
  const current = options[1]?.tags?.find((tag) => tag.current);
  assert.deepEqual(current, {
    id: "2.36.4",
    label: "v2.36.4",
    href: "/beta-docs/@v2.36.4/install",
    channel: "stable",
    current: true,
  });
});

test("filterVersionSwitcherOptions matches lines and tags by label", () => {
  const options = versionSwitcherOptionsFromDocument(document, "2.37", [], undefined, base);
  assert.ok(options);
  const shape = (filtered: VersionSwitcherOption[]) =>
    filtered.map((option) => [option.id, (option.tags ?? []).map((tag) => tag.id)]);

  assert.deepEqual(shape(filterVersionSwitcherOptions(options, "")), shape(options));
  assert.deepEqual(shape(filterVersionSwitcherOptions(options, "2.36")), [
    ["2.36", ["2.36.10", "2.36.4", "2.36.3"]],
  ]);
  assert.deepEqual(shape(filterVersionSwitcherOptions(options, "v2.36.4")), [["2.36", ["2.36.4"]]]);
  assert.deepEqual(shape(filterVersionSwitcherOptions(options, " 36.1 ")), [["2.36", ["2.36.10"]]]);
  assert.deepEqual(shape(filterVersionSwitcherOptions(options, "V2.29")), [["2.29", []]]);
  assert.deepEqual(shape(filterVersionSwitcherOptions(options, "MAIN")), [["main", []]]);
  assert.deepEqual(filterVersionSwitcherOptions(options, "9.9"), []);
});

test("filterVersionSwitcherOptions finds 35.7 through its label, 2.35, and v2.35.7", () => {
  const options = versionSwitcherOptionsFromDocument(
    {
      ...document,
      lines: [...document.lines, { id: "2.35", label: "v2.35", root: false }],
    },
    "2.37",
    [],
    undefined,
    base,
  );
  assert.ok(options);
  for (const query of ["2.35", "v2.35.7", "35.7"]) {
    const filtered = filterVersionSwitcherOptions(options, query);
    assert.deepEqual(
      filtered.map((option) => [option.id, (option.tags ?? []).map((tag) => tag.id)]),
      [["2.35", ["2.35.7"]]],
      query,
    );
  }
});

test("versionSwitcherOptionsFromDocument marks main current for a main build", () => {
  const options = versionSwitcherOptionsFromDocument(document, "main", [], undefined, base);
  assert.ok(options);
  assert.equal(options.find((option) => option.current)?.id, "main");
  assert.equal(options.find((option) => option.current)?.href, "/beta-docs/@main");
});

test("versionSwitcherOptionsFromDocument returns null when the document cannot place the reader", () => {
  // An unpublished preview branch, or a line the reconciler retired.
  assert.equal(
    versionSwitcherOptionsFromDocument(document, "nick/preview", slug, undefined, base),
    null,
  );
  assert.equal(
    versionSwitcherOptionsFromDocument({ ...document, lines: [] }, "2.37", slug, undefined, base),
    null,
  );
  assert.equal(
    versionSwitcherOptionsFromDocument(
      { ...document, lines: [{ id: "2.37" }] },
      "2.37",
      slug,
      undefined,
      base,
    ),
    null,
  );
  assert.equal(versionSwitcherOptionsFromDocument(document, "2.35.7", slug, undefined, base), null);
});

// Component: rendered against a jsdom DOM (set up by test/jsdom-setup.mjs).
// The Radix popover renders its list into a body portal only while open, so
// list assertions click the trigger first and query document.body.

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  resetVersionsDocumentCache();
  container = window.document.createElement("div");
  window.document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

const buildOptions: VersionSwitcherOption[] = [
  own("2.37", "v2.37", "/beta-docs/admin/users", "mainline"),
];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function renderSwitcher(versionsUrl: string, fetchImpl: typeof fetch) {
  await act(async () => {
    root.render(
      <RuntimeVersionSwitcher
        options={buildOptions}
        versionsUrl={versionsUrl}
        currentVersionId="2.37"
        slug={slug}
        basePath={base}
        fetchImpl={fetchImpl}
      />,
    );
  });
  // Let the document promise settle and the state update flush.
  await act(async () => {
    await Promise.resolve();
  });
}

async function openPopover() {
  const trigger = container.querySelector("button");
  assert.ok(trigger);
  await act(async () => {
    trigger.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
  return [...window.document.body.querySelectorAll("[data-radix-popper-content-wrapper] a")];
}

test("RuntimeVersionSwitcher lists the document's versions once /versions.json answers", async () => {
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    calls.push(String(input));
    return jsonResponse(document);
  };
  await renderSwitcher("/beta-docs/versions.json?ready", fetchImpl);
  assert.deepEqual(calls, ["/beta-docs/versions.json?ready"]);
  const links = await openPopover();
  assert.deepEqual(
    links.map((link) => link.getAttribute("href")),
    [
      "/beta-docs/@main/admin/users",
      "/beta-docs/admin/users",
      "/beta-docs/@v2.37.0/admin/users",
      "/beta-docs/v2.36/admin/users",
      "/beta-docs/v2.29/admin/users",
    ],
  );
  const current = links.find((link) => link.getAttribute("aria-current") === "true");
  assert.equal(current?.getAttribute("href"), "/beta-docs/admin/users");
  assert.match(container.querySelector("button")?.textContent ?? "", /v2\.37/);
});

const notFoundFetch: typeof fetch = async () => jsonResponse({ error: "nope" }, 404);

test("RuntimeVersionSwitcher keeps the build's options when the document is unavailable", async () => {
  await renderSwitcher("/beta-docs/versions.json?missing", notFoundFetch);
  const links = await openPopover();
  assert.deepEqual(
    links.map((link) => link.getAttribute("href")),
    ["/beta-docs/admin/users"],
  );
});

const strangerFetch: typeof fetch = async () =>
  jsonResponse({ ...document, lines: [{ id: "2.99", label: "v2.99", root: true }] });

test("RuntimeVersionSwitcher keeps the build's options when the document does not know this version", async () => {
  await renderSwitcher("/beta-docs/versions.json?stranger", strangerFetch);
  const links = await openPopover();
  assert.deepEqual(
    links.map((link) => link.getAttribute("href")),
    ["/beta-docs/admin/users"],
  );
});

test("versionSwitcherOptionsFromDocument skips an entry whose id is not a version id", () => {
  const options = versionSwitcherOptionsFromDocument(
    {
      ...document,
      lines: [...document.lines, { id: "../2.35", label: "v2.35", root: false }],
      tags: [
        { id: "2.36.4", line: "2.36" },
        { id: "2.36.x", line: "2.36" },
      ],
      development: { id: "nick/preview", label: "nick/preview" },
    },
    "2.37",
    slug,
    undefined,
    base,
  );
  assert.ok(options);
  const ids = options.flatMap((option) => [option.id, ...(option.tags ?? []).map((t) => t.id)]);
  for (const id of ["../2.35", "2.36.x", "nick/preview"]) assert.ok(!ids.includes(id), id);
});

test("versionSwitcherOptionsFromDocument passes each line's support through, own entry included", () => {
  const supported = {
    ...document,
    lines: [
      { id: "2.38", label: "v2.38", root: false, support: "development" },
      { id: "2.37", label: "v2.37", root: true, channel: "mainline", support: "supported" },
      { id: "2.35", label: "v2.35", root: false, support: "unsupported" },
      { id: "2.34", label: "v2.34", root: false, support: "retired" },
    ],
  };
  const options = versionSwitcherOptionsFromDocument(
    supported,
    "2.37",
    slug,
    own("2.37", "v2.37", "/beta-docs/admin/users", "mainline"),
    base,
  );
  assert.ok(options);
  assert.deepEqual(
    options.map((option) => [option.id, option.support]),
    [
      ["2.38", "development"],
      ["2.37", "supported"],
      ["2.35", "unsupported"],
      ["2.34", undefined],
      ["main", "development"],
    ],
  );
});

test("versionSwitcherOptionsFromDocument leaves support unset for a document without it", () => {
  const options = versionSwitcherOptionsFromDocument(document, "2.37", slug, undefined, base);
  assert.ok(options);
  assert.ok(
    options.filter((option) => option.id !== "main").every((option) => !("support" in option)),
  );
});
