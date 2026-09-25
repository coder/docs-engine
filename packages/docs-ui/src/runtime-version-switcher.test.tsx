import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  RuntimeVersionSwitcher,
  runtimeVersionHref,
  versionSwitcherOptionsFromDocument,
} from "./runtime-version-switcher.js";
import type { VersionSwitcherOption } from "./version-switcher.js";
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
    { id: "2.36.4", line: "2.36", ref: "v2.36.4" },
    { id: "2.37.0", line: "2.37", ref: "v2.37.0" },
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
  assert.equal(runtimeVersionHref(["@2.36"], slug, base), "/beta-docs/@2.36/admin/users");
  assert.equal(runtimeVersionHref(["@main"], [], base), "/beta-docs/@main");
  assert.equal(runtimeVersionHref([], [], base), "/beta-docs/");
  assert.equal(runtimeVersionHref(["@2.36"], slug), "/@2.36/admin/users");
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
  assert.deepEqual(options, [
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
      href: "/beta-docs/@2.36/admin/users",
      channel: "stable",
      current: false,
    },
    {
      id: "2.29",
      label: "v2.29",
      href: "/beta-docs/@2.29/admin/users",
      channel: "esr",
      current: false,
    },
    {
      id: "main",
      label: "main",
      href: "/beta-docs/@main/admin/users",
      channel: "development",
      current: false,
    },
  ]);
});

test("versionSwitcherOptionsFromDocument keeps a tag build's own entry in its line's slot", () => {
  const options = versionSwitcherOptionsFromDocument(
    document,
    "2.36.4",
    ["install"],
    own("2.36.4", "v2.36.4", "/beta-docs/@2.36.4/install", "stable"),
    base,
  );
  assert.ok(options);
  assert.deepEqual(
    options.map((option) => [option.id, option.label, option.href, option.current]),
    [
      ["2.37", "v2.37", "/beta-docs/install", false],
      ["2.36.4", "v2.36.4", "/beta-docs/@2.36.4/install", true],
      ["2.29", "v2.29", "/beta-docs/@2.29/install", false],
      ["main", "main", "/beta-docs/@main/install", false],
    ],
  );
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
      "/beta-docs/admin/users",
      "/beta-docs/@2.36/admin/users",
      "/beta-docs/@2.29/admin/users",
      "/beta-docs/@main/admin/users",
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
