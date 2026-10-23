import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type VersionRedirect,
  matchVersionRedirect,
  normalizeVersionRedirects,
  parseVersionRedirectsArtifact,
  parseVersionRedirectsFile,
  resolveVersionRedirect,
  isAllowedExternalRedirect,
  serializeVersionRedirects,
} from "./version-redirects.js";

const rule = (source: string, destination: string, permanent = true): VersionRedirect => ({
  source,
  destination,
  permanent,
});

test("the file's new form normalizes with permanent defaulting to true", () => {
  assert.deepEqual(
    parseVersionRedirectsFile(
      JSON.stringify([
        { source: "a/b", destination: "c" },
        { source: "ai-coder/ai-bridge/*", destination: "ai-coder/ai-gateway/*", permanent: false },
        { source: "gone", destination: "/" },
        {
          source: "contributing",
          destination: "https://github.com/coder/coder/blob/main/CONTRIBUTING.md",
        },
      ]),
    ),
    [
      rule("a/b", "c"),
      rule("ai-coder/ai-bridge/*", "ai-coder/ai-gateway/*", false),
      rule("gone", "/"),
      rule("contributing", "https://github.com/coder/coder/blob/main/CONTRIBUTING.md"),
    ],
  );
});

test("legacy /docs forms and trailing parameters normalize to the same rules", () => {
  const legacy = JSON.stringify([
    { source: "/docs/a/b", destination: "/docs/c", permanent: true },
    { source: "/docs/ai-coder/ai-bridge/:path*", destination: "/docs/ai-coder/ai-gateway/:path*" },
    { source: "/docs/x/:rest(.*)", destination: "/docs" },
    { source: "/docs/y/:p([A-Za-z0-9._-]+)*", destination: "/docs/" },
  ]);
  assert.deepEqual(parseVersionRedirectsFile(legacy), [
    rule("a/b", "c"),
    rule("ai-coder/ai-bridge/*", "ai-coder/ai-gateway/*"),
    rule("x/*", "/"),
    rule("y/*", "/"),
  ]);
});

test("a CRLF body and a BOM parse like an LF body", () => {
  const body = '[\r\n  {\r\n    "source": "a",\r\n    "destination": "b"\r\n  }\r\n]\r\n';
  assert.deepEqual(parseVersionRedirectsFile(body), [rule("a", "b")]);
  assert.deepEqual(parseVersionRedirectsFile(`\uFEFF${body}`), [rule("a", "b")]);
  assert.deepEqual(parseVersionRedirectsFile("[]\r\n"), []);
});

test("one bad rule fails the whole file, naming the rule", () => {
  const bad = [
    [{ source: "a", destination: "b" }, { source: "c" }],
    [{ source: "a", destination: "b", statusCode: 301 }],
    [{ source: "a", destination: "b", permanent: "yes" }],
    [{ source: "/a", destination: "b" }],
    [{ source: "a/", destination: "b" }],
    [{ source: "a//b", destination: "b" }],
    [{ source: "a/../b", destination: "b" }],
    [{ source: "a/./b", destination: "b" }],
    [{ source: "a%2fb", destination: "b" }],
    [{ source: "@main/a", destination: "b" }],
    [{ source: "a b", destination: "b" }],
    [{ source: "*", destination: "b" }],
    [{ source: "a/*/b", destination: "b" }],
    [{ source: "a", destination: "b/*" }],
    [{ source: "a", destination: "" }],
    [{ source: "a", destination: "/b" }],
    [{ source: "a", destination: "http://coder.com/x" }],
    [{ source: "a", destination: "https://evil.example/x" }],
    [{ source: "a", destination: "https://coder.com.evil.example/x" }],
    [{ source: "a", destination: "https://coder.com/x?y=1" }],
    [{ source: "a", destination: "https://coder.com/x#y" }],
    [{ source: "a", destination: "https://coder.com:8080/x" }],
    [{ source: "a", destination: "https://coder.com/a//b" }],
    [{ source: "a", destination: "https://github.com/coder/../evil" }],
    [{ source: "a/*", destination: "https://coder.com/*" }],
    ["a"],
    [null],
  ];
  for (const rules of bad) {
    assert.throws(
      () => parseVersionRedirectsFile(JSON.stringify(rules)),
      /redirects:/,
      JSON.stringify(rules),
    );
  }
  assert.throws(
    () => parseVersionRedirectsFile('[{"source":"a","destination":"b"},{"source":"c"}]'),
    /rule 2 \(source "c"\)/,
  );
  assert.throws(() => parseVersionRedirectsFile("{}"), /JSON array/);
  assert.throws(() => parseVersionRedirectsFile("not json"), /not valid JSON/);
  assert.throws(() => parseVersionRedirectsFile(`[${" ".repeat(2 * 1024 * 1024)}]`), /larger than/);
});

