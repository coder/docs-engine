import assert from "node:assert/strict";
import { test } from "node:test";
import {
  PAIRS,
  applyAllowlist,
  checkCodeTokens,
  checkPairs,
  contrastRatio,
  exitCode,
  formatResult,
  loadAllowlist,
  loadThemeCss,
  parseArgs,
  parseCodeOverrides,
  parseColor,
  parsePalettes,
  parseThemeTokens,
  resultId,
  runContrastCheck,
  themeTokenColors,
} from "./contrast.mjs";

const themeCss = await loadThemeCss();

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

test("parseThemeTokens merges every block for a mode and reads the state pill tokens", () => {
  const css = `:root { --color-fd-foreground: #000; }
.dark { --color-fd-foreground: #fff; }
:root { --docs-state-sky-bg: #e0f2fe; --docs-state-sky-fg: #075985; }
.dark { --docs-state-sky-bg: #0c4a6e; --docs-state-sky-fg: #bae6fd; }`;
  assert.deepEqual(parseThemeTokens(css), {
    light: { foreground: "#000", "state-sky-bg": "#e0f2fe", "state-sky-fg": "#075985" },
    dark: { foreground: "#fff", "state-sky-bg": "#0c4a6e", "state-sky-fg": "#bae6fd" },
  });
});

test("every state pill tone is a checked pair", () => {
  const tones = Object.keys(parseThemeTokens(themeCss).light)
    .filter((k) => k.startsWith("state-") && k.endsWith("-fg"))
    .map((k) => k.slice("state-".length, -"-fg".length));
  assert.ok(tones.length > 0);
  for (const tone of tones)
    assert.ok(
      PAIRS.some((p) => p.fg === `state-${tone}-fg` && p.bg === `state-${tone}-bg`),
      `no pair for the ${tone} state pill`,
    );
});

test("parsePalettes layers the forced More overrides over each mode's standard tokens", () => {
  const css = `:root { --color-fd-foreground: #000; --color-fd-muted-foreground: #777; }
.dark { --color-fd-foreground: #fff; --color-fd-muted-foreground: #999; }
@media (prefers-contrast: more) {
  :root:not([data-contrast="standard"]) { --color-fd-muted-foreground: #111; }
}
:root[data-contrast="more"]:not(.dark) { --color-fd-muted-foreground: #333; }
:root[data-contrast="more"].dark { --color-fd-muted-foreground: #ddd; }`;
  assert.deepEqual(parsePalettes(css), {
    standard: {
      light: { foreground: "#000", "muted-foreground": "#777" },
      dark: { foreground: "#fff", "muted-foreground": "#999" },
    },
    more: {
      light: { foreground: "#000", "muted-foreground": "#333" },
      dark: { foreground: "#fff", "muted-foreground": "#ddd" },
    },
  });
});

test("parseCodeOverrides maps each forced More code color to its replacement", () => {
  const css = `@media (prefers-contrast: more) {
  :root:not([data-contrast="standard"]) [style*="--shiki-light:#66707B" i] { --shiki-light: #000 !important; }
}
:root[data-contrast="more"] :is([style*="--shiki-light:#66707B" i], [style*="--shiki-light: #66707B" i]) {
  --shiki-light: #3f4750 !important;
}
:root[data-contrast="more"] :is([style*="--shiki-dark:#8B949E" i], [style*="--shiki-dark: #8B949E" i]) { --shiki-dark: #BDC4CC !important; }
.shiki [style*="--shiki-dark:#FF7B72" i] { --shiki-dark: #fff !important; }`;
  assert.deepEqual(parseCodeOverrides(css), {
    light: { "#66707b": "#3f4750" },
    dark: { "#8b949e": "#bdc4cc" },
  });
});

test("parseCodeOverrides throws unless an override covers both spellings of one color", () => {
  const rule = (a, b) =>
    `:root[data-contrast="more"] :is([style*="--shiki-light:${a}" i], [style*="--shiki-light: ${b}" i]) { --shiki-light: #3f4750 !important; }`;
  assert.throws(() => parseCodeOverrides(rule("#66707b", "#66707c")), /both its spaced/);
  assert.throws(
    () =>
      parseCodeOverrides(
        `:root[data-contrast="more"] [style*="--shiki-light:#66707b" i] { --shiki-light: #3f4750 !important; }`,
      ),
    /both its spaced/,
  );
  assert.doesNotThrow(() => parseCodeOverrides(rule("#66707b", "#66707B")));
});

