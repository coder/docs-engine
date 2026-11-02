import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  DEFAULT_MOBILE_PAGES,
  DEFAULT_PAGES,
  COLOR_VISION_PAGES,
  MORE_MODES,
  VISION_MODES,
  VISION_MORE_MODES,
  VISION_TRITAN_MODES,
  VISION_TRITAN_MORE_MODES,
  SEARCH_LABEL,
  SEARCH_PAGE,
  SEARCH_QUERY,
  SETTINGS_LABEL,
  WCAG_TAGS,
  applyAllowlist,
  axeOptions,
  colorSchemeOf,
  colorVisionOf,
  contrastOf,
  idOf,
  parseArgs,
  resolveStaticFile,
  splitBestPractice,
} from "./a11y-axe-helpers.mjs";

test("parseArgs reads the flags and defaults the page list", () => {
  assert.deepEqual(parseArgs([]).pages, DEFAULT_PAGES);
  const options = parseArgs(["--out", "o", "--pages", "/a,/b", "--chromium", "c", "--axe", "x"]);
  assert.deepEqual(options, { out: "o", pages: ["/a", "/b"], chromium: "c", axe: "x" });
  assert.throws(() => parseArgs(["--bogus"]), /Unknown flag/);
  assert.throws(() => parseArgs(["--out"]), /needs a value/);
});

test("resolveStaticFile maps export URLs to files and refuses to leave the root", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "a11y-"));
  await mkdir(path.join(root, "admin", "users"), { recursive: true });
  await writeFile(path.join(root, "index.html"), "");
  await writeFile(path.join(root, "admin", "users", "index.html"), "");
  await writeFile(path.join(root, "404.html"), "");
  assert.equal(await resolveStaticFile(root, "/"), path.join(root, "index.html"));
  assert.equal(
    await resolveStaticFile(root, "/admin/users?x=1"),
    path.join(root, "admin", "users", "index.html"),
  );
  assert.equal(await resolveStaticFile(root, "/404"), path.join(root, "404.html"));
  assert.equal(await resolveStaticFile(root, "/missing"), undefined);
  assert.equal(await resolveStaticFile(root, "/../etc/passwd"), undefined);
});

test("resolveStaticFile refuses encoded, sibling and malformed escapes", async () => {
  const parent = await mkdtemp(path.join(tmpdir(), "a11y-"));
  const root = path.join(parent, "out");
  await mkdir(root);
  await writeFile(path.join(parent, "secret.html"), "");
  await writeFile(path.join(parent, "out-evil.html"), "");
  assert.equal(await resolveStaticFile(root, "/%2e%2e/secret"), undefined);
  assert.equal(await resolveStaticFile(root, "/..%2fsecret"), undefined);
  assert.equal(await resolveStaticFile(root, "/..%5csecret"), undefined);
  assert.equal(await resolveStaticFile(root, "/../out-evil"), undefined);
  assert.equal(await resolveStaticFile(`${root}${path.sep}`, "/..%2fout-evil"), undefined);
  assert.equal(await resolveStaticFile(root, "/%E0%A4%A"), undefined);
});

test("applyAllowlist passes only named rule and page pairs and reports stale ones", () => {
  const violations = [
    { mode: "light", page: "/", rule: "target-size" },
    { mode: "dark", page: "/", rule: "color-contrast" },
  ];
  const { failures, allowed, stale } = applyAllowlist(
    violations,
    [
      "pr-1 axe light / target-size",
      "pr-2 axe dark / region",
      "pr-3 axe dark /elsewhere region",
      "pr-4 contrast light link",
    ],
    ["/"],
  );
  assert.deepEqual(failures.map(idOf), ["axe dark / color-contrast"]);
  assert.deepEqual(allowed.map(idOf), ["axe light / target-size"]);
  assert.deepEqual(stale, ["pr-2 axe dark / region"]);
});