test("the artifact accepts only the new form, and round-trips", () => {
  const rules = [rule("a/*", "b/*", false), rule("c", "/")];
  assert.deepEqual(parseVersionRedirectsArtifact(serializeVersionRedirects(rules)), rules);
  assert.deepEqual(parseVersionRedirectsArtifact(serializeVersionRedirects([])), []);
  for (const text of [
    "[]",
    "{}",
    '{"version":2,"rules":[]}',
    '{"version":1}',
    JSON.stringify({
      version: 1,
      rules: [{ source: "/docs/a", destination: "b", permanent: true }],
    }),
  ]) {
    assert.throws(() => parseVersionRedirectsArtifact(text), /redirects:/, text);
  }
});

const rules = normalizeVersionRedirects([
  { source: "templates", destination: "admin/templates" },
  { source: "ai-coder/ai-bridge/*", destination: "ai-coder/ai-gateway/*" },
  { source: "tutorials/*", destination: "tutorials" },
  { source: "old/*", destination: "/", permanent: false },
  {
    source: "contributing",
    destination: "https://github.com/coder/coder/blob/main/CONTRIBUTING.md",
  },
  { source: "dotted/esr-2.24", destination: "install/esr-2.24" },
]);

test("an exact rule matches with or without a trailing slash", () => {
  for (const path of ["/templates", "/templates/", "templates"]) {
    assert.deepEqual(matchVersionRedirect(rules, path), {
      kind: "route",
      route: "admin/templates",
      status: 308,
    });
  }
  assert.equal(matchVersionRedirect(rules, "/templates/x"), null);
  assert.equal(matchVersionRedirect(rules, "/template"), null);
  assert.deepEqual(matchVersionRedirect(rules, "/dotted/esr-2.24"), {
    kind: "route",
    route: "install/esr-2.24",
    status: 308,
  });
});

test("a wildcard matches the prefix itself and everything beneath it", () => {
  const to = (route: string) => ({ kind: "route", route, status: 308 });
  assert.deepEqual(matchVersionRedirect(rules, "/ai-coder/ai-bridge"), to("ai-coder/ai-gateway"));
  assert.deepEqual(matchVersionRedirect(rules, "/ai-coder/ai-bridge/"), to("ai-coder/ai-gateway"));
  assert.deepEqual(
    matchVersionRedirect(rules, "/ai-coder/ai-bridge/x"),
    to("ai-coder/ai-gateway/x"),
  );
  assert.deepEqual(
    matchVersionRedirect(rules, "/ai-coder/ai-bridge/x/y/z/"),
    to("ai-coder/ai-gateway/x/y/z"),
  );
  assert.equal(matchVersionRedirect(rules, "/ai-coder/ai-bridges"), null);
  assert.equal(matchVersionRedirect(rules, "/ai-coder"), null);
  assert.deepEqual(matchVersionRedirect(rules, "/tutorials/a/b"), to("tutorials"));
});

test("the root destination, 307, and external destinations carry their own status", () => {
  assert.deepEqual(matchVersionRedirect(rules, "/old/page"), {
    kind: "route",
    route: "",
    status: 307,
  });
  assert.deepEqual(matchVersionRedirect(rules, "/contributing"), {
    kind: "external",
    url: "https://github.com/coder/coder/blob/main/CONTRIBUTING.md",
    status: 308,
  });
});

test("a source matches in any case, and a wildcard keeps the request's case", () => {
  const mixed = [rule("contributing/CONTRIBUTING", "about"), rule("Old/*", "new/*")];
  for (const path of ["/contributing/CONTRIBUTING", "/Contributing/contributing/"]) {
    assert.deepEqual(matchVersionRedirect(mixed, path), {
      kind: "route",
      route: "about",
      status: 308,
    });
  }
  assert.deepEqual(matchVersionRedirect(mixed, "/old/Page/X"), {
    kind: "route",
    route: "new/Page/X",
    status: 308,
  });
  assert.deepEqual(matchVersionRedirect(rules, "/Templates"), {
    kind: "route",
    route: "admin/templates",
    status: 308,
  });
});

test("the first matching rule wins", () => {
  const ordered = [rule("a/b", "first"), rule("a/*", "second/*")];
  assert.equal((matchVersionRedirect(ordered, "/a/b") as { route: string }).route, "first");
  assert.equal((matchVersionRedirect(ordered, "/a/c") as { route: string }).route, "second/c");
});

test("the root and unsafe paths never match", () => {
  const all = [rule("a/*", "/")];
  for (const path of [
    "/",
    "",
    "//",
    "/a//b",
    "/a/%2e%2e",
    "/a/..",
    "/a/./b",
    "/a/b%2Fc",
    "/a/b\\c",
    "/a/@main",
    "/a/user@evil.example",
  ]) {
    assert.equal(matchVersionRedirect(all, path), null, path);
  }
});