test("parsePalettes applies a plain More block to both modes, under the mode-scoped blocks", () => {
  const css = `:root { --color-fd-ring: #00f; --color-fd-primary: #00f; }
.dark { --color-fd-ring: #9cf; --color-fd-primary: #9cf; }
:root[data-contrast="more"] { --color-fd-ring: hsl(0 0% 90%); --color-fd-primary: #111; }
@media (prefers-contrast: more) {
  :root:not([data-contrast="standard"]) { --color-fd-ring: hsl(0 0% 90%); }
}
:root[data-contrast="more"].dark { --color-fd-primary: #eee; }`;
  const { more } = parsePalettes(css);
  assert.deepEqual(more.light, { ring: "hsl(0 0% 90%)", primary: "#111" });
  assert.deepEqual(more.dark, { ring: "hsl(0 0% 90%)", primary: "#eee" });
});

test("a plain More block that drops the ring under 3:1 fails the check", () => {
  const css = `${themeCss}\n:root[data-contrast="more"] { --color-fd-ring: hsl(0 0% 90%); }`;
  const ring = checkPairs(parsePalettes(css).more, PAIRS, "more").find(
    (r) => r.mode === "light" && r.name === "focus ring",
  );
  assert.equal(ring.aaaPass, false);
});

test("parsePalettes throws on a More rule that sets tokens under a selector it can't place", () => {
  const css = `:root { --color-fd-ring: #00f; }
.dark { --color-fd-ring: #9cf; }
:root[data-contrast="more"] body { --color-fd-ring: #eee; }`;
  assert.throws(() => parsePalettes(css), /sets theme tokens/);
});

test("checkCodeTokens measures a More override's replacement, not the theme color", () => {
  const theme = {
    colors: {},
    tokenColors: [{ scope: "comment", settings: { foreground: "#999" } }],
  };
  const [r] = checkCodeTokens(
    { light: { card: "#fff", secondary: "#fff" } },
    { light: theme },
    { light: { "#999": "#333" } },
  );
  assert.equal(r.fg, "#333");
  assert.equal(r.aaaPass, true);
});

test("applyAllowlist holds the More palette to AAA and the standard palette to AA", () => {
  const results = [
    { palette: "standard", mode: "light", name: "muted text", pass: true, aaaPass: false },
    { palette: "more", mode: "light", name: "muted text", pass: true, aaaPass: false },
    { palette: "more", mode: "dark", name: "link", pass: true, aaaPass: true },
  ];
  const { failures } = applyAllowlist(results, []);
  assert.deepEqual(failures.map(resultId), ["contrast more light muted text"]);
});

test("the shipped More palette meets WCAG AAA on every pair and code token", async () => {
  const more = (await runContrastCheck()).filter((r) => r.palette === "more");
  assert.ok(more.length > 0, "no More-palette results");
  assert.deepEqual(
    more.filter((r) => !r.aaaPass).map((r) => `${resultId(r)} ${r.ratio.toFixed(2)} < ${r.aaaMin}`),
    [],
  );
});

