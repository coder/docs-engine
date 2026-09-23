import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import {
  PAIRS,
  applyAllowlist,
  checkCodeTokens,
  checkPairs,
  contrastRatio,
  loadAllowlist,
  parseColor,
  parseThemeTokens,
  resultId,
  runContrastCheck,
  themeTokenColors,
} from "./contrast.mjs";

const brandCss = await readFile(new URL("../src/brand.css", import.meta.url), "utf8");

test("parseColor reads hex and space-separated hsl", () => {
  assert.deepEqual(parseColor("#fff"), [255, 255, 255]);
  assert.deepEqual(parseColor("#6a737d"), [106, 115, 125]);
  assert.deepEqual(parseColor("hsl(0 0% 100%)"), [255, 255, 255]);
  assert.deepEqual(parseColor("hsl(0 100% 50%)"), [255, 0, 0]);
  assert.deepEqual(parseColor("hsl(240 10% 4%)"), [9, 9, 11]);
  assert.throws(() => parseColor("rebeccapurple"), /Unsupported color/);
});

test("contrastRatio matches the WCAG reference values", () => {
  assert.equal(contrastRatio([0, 0, 0], [255, 255, 255]), 21);
  assert.equal(contrastRatio([255, 255, 255], [255, 255, 255]), 1);
  assert.equal(Math.round(contrastRatio([118, 118, 118], [255, 255, 255]) * 100) / 100, 4.54);
});

test("parseThemeTokens separates the light and dark blocks", () => {
  const css = `:root { --font-sans: x; --color-fd-foreground: #000; /* c */ --color-fd-background: #fff; }
.dark { --color-fd-foreground: #fff; --color-fd-background: #000; }
.other { --color-fd-foreground: red; }`;
  assert.deepEqual(parseThemeTokens(css), {
    light: { foreground: "#000", background: "#fff" },
    dark: { foreground: "#fff", background: "#000" },
  });
});

test("every pair names tokens the theme defines in both modes", () => {
  const tokens = parseThemeTokens(brandCss);
  for (const pair of PAIRS) {
    for (const mode of ["light", "dark"]) {
      assert.ok(tokens[mode][pair.fg], `${mode} is missing ${pair.fg}`);
      assert.ok(tokens[mode][pair.bg], `${mode} is missing ${pair.bg}`);
    }
  }
});

test("checkPairs flags a pair under its minimum", () => {
  const tokens = {
    light: { foreground: "#777", background: "#fff", ring: "#ddd" },
    dark: { foreground: "#fff", background: "#000", ring: "#888" },
  };
  const pairs = [
    { name: "body text", fg: "foreground", bg: "background", min: 4.5 },
    { name: "focus ring", fg: "ring", bg: "background", min: 3 },
  ];
  const failures = checkPairs(tokens, pairs).filter((r) => !r.pass);
  assert.deepEqual(
    failures.map((r) => `${r.mode} ${r.name}`),
    ["light body text", "light focus ring"],
  );
});

test("themeTokenColors collects distinct foregrounds with their scopes", () => {
  const theme = {
    colors: { "editor.foreground": "#111111" },
    tokenColors: [
      { scope: "comment", settings: { foreground: "#6a737d" } },
      { scope: ["string", "string.quoted"], settings: { foreground: "#032f62" } },
      { scope: "invalid", settings: { foreground: "#b31d28", background: "#ffeef0" } },
      { scope: "markup.bold", settings: { fontStyle: "bold" } },
    ],
  };
  assert.deepEqual(themeTokenColors(theme), [
    { color: "#111111", scopes: ["editor.foreground"] },
    { color: "#6a737d", scopes: ["comment"] },
    { color: "#032f62", scopes: ["string", "string.quoted"] },
  ]);
});

test("checkCodeTokens compares each token color with the code block surface", () => {
  const results = checkCodeTokens(
    { light: { card: "#fff", secondary: "#fff" } },
    {
      light: { colors: {}, tokenColors: [{ scope: "comment", settings: { foreground: "#999" } }] },
    },
  );
  assert.equal(results.length, 1);
  assert.equal(results[0].pass, false);
  assert.equal(results[0].name, "code #999 on #fff");
});

test("applyAllowlist lets through only the named known failures", () => {
  const results = [
    { mode: "light", name: "code #6a737d on #f4f4f5", pass: false },
    { mode: "dark", name: "link", pass: false },
    { mode: "dark", name: "body text", pass: true },
  ];
  const { failures, allowed, stale } = applyAllowlist(results, [
    "pr-1 contrast light code #6a737d on #f4f4f5",
    "pr-2 contrast dark body text",
    "pr-3 axe light / region",
  ]);
  assert.deepEqual(failures.map(resultId), ["contrast dark link"]);
  assert.deepEqual(allowed.map(resultId), ["contrast light code #6a737d on #f4f4f5"]);
  assert.deepEqual(stale, ["pr-2 contrast dark body text"]);
});

test("every allowlist entry names the pull request that removes it", async () => {
  for (const entry of await loadAllowlist()) assert.match(entry, /^pr-\d+ (contrast|axe) /);
});

test("the shipped theme meets WCAG AA on every critical pair not yet allowlisted", async () => {
  const { failures } = applyAllowlist(await runContrastCheck(), await loadAllowlist());
  assert.deepEqual(
    failures.map((r) => `${resultId(r)} ${r.ratio.toFixed(2)} < ${r.min}`),
    [],
  );
});
