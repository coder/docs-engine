import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import postcss from "postcss";
import {
  applyAllowlist,
  loadAllowlist,
  loadShikiTheme,
  loadThemeCss,
  parseCodeOverrides,
  parseColor,
  cvSelector,
  parseColorVisionPalettes,
  parsePalettes,
  resultId,
  runContrastCheck,
} from "./contrast.mjs";
import { RED_GREEN, TRITAN, deltaE2000, simulate, simulatedDistance } from "./cvd.mjs";

const MIN_DISTANCE = 10;
const CALLOUTS = ["info", "success", "idea", "warning", "error"];
const TONES = ["purple", "sky", "orange", "red", "teal"];
const CV = cvSelector("protan-deuter");
const TR = cvSelector("tritan");

const css = await loadThemeCss();
const { standard, more } = parsePalettes(css);
const vision = parseColorVisionPalettes(css);
const tritan = parseColorVisionPalettes(css, TR);

function pairs(names) {
  return names.flatMap((a, i) => names.slice(i + 1).map((b) => [a, b]));
}

test("simulation leaves greys alone and pulls red and green together", () => {
  const grey = simulate([128, 128, 128], "deuteranopia");
  for (const c of grey) assert.ok(Math.abs(c - 128) < 1, `grey stays grey: ${grey}`);
  const red = [200, 30, 30];
  const green = [30, 140, 60];
  assert.ok(deltaE2000(red, green) > 50);
  assert.ok(simulatedDistance(red, green) < 20);
  assert.throws(() => simulate(red, "achromatopsia"), /Unknown/);
});

test("CIEDE2000 is zero for one color and about 100 between black and white", () => {
  assert.equal(deltaE2000([10, 20, 30], [10, 20, 30]), 0);
  const d = deltaE2000([0, 0, 0], [255, 255, 255]);
  assert.ok(d > 99 && d < 101, String(d));
});

for (const mode of ["light", "dark"]) {
  test(`every ${mode} callout color is ${MIN_DISTANCE} CIEDE2000 from every other under protanopia and deuteranopia`, () => {
    for (const [a, b] of pairs(CALLOUTS)) {
      const d = simulatedDistance(
        parseColor(vision.standard[mode][a]),
        parseColor(vision.standard[mode][b]),
      );
      assert.ok(d >= MIN_DISTANCE, `${mode} ${a} vs ${b}: ${d.toFixed(1)}`);
    }
  });

  test(`every ${mode} state pill background is ${MIN_DISTANCE} CIEDE2000 from every other under protanopia and deuteranopia`, () => {
    for (const [a, b] of pairs(TONES)) {
      const d = simulatedDistance(
        parseColor(vision.standard[mode][`state-${a}-bg`]),
        parseColor(vision.standard[mode][`state-${b}-bg`]),
      );
      assert.ok(d >= MIN_DISTANCE, `${mode} ${a} vs ${b} pill: ${d.toFixed(1)}`);
    }
  });

  test(`More contrast keeps the ${mode} color-vision callouts and pills`, () => {
    for (const token of [...CALLOUTS, ...TONES.flatMap((t) => [`state-${t}-bg`, `state-${t}-fg`])])
      assert.equal(vision.more[mode][token], vision.standard[mode][token], token);
  });
}

test("the color-vision palette changes callouts and pills and nothing else", () => {
  for (const mode of ["light", "dark"]) {
    const changed = Object.keys(vision.standard[mode]).filter(
      (k) => vision.standard[mode][k] !== standard[mode][k],
    );
    assert.deepEqual(
      changed.filter((k) => !CALLOUTS.includes(k) && !k.startsWith("state-")),
      [],
      `${mode} overrides only callout and pill tokens`,
    );
    assert.ok(changed.length >= CALLOUTS.length + TONES.length * 2, mode);
  }
});

test("the color-vision More palette starts from the More palette", () => {
  for (const mode of ["light", "dark"])
    assert.equal(
      vision.more[mode]["muted-foreground"],
      more[mode]["muted-foreground"],
      `${mode} keeps the More muted text`,
    );
});

test("color-vision layers apply plain, then mode-scoped, over a base palette", () => {
  const sheet = `:root { --color-fd-success: #111; --color-fd-error: #111; }
.dark { --color-fd-success: #eee; --color-fd-error: #eee; }
${CV} { --color-fd-success: #00f; --color-fd-error: #00f; }
${CV}:not(.dark) { --color-fd-error: #01f; }
${CV}.dark { --color-fd-error: #99f; }`;
  const { standard: s } = parseColorVisionPalettes(sheet);
  assert.deepEqual(s.light, { success: "#00f", error: "#01f" });
  assert.deepEqual(s.dark, { success: "#00f", error: "#99f" });
});

test("a color-vision rule that sets tokens under a selector the check can't place throws", () => {
  const sheet = `:root { --color-fd-success: #111; }\n.dark { --color-fd-success: #eee; }\n${CV} .x { --color-fd-success: #00f; }`;
  assert.throws(() => parseColorVisionPalettes(sheet), /sets theme tokens/);
});

test("every theme-token and code-color rule in color-vision.css is scoped to the color-vision attribute", () => {
  let checked = 0;
  const own = postcss.parse(
    readFileSync(new URL("../src/color-vision.css", import.meta.url), "utf8"),
  );
  own.walkRules((rule) => {
    const setsColour = rule.nodes.some(
      (n) => n.type === "decl" && /^--(color-fd-|docs-state-|shiki-)/.test(n.prop),
    );
    if (!setsColour) return;
    assert.ok(
      rule.selectors.every((s) => {
        const sel = s.replace(/\s+/g, " ");
        return sel.startsWith(CV) || sel.startsWith(TR);
      }),
      rule.selector,
    );
    checked++;
  });
  assert.ok(checked > 0);
});