test("every pair names tokens the theme defines in both modes", () => {
  const tokens = parseThemeTokens(themeCss);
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
    { name: "body text", fg: "foreground", bg: "background", kind: "text" },
    { name: "focus ring", fg: "ring", bg: "background", kind: "ui" },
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

test("every allowlist entry names the pull request or tracked fix that removes it", async () => {
  for (const entry of await loadAllowlist())
    assert.match(entry, /^(pr-\d+ (contrast|axe)|tracked-[a-z0-9-]+ axe) /);
});

test("the shipped theme meets WCAG AA on every critical pair not yet allowlisted", async () => {
  const { failures } = applyAllowlist(await runContrastCheck(), await loadAllowlist());
  assert.deepEqual(
    failures.map((r) => `${resultId(r)} ${r.ratio.toFixed(2)} < ${r.min}`),
    [],
  );
});

test("checkPairs gives every pair an AA and an AAA verdict", () => {
  const tokens = { light: { a: "#000", b: "#fff", muted: "#767676", ring: "#949494" } };
  const pairs = [
    { name: "strong text", fg: "a", bg: "b", kind: "text" },
    { name: "muted text", fg: "muted", bg: "b", kind: "text" },
    { name: "muted heading", fg: "muted", bg: "b", kind: "large" },
    { name: "focus ring", fg: "ring", bg: "b", kind: "ui" },
  ];
  const verdicts = checkPairs(tokens, pairs).map((r) => [
    r.name,
    r.min,
    r.pass,
    r.aaaMin,
    r.aaaPass,
  ]);
  assert.deepEqual(verdicts, [
    ["strong text", 4.5, true, 7, true],
    ["muted text", 4.5, true, 7, false],
    ["muted heading", 3, true, 4.5, true],
    ["focus ring", 3, true, 3, true],
  ]);
});

test("checkCodeTokens holds code to the AAA normal-text minimum too", () => {
  const [r] = checkCodeTokens(
    { light: { card: "#fff", secondary: "#fff" } },
    { light: { colors: {}, tokenColors: [{ scope: "c", settings: { foreground: "#767676" } }] } },
  );
  assert.deepEqual([r.min, r.pass, r.aaaMin, r.aaaPass], [4.5, true, 7, false]);
});

test("parseArgs defaults to an enforced AA check and accepts an AAA report", () => {
  assert.deepEqual(parseArgs([]), { level: "aa", enforce: true });
  assert.deepEqual(parseArgs(["--level", "aaa"]), { level: "aaa", enforce: false });
  assert.deepEqual(parseArgs(["--level=aaa", "--enforce"]), { level: "aaa", enforce: true });
  assert.deepEqual(parseArgs(["--level", "AA"]), { level: "aa", enforce: true });
  assert.throws(() => parseArgs(["--level", "a"]), /--level must be aa or aaa/);
  assert.throws(() => parseArgs(["--strict"]), /Unknown argument/);
});

test("formatResult prints both ratios' verdicts on one line", () => {
  const r = {
    mode: "light",
    name: "muted text",
    fg: "#767676",
    bg: "#fff",
    ratio: 4.54,
    min: 4.5,
    pass: true,
    aaaMin: 7,
    aaaPass: false,
  };
  assert.equal(
    formatResult(r, { level: "aa", known: false }),
    "ok    light       4.54:1  AA pass (4.5)  AAA fail (7)  muted text [#767676 on #fff]",
  );
  assert.equal(
    formatResult(r, { level: "aaa", known: false }),
    "FAIL  light       4.54:1  AA pass (4.5)  AAA fail (7)  muted text [#767676 on #fff]",
  );
  assert.match(
    formatResult({ ...r, pass: false }, { level: "aa", known: true }),
    /^known .* AA known/,
  );
  assert.match(formatResult({ ...r, pass: false }, { level: "aaa", known: true }), /^FAIL /);
  assert.equal(
    formatResult({ ...r, palette: "more" }, { level: "aa", known: false }),
    "FAIL  more light  4.54:1  AA pass (4.5)  AAA fail (7)  muted text [#767676 on #fff]",
  );
});

test("exitCode fails AA by default and AAA only when enforced", () => {
  const aaaOnly = [{ pass: true, aaaPass: false }];
  assert.equal(exitCode({ newFailures: 1, results: aaaOnly }, { level: "aa", enforce: true }), 1);
  assert.equal(exitCode({ newFailures: 0, results: aaaOnly }, { level: "aa", enforce: true }), 0);
  assert.equal(exitCode({ newFailures: 0, results: aaaOnly }, { level: "aaa", enforce: false }), 0);
  assert.equal(exitCode({ newFailures: 1, results: aaaOnly }, { level: "aaa", enforce: false }), 0);
  assert.equal(exitCode({ newFailures: 0, results: aaaOnly }, { level: "aaa", enforce: true }), 1);
  assert.equal(
    exitCode(
      { newFailures: 0, results: [{ pass: true, aaaPass: true }] },
      { level: "aaa", enforce: true },
    ),
    0,
  );
});