test("a chain is followed for three hops, a longer one or a loop is not", () => {
  const chain = (length: number) => Array.from({ length }, (_, i) => rule(`s${i}`, `s${i + 1}`));
  assert.deepEqual(resolveVersionRedirect(chain(3), "/s0"), {
    kind: "route",
    route: "s3",
    status: 308,
  });
  assert.equal(resolveVersionRedirect(chain(4), "/s0"), null);
  assert.equal(resolveVersionRedirect([rule("a", "b"), rule("b", "a")], "/a"), null);
  assert.equal(resolveVersionRedirect([rule("a", "a")], "/a"), null);
  assert.equal(resolveVersionRedirect([], "/a"), null);
});

test("a rule that only changes the case ends the chain at its destination", () => {
  const to = (route: string) => ({ kind: "route", route, status: 308 });
  assert.deepEqual(resolveVersionRedirect([rule("Foo", "foo")], "/Foo/"), to("foo"));
  assert.deepEqual(resolveVersionRedirect([rule("Old/*", "old/*")], "/Old/Page"), to("old/Page"));
  assert.equal(resolveVersionRedirect([rule("Old/*", "old/*")], "/old/Page"), null);
});

test("a chain is temporary when any rule is, and ends at the root or an external URL", () => {
  assert.deepEqual(resolveVersionRedirect([rule("a", "b"), rule("b", "c", false)], "/a"), {
    kind: "route",
    route: "c",
    status: 307,
  });
  assert.deepEqual(resolveVersionRedirect([rule("a", "b"), rule("b", "/")], "/a"), {
    kind: "route",
    route: "",
    status: 308,
  });
  assert.deepEqual(
    resolveVersionRedirect([rule("a", "b", false), rule("b", "https://coder.com/x")], "/a"),
    { kind: "external", url: "https://coder.com/x", status: 307 },
  );
});

test("a non-wildcard route destination may carry one fragment, which a match keeps", () => {
  const withFragment = parseVersionRedirectsFile(
    JSON.stringify([
      { source: "ides/web-ides", destination: "user-guides/workspace-access#other-web-ides" },
      { source: "x", destination: "y#a" },
      { source: "y", destination: "z#b.1_c" },
      { source: "w", destination: "z" },
    ]),
  );
  assert.deepEqual(matchVersionRedirect(withFragment, "/ides/web-ides/"), {
    kind: "route",
    route: "user-guides/workspace-access",
    fragment: "other-web-ides",
    status: 308,
  });
  // The last fragment in a chain wins; a hop without one keeps the earlier.
  assert.deepEqual(resolveVersionRedirect(withFragment, "/x"), {
    kind: "route",
    route: "z",
    fragment: "b.1_c",
    status: 308,
  });
  assert.deepEqual(resolveVersionRedirect(withFragment, "/w"), {
    kind: "route",
    route: "z",
    status: 308,
  });
});

test("a fragment is refused on a wildcard, the root, an empty or odd fragment, and a second one", () => {
  for (const [source, destination] of [
    ["a/*", "b/*#x"],
    ["a/*", "b#x/*"],
    ["a/*", "/#x"],
    ["a", "#x"],
    ["a", "b#"],
    ["a", "b#x#y"],
    ["a", "b#x y"],
    ["a", "b#x%20y"],
    ["a", "b#x?y"],
  ]) {
    assert.throws(
      () => parseVersionRedirectsFile(JSON.stringify([{ source, destination }])),
      /redirects:/,
      `${source} -> ${destination}`,
    );
  }
  assert.deepEqual(
    parseVersionRedirectsFile(JSON.stringify([{ source: "/docs/a", destination: "/docs/b#c" }])),
    [rule("a", "b#c")],
  );
});

test("an external destination under the router's own base paths is refused", () => {
  for (const url of [
    "https://coder.com/docs",
    "https://coder.com/docs/admin",
    "https://coder.com/beta-docs",
    "https://coder.com/beta-docs/v2.38/admin",
    "https://coder.com/Docs/admin",
  ]) {
    assert.equal(isAllowedExternalRedirect(url), false, url);
    assert.throws(
      () => parseVersionRedirectsFile(JSON.stringify([{ source: "a", destination: url }])),
      /redirects:/,
      url,
    );
  }
});

test("other coder.com and github.com destinations, including look-alike prefixes, stay allowed", () => {
  for (const url of [
    "https://coder.com/pricing",
    "https://coder.com/docs-archive/a",
    "https://coder.com/documentation",
    "https://github.com/coder/coder/blob/main/CONTRIBUTING.md",
  ]) {
    assert.equal(isAllowedExternalRedirect(url), true, url);
  }
});