test("color-vision rules out-rank the More contrast pill rules by specificity, not source order", () => {
  assert.match(CV, /^html:root/);
});

for (const mode of ["light", "dark"]) {
  test(`${mode} diff additions and deletions in code stay ${MIN_DISTANCE} apart under protanopia and deuteranopia`, async () => {
    const theme = await loadShikiTheme(mode);
    const scoped = (scope) =>
      theme.tokenColors.find((t) => [].concat(t.scope).includes(scope)).settings.foreground;
    const overrides = parseCodeOverrides(css, CV)[mode];
    const shown = (color) => overrides[color.toLowerCase()] ?? color;
    const inserted = shown(scoped("markup.inserted"));
    const deleted = shown(scoped("markup.deleted"));
    assert.notEqual(inserted.toLowerCase(), scoped("markup.inserted").toLowerCase());
    const d = simulatedDistance(parseColor(inserted), parseColor(deleted));
    assert.ok(
      d >= MIN_DISTANCE,
      `${mode} inserted ${inserted} vs deleted ${deleted}: ${d.toFixed(1)}`,
    );
    const keyword = shown(scoped("keyword"));
    const tag = shown(scoped("entity.name.tag"));
    const k = simulatedDistance(parseColor(keyword), parseColor(tag));
    assert.ok(k >= MIN_DISTANCE, `${mode} keyword ${keyword} vs tag ${tag}: ${k.toFixed(1)}`);
  });
}

test("the color-vision palettes meet AA, and AAA with More contrast, on every pair and code token", async () => {
  const results = (await runContrastCheck()).filter(
    (r) => r.palette !== "standard" && r.palette !== "more",
  );
  for (const palette of ["color-vision", "color-vision-more", "tritan", "tritan-more"])
    assert.ok(
      results.some((r) => r.palette === palette),
      palette,
    );
  const { failures } = applyAllowlist(results, await loadAllowlist());
  assert.deepEqual(
    failures.map((r) => `${resultId(r)} ${r.ratio.toFixed(2)} < ${r.min}`),
    [],
  );
});

for (const mode of ["light", "dark"]) {
  test(`every ${mode} tritan callout color is ${MIN_DISTANCE} CIEDE2000 from every other under tritanopia`, () => {
    for (const [a, b] of pairs(CALLOUTS)) {
      const d = simulatedDistance(
        parseColor(tritan.standard[mode][a]),
        parseColor(tritan.standard[mode][b]),
        TRITAN,
      );
      assert.ok(d >= MIN_DISTANCE, `${mode} ${a} vs ${b}: ${d.toFixed(1)}`);
    }
  });

  test(`every ${mode} tritan state pill background is ${MIN_DISTANCE} CIEDE2000 from every other under tritanopia`, () => {
    for (const [a, b] of pairs(TONES)) {
      const d = simulatedDistance(
        parseColor(tritan.standard[mode][`state-${a}-bg`]),
        parseColor(tritan.standard[mode][`state-${b}-bg`]),
        TRITAN,
      );
      assert.ok(d >= MIN_DISTANCE, `${mode} ${a} vs ${b} pill: ${d.toFixed(1)}`);
    }
  });

  test(`${mode} diff additions and deletions stay ${MIN_DISTANCE} apart under tritanopia`, async () => {
    const theme = await loadShikiTheme(mode);
    const scoped = (scope) =>
      theme.tokenColors.find((t) => [].concat(t.scope).includes(scope)).settings.foreground;
    const overrides = parseCodeOverrides(css, TR)[mode];
    const shown = (color) => overrides[color.toLowerCase()] ?? color;
    const d = simulatedDistance(
      parseColor(shown(scoped("markup.inserted"))),
      parseColor(shown(scoped("markup.deleted"))),
      TRITAN,
    );
    assert.ok(d >= MIN_DISTANCE, `${mode} inserted vs deleted: ${d.toFixed(1)}`);
  });

  test(`More contrast keeps the ${mode} tritan callouts and pills`, () => {
    for (const token of [...CALLOUTS, ...TONES.flatMap((t) => [`state-${t}-bg`, `state-${t}-fg`])])
      assert.equal(tritan.more[mode][token], tritan.standard[mode][token], token);
  });
}

test("the tritan palette changes callouts and pills and nothing else", () => {
  for (const mode of ["light", "dark"]) {
    const changed = Object.keys(tritan.standard[mode]).filter(
      (k) => tritan.standard[mode][k] !== standard[mode][k],
    );
    assert.deepEqual(
      changed.filter((k) => !CALLOUTS.includes(k) && !k.startsWith("state-")),
      [],
    );
    assert.ok(changed.length >= CALLOUTS.length + TONES.length * 2, mode);
  }
});

test("a tritan rule that sets tokens under a selector the check can't place throws", () => {
  const sheet = `:root { --color-fd-success: #111; }\n.dark { --color-fd-success: #eee; }\n${TR} .x { --color-fd-success: #00f; }`;
  assert.throws(() => parseColorVisionPalettes(sheet, TR), /sets theme tokens/);
});

test("the protan-deuter and tritan selectors never match each other's rules", () => {
  const sheet = `:root { --color-fd-success: #111; }\n.dark { --color-fd-success: #eee; }\n${CV} { --color-fd-success: #00f; }`;
  assert.equal(parseColorVisionPalettes(sheet, TR).standard.light.success, "#111");
  assert.equal(RED_GREEN.length, 2);
});