test("the default scan covers WCAG 2.2 A and a mobile subset of the default pages", () => {
  assert.ok(WCAG_TAGS.includes("wcag22a"));
  assert.ok(DEFAULT_MOBILE_PAGES.length > 0);
  for (const page of DEFAULT_MOBILE_PAGES) assert.ok(DEFAULT_PAGES.includes(page), page);
  assert.equal(parseArgs([]).mobilePages, undefined);
  assert.deepEqual(parseArgs(["--mobile-pages", "/a,/b"]).mobilePages, ["/a", "/b"]);
  assert.deepEqual(parseArgs(["--mobile-pages", ""]).mobilePages, []);
  assert.equal(colorSchemeOf("mobile-dark"), "dark");
  assert.equal(colorSchemeOf("light"), "light");
});

test("splitBestPractice keeps any rule with a WCAG tag as a failure candidate", () => {
  const { wcag, bestPractice } = splitBestPractice([
    { rule: "region", tags: ["cat.keyboard", "best-practice"] },
    { rule: "color-contrast", tags: ["cat.color", "wcag2aa", "wcag143"] },
    { rule: "target-size", tags: ["wcag22aa", "best-practice"] },
  ]);
  assert.deepEqual(
    wcag.map((v) => v.rule),
    ["color-contrast", "target-size"],
  );
  assert.deepEqual(
    bestPractice.map((v) => v.rule),
    ["region"],
  );
});

test("splitBestPractice fails on landmark-unique, a best-practice rule the pass enforces", () => {
  const { wcag, bestPractice } = splitBestPractice([
    { rule: "landmark-unique", tags: ["cat.semantics", "best-practice"] },
    { rule: "empty-table-header", tags: ["cat.name-role-value", "best-practice"] },
  ]);
  assert.deepEqual(
    wcag.map((v) => v.rule),
    ["landmark-unique"],
  );
  assert.deepEqual(
    bestPractice.map((v) => v.rule),
    ["empty-table-header"],
  );
});

test("applyAllowlist accepts tracked entries, rejects ownerless ones, and checks mobile entries against the mobile pages", () => {
  const violations = [
    { mode: "light", page: "/tabs", rule: "aria-valid-attr-value" },
    { mode: "mobile-light", page: "/", rule: "scrollable-region-focusable" },
    { mode: "dark", page: "/tabs", rule: "aria-valid-attr-value" },
  ];
  const { failures, allowed, stale } = applyAllowlist(
    violations,
    [
      "tracked-tabs axe light /tabs aria-valid-attr-value",
      "pr-5 axe mobile-light / scrollable-region-focusable",
      "pr-6 axe mobile-dark / region",
      "pr-7 axe mobile-dark /tabs region",
      "tracked-gone axe dark /tabs region",
      "axe dark /tabs aria-valid-attr-value",
    ],
    ["/", "/tabs"],
    ["/"],
  );
  assert.deepEqual(failures.map(idOf), ["axe dark /tabs aria-valid-attr-value"]);
  assert.equal(allowed.length, 2);
  assert.deepEqual(stale, ["pr-6 axe mobile-dark / region", "tracked-gone axe dark /tabs region"]);
});

test("the search dialog scan names a default page and gets its own allowlist label", () => {
  assert.ok(DEFAULT_PAGES.includes(SEARCH_PAGE));
  assert.notEqual(SEARCH_LABEL, SEARCH_PAGE);
  assert.ok(SEARCH_QUERY.length > 0);
  const { failures } = applyAllowlist(
    [{ mode: "light", page: SEARCH_LABEL, rule: "color-contrast" }],
    [`tracked-x axe light ${SEARCH_PAGE} color-contrast`],
    DEFAULT_PAGES,
  );
  assert.equal(failures.length, 1);
});

test("More contrast modes scan both color schemes with the AAA contrast rule enabled", () => {
  assert.deepEqual(MORE_MODES, ["more-light", "more-dark"]);
  assert.deepEqual(MORE_MODES.map(colorSchemeOf), ["light", "dark"]);
  assert.deepEqual(MORE_MODES.map(contrastOf), ["more", "more"]);
  assert.equal(contrastOf("light"), undefined);
  assert.equal(contrastOf("mobile-dark"), undefined);
  assert.deepEqual(axeOptions("more-dark").rules, { "color-contrast-enhanced": { enabled: true } });
  assert.equal(axeOptions("dark").rules, undefined);
  assert.deepEqual(axeOptions("light").runOnly, axeOptions("more-light").runOnly);
});

test("color vision modes scan both color schemes, standard and More, on the pages that carry color", () => {
  assert.deepEqual(VISION_MODES, ["vision-light", "vision-dark"]);
  assert.deepEqual(VISION_MORE_MODES, ["vision-more-light", "vision-more-dark"]);
  for (const mode of [...VISION_MODES, ...VISION_MORE_MODES])
    assert.equal(colorVisionOf(mode), "protan-deuter", mode);
  assert.deepEqual([...VISION_MODES, ...VISION_MORE_MODES].map(colorSchemeOf), [
    "light",
    "dark",
    "light",
    "dark",
  ]);
  assert.deepEqual(VISION_MORE_MODES.map(contrastOf), ["more", "more"]);
  assert.equal(contrastOf("vision-light"), undefined);
  assert.equal(colorVisionOf("more-dark"), undefined);
  assert.equal(colorVisionOf("light"), undefined);
  assert.deepEqual(axeOptions("vision-more-dark").rules, {
    "color-contrast-enhanced": { enabled: true },
  });
  assert.equal(axeOptions("vision-dark").rules, undefined);
  for (const page of COLOR_VISION_PAGES) assert.ok(DEFAULT_PAGES.includes(page), page);
  for (const page of [
    "/authoring/callouts",
    "/authoring/states",
    "/authoring/code",
    "/authoring/tables",
  ])
    assert.ok(
      COLOR_VISION_PAGES.includes(page),
      `${page} carries callouts, pills, a diff or ✅/❌`,
    );
});

test("tritan modes scan both color schemes, standard and More", () => {
  assert.deepEqual(VISION_TRITAN_MODES, ["vision-tritan-light", "vision-tritan-dark"]);
  assert.deepEqual(VISION_TRITAN_MORE_MODES, [
    "vision-tritan-more-light",
    "vision-tritan-more-dark",
  ]);
  const all = [...VISION_TRITAN_MODES, ...VISION_TRITAN_MORE_MODES];
  for (const mode of all) assert.equal(colorVisionOf(mode), "tritan", mode);
  assert.deepEqual(all.map(colorSchemeOf), ["light", "dark", "light", "dark"]);
  assert.deepEqual(all.map(contrastOf), [undefined, undefined, "more", "more"]);
  assert.equal(colorVisionOf("vision-dark"), "protan-deuter");
  assert.deepEqual(axeOptions("vision-tritan-more-dark").rules, {
    "color-contrast-enhanced": { enabled: true },
  });
  assert.equal(axeOptions("vision-tritan-dark").rules, undefined);
});

test("splitBestPractice fails the AAA contrast rule", () => {
  const { wcag } = splitBestPractice([
    { rule: "color-contrast-enhanced", tags: ["cat.color", "wcag2aaa", "wcag146"] },
  ]);
  assert.deepEqual(
    wcag.map((v) => v.rule),
    ["color-contrast-enhanced"],
  );
});

test("the display settings scan gets its own label and More entries are checked against the desktop pages", () => {
  assert.notEqual(SETTINGS_LABEL, SEARCH_LABEL);
  assert.ok(SETTINGS_LABEL.startsWith(SEARCH_PAGE));
  const { stale } = applyAllowlist(
    [],
    ["tracked-x axe more-dark /tabs color-contrast-enhanced"],
    ["/tabs"],
    ["/"],
  );
  assert.deepEqual(stale, ["tracked-x axe more-dark /tabs color-contrast-enhanced"]);
});
