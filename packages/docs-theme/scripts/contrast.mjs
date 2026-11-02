import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import postcss from "postcss";

export const MINIMUMS = {
  text: { aa: 4.5, aaa: 7 },
  large: { aa: 3, aaa: 4.5 },
  // AAA adds no stricter non-text criterion, so UI stays at 3:1.
  ui: { aa: 3, aaa: 3 },
};

export const PAIRS = [
  { name: "body text", fg: "foreground", bg: "background", kind: "text" },
  { name: "muted text", fg: "muted-foreground", bg: "background", kind: "text" },
  { name: "muted text on muted surface", fg: "muted-foreground", bg: "muted", kind: "text" },
  { name: "muted text on hover row", fg: "muted-foreground", bg: "accent", kind: "text" },
  { name: "link", fg: "primary", bg: "background", kind: "text" },
  { name: "link on card", fg: "primary", bg: "card", kind: "text" },
  { name: "primary button label", fg: "primary-foreground", bg: "primary", kind: "text" },
  { name: "card text", fg: "card-foreground", bg: "card", kind: "text" },
  { name: "popover text", fg: "popover-foreground", bg: "popover", kind: "text" },
  { name: "secondary text", fg: "secondary-foreground", bg: "secondary", kind: "text" },
  { name: "accent text", fg: "accent-foreground", bg: "accent", kind: "text" },
  { name: "search match on selected row", fg: "accent-foreground", bg: "accent", kind: "text" },
  { name: "focus ring", fg: "ring", bg: "background", kind: "ui" },
  { name: "focus ring on card", fg: "ring", bg: "card", kind: "ui" },
  { name: "social icon", fg: "foreground", bg: "muted", kind: "ui" },
  { name: "social icon on hover", fg: "background", bg: "foreground", kind: "ui" },
  ...["info", "success", "idea", "warning", "error"].flatMap((type) => [
    { name: `${type} callout title`, fg: type, bg: "background", kind: "text" },
    // The callout paints a 9% tint of its type color; More contrast draws it on the page instead.
    { name: `${type} callout title on tint`, fg: type, bg: "background", tint: 0.09, kind: "text" },
  ]),
  ...["purple", "sky", "orange", "red", "teal"].map((tone) => ({
    name: `${tone} state pill`,
    fg: `state-${tone}-fg`,
    bg: `state-${tone}-bg`,
    kind: "text",
  })),
];

// Fumadocs paints a code block on bg-fd-card, or bg-fd-secondary inside a tab group.
const CODE_SURFACES = ["card", "secondary"];

export function parseColor(value) {
  const v = value.trim().toLowerCase();
  const hex = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6})([0-9a-f]{2})?$/);
  if (hex) {
    const h = hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join("") : hex[1];
    return [0, 2, 4].map((i) => Number.parseInt(h.slice(i, i + 2), 16));
  }
  const hsl = v.match(/^hsl\(\s*([\d.]+)(?:deg)?\s+([\d.]+)%\s+([\d.]+)%\s*\)$/);
  if (hsl) {
    const [h, s, l] = [Number(hsl[1]), Number(hsl[2]) / 100, Number(hsl[3]) / 100];
    const a = s * Math.min(l, 1 - l);
    const f = (n) => {
      const k = (n + h / 30) % 12;
      return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
    };
    return [f(0), f(8), f(4)];
  }
  throw new Error(`Unsupported color: ${value}`);
}

function linearChannel(c) {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function luminance([r, g, b]) {
  return 0.2126 * linearChannel(r) + 0.7152 * linearChannel(g) + 0.0722 * linearChannel(b);
}

export function contrastRatio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].toSorted((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// color-mix(in srgb, <fg> <amount>, <bg>)
export function tintOver(fg, bg, amount) {
  return fg.map((c, i) => Math.round(c * amount + bg[i] * (1 - amount)));
}

function blockTokens(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const blocks = [...css.matchAll(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`, "g"))];
  if (blocks.length === 0) throw new Error(`No ${selector} block in the theme`);
  const body = blocks
    .map((b) => b[1])
    .join("\n")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  return Object.fromEntries(
    [...body.matchAll(/--(?:color-fd-|docs-(?=state-))([\w-]+)\s*:\s*([^;]+);/g)].map((m) => [
      m[1],
      m[2].trim(),
    ]),
  );
}

export function parseThemeTokens(css) {
  return { light: blockTokens(css, ":root"), dark: blockTokens(css, ".dark") };
}

const MORE = ':root[data-contrast="more"]';

const TOKEN = /^--(?:color-fd-|docs-(?=state-))([\w-]+)$/;

// Cascade order: a plain More block applies to both modes, and the mode-scoped blocks beat it.
const MORE_LAYERS = [
  [MORE, ["light", "dark"]],
  [`${MORE}:not(.dark)`, ["light"]],
  [`${MORE}.dark`, ["dark"]],
];

export const cvSelector = (value) => `html:root[data-color-vision="${value}"]`;
const CV = cvSelector("protan-deuter");
const TRITAN = cvSelector("tritan");

// Same cascade order as More: a plain block applies to both modes, and the mode-scoped blocks beat it.
const cvLayers = (root) => [
  [root, ["light", "dark"]],
  [`${root}:not(.dark)`, ["light"]],
  [`${root}.dark`, ["dark"]],
];

function collectLayers(css, root, layerDefs) {
  const layers = new Map(layerDefs.map(([selector]) => [selector, {}]));
  postcss.parse(css).walkRules((rule) => {
    if (rule.parent.type !== "root" || !rule.selector.startsWith(root)) return;
    const tokens = {};
    rule.walkDecls(TOKEN, (decl) => {
      tokens[decl.prop.match(TOKEN)[1]] = decl.value.trim();
    });
    if (Object.keys(tokens).length === 0) return;
    const layer = layers.get(rule.selector.replace(/\s+/g, " ").trim());
    if (!layer)
      throw new Error(
        `${rule.selector} sets theme tokens, but the contrast check reads only ${[...layers.keys()].join(", ")}`,
      );
    Object.assign(layer, tokens);
  });
  return layers;
}

function applyLayers(base, layerDefs, layers) {
  return (mode) =>
    Object.assign(
      { ...base[mode] },
      ...layerDefs.filter(([, modes]) => modes.includes(mode)).map(([s]) => layers.get(s)),
    );
}

// The More palette is the standard one with the forced More overrides on top; the media twins must match them.
export function parsePalettes(css) {
  const standard = parseThemeTokens(css);
  const more = applyLayers(standard, MORE_LAYERS, collectLayers(css, MORE, MORE_LAYERS));
  return { standard, more: { light: more("light"), dark: more("dark") } };
}

// The color-vision overrides sit on top of both the standard and the More palette.
export function parseColorVisionPalettes(css, root = CV) {
  const { standard, more } = parsePalettes(css);
  const layerDefs = cvLayers(root);
  const layers = collectLayers(css, root, layerDefs);
  const on = (base) => {
    const apply = applyLayers(base, layerDefs, layers);
    return { light: apply("light"), dark: apply("dark") };
  };
  return { standard: on(standard), more: on(more) };
}

// Shiki writes `--shiki-light:#abc` on the server and `--shiki-light: #abc` after client navigation.
export function parseCodeOverrides(css, root = MORE) {
  const overrides = { light: {}, dark: {} };
  postcss.parse(css).walkRules((rule) => {
    if (rule.parent.type !== "root" || !rule.selector.startsWith(root)) return;
    rule.walkDecls(/^--shiki-(light|dark)$/, (decl) => {
      const mode = decl.prop.slice("--shiki-".length);
      const found = [
        ...rule.selector.matchAll(new RegExp(`--shiki-${mode}:( ?)(#[0-9a-f]{6})`, "gi")),
      ];
      const colors = new Set(found.map((m) => m[2].toLowerCase()));
      const spellings = new Set(found.map((m) => m[1]));
      if (colors.size !== 1 || spellings.size !== 2)
        throw new Error(
          `${rule.selector} must match one --shiki-${mode} color in both its spaced and unspaced forms`,
        );
      overrides[mode][[...colors][0]] = decl.value.toLowerCase();
    });
  });
  return overrides;
}

function verdicts(ratio, kind) {
  const { aa, aaa } = MINIMUMS[kind];
  return { ratio, min: aa, pass: ratio >= aa, aaaMin: aaa, aaaPass: ratio >= aaa };
}

export const isMorePalette = (palette) => palette?.endsWith("more") ?? false;

export function checkPairs(tokens, pairs, palette = "standard") {
  const drawn = pairs.filter((pair) => !(pair.tint && isMorePalette(palette)));
  return Object.entries(tokens).flatMap(([mode, values]) =>
    drawn.map(({ name, fg, bg, kind, tint }) => {
      const bgColor = tint
        ? tintOver(parseColor(values[fg]), parseColor(values[bg]), tint)
        : parseColor(values[bg]);
      return {
        palette,
        mode,
        name,
        fg: values[fg],
        bg: tint ? `${tint * 100}% ${values[fg]} over ${values[bg]}` : values[bg],
        ...verdicts(contrastRatio(parseColor(values[fg]), bgColor), kind),
      };
    }),
  );
}

export function themeTokenColors(theme) {
  const byColor = new Map();
  const add = (color, scopes) => {
    const key = color.toLowerCase();
    byColor.set(key, [...(byColor.get(key) ?? []), ...scopes]);
  };
  if (theme.colors?.["editor.foreground"])
    add(theme.colors["editor.foreground"], ["editor.foreground"]);
  for (const { scope, settings } of theme.tokenColors ?? []) {
    // A token with its own background (diff, invalid) is not drawn on the code surface.
    if (!settings?.foreground || settings.background) continue;
    add(settings.foreground, Array.isArray(scope) ? scope : [scope ?? "default"]);
  }
  return [...byColor].map(([color, scopes]) => ({ color, scopes }));
}

export function checkCodeTokens(tokens, shikiThemes, overrides = {}, palette = "standard") {
  return Object.entries(shikiThemes).flatMap(([mode, theme]) => {
    const surfaces = [...new Set(CODE_SURFACES.map((name) => tokens[mode][name]))];
    return surfaces.flatMap((surface) =>
      themeTokenColors(theme).map(({ color: themeColor, scopes }) => {
        const color = overrides[mode]?.[themeColor] ?? themeColor;
        return {
          palette,
          mode,
          name: `code ${color} on ${surface}`,
          scopes,
          fg: color,
          bg: surface,
          ...verdicts(contrastRatio(parseColor(color), parseColor(surface)), "text"),
        };
      }),
    );
  });
}

const PALETTE_IDS = {
  standard: "",
  more: "more ",
  "color-vision": "color-vision ",
  "color-vision-more": "color-vision more ",
  tritan: "tritan ",
  "tritan-more": "tritan more ",
};

export const resultId = (r) =>
  `contrast ${PALETTE_IDS[r.palette ?? "standard"]}${r.mode} ${r.name}`;

// Standard contrast must meet AA; More contrast must meet AAA.
export const meetsTarget = (r) => (isMorePalette(r.palette) ? r.aaaPass : r.pass);

export function applyAllowlist(results, entries) {
  const allowed = new Set(entries.map((entry) => entry.replace(/^pr-\d+ /, "")));
  const failures = results.filter((r) => !meetsTarget(r));
  const failing = new Set(failures.map(resultId));
  return {
    failures: failures.filter((r) => !allowed.has(resultId(r))),
    allowed: failures.filter((r) => allowed.has(resultId(r))),
    stale: entries.filter(
      (entry) => entry.includes(" contrast ") && !failing.has(entry.replace(/^pr-\d+ /, "")),
    ),
  };
}

export async function loadAllowlist() {
  const file = new URL("../../../.github/a11y-allowlist.json", import.meta.url);
  return JSON.parse(await readFile(file, "utf8"));
}

const transformsPkg = new URL("../../docs-transforms/package.json", import.meta.url);

async function shikiThemeName(mode) {
  const config = await readFile(new URL("src/mdx-config.ts", transformsPkg), "utf8");
  const themes = config.match(/themes:\s*\{\s*light:\s*"([^"]+)",\s*dark:\s*"([^"]+)"\s*\}/);
  if (!themes) throw new Error("No Shiki themes found in docs-transforms mdx-config.ts");
  return mode === "light" ? themes[1] : themes[2];
}

export async function loadShikiTheme(mode) {
  const fromTransforms = createRequire(fileURLToPath(transformsPkg));
  const fromCore = createRequire(fromTransforms.resolve("fumadocs-core/package.json"));
  const fromShiki = createRequire(fromCore.resolve("shiki/package.json"));
  const file = fromShiki.resolve(`@shikijs/themes/${await shikiThemeName(mode)}`);
  return (await import(file)).default;
}

export async function loadThemeCss() {
  const read = (file) => readFile(new URL(`../src/${file}`, import.meta.url), "utf8");
  return (await Promise.all(["brand.css", "index.css", "color-vision.css"].map(read))).join("\n");
}

export async function runContrastCheck() {
  const css = await loadThemeCss();
  const { standard, more } = parsePalettes(css);
  const colorVision = parseColorVisionPalettes(css);
  const shiki = { light: await loadShikiTheme("light"), dark: await loadShikiTheme("dark") };
  const moreCode = parseCodeOverrides(css);
  const tritan = parseColorVisionPalettes(css, TRITAN);
  const merged = (own) => ({
    light: { ...moreCode.light, ...own.light },
    dark: { ...moreCode.dark, ...own.dark },
  });
  const visionCode = parseCodeOverrides(css, CV);
  const tritanCode = parseCodeOverrides(css, TRITAN);
  return [
    ...checkPairs(standard, PAIRS),
    ...checkCodeTokens(standard, shiki),
    ...checkPairs(more, PAIRS, "more"),
    ...checkCodeTokens(more, shiki, moreCode, "more"),
    ...checkPairs(colorVision.standard, PAIRS, "color-vision"),
    ...checkCodeTokens(colorVision.standard, shiki, visionCode, "color-vision"),
    ...checkPairs(colorVision.more, PAIRS, "color-vision-more"),
    ...checkCodeTokens(colorVision.more, shiki, merged(visionCode), "color-vision-more"),
    ...checkPairs(tritan.standard, PAIRS, "tritan"),
    ...checkCodeTokens(tritan.standard, shiki, tritanCode, "tritan"),
    ...checkPairs(tritan.more, PAIRS, "tritan-more"),
    ...checkCodeTokens(tritan.more, shiki, merged(tritanCode), "tritan-more"),
  ];
}

export function parseArgs(argv) {
  const options = { level: "aa", enforce: undefined };
  for (let i = 0; i < argv.length; i++) {
    const [flag, inline] = argv[i].split("=", 2);
    if (flag === "--enforce") options.enforce = true;
    else if (flag === "--level") {
      const level = (inline ?? argv[++i] ?? "").toLowerCase();
      if (level !== "aa" && level !== "aaa") throw new Error("--level must be aa or aaa");
      options.level = level;
    } else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  return { level: options.level, enforce: options.enforce ?? options.level === "aa" };
}

export function formatResult(r, { level, known }) {
  const aa = r.pass ? "pass" : known ? "known" : "fail";
  const aaa = r.aaaPass ? "pass" : "fail";
  const ok = level === "aaa" ? r.aaaPass : meetsTarget(r);
  // --level aaa --enforce fails on every AAA miss, allowlisted or not, so nothing is "known" there.
  const mark = ok ? "ok   " : known && level === "aa" ? "known" : "FAIL ";
  const detail = r.scopes ? ` (${r.scopes.slice(0, 3).join(", ")})` : ` [${r.fg} on ${r.bg}]`;
  const mode = {
    standard: "",
    more: "more ",
    "color-vision": "cv ",
    "color-vision-more": "cv more ",
    tritan: "tritan ",
    "tritan-more": "tritan more ",
  }[r.palette ?? "standard"].concat(r.mode);
  return `${mark} ${mode.padEnd(10)} ${r.ratio.toFixed(2).padStart(5)}:1  AA ${aa} (${r.min})  AAA ${aaa} (${r.aaaMin})  ${r.name}${detail}`;
}

export function exitCode({ newFailures, results }, { level, enforce }) {
  if (!enforce) return 0;
  if (level === "aaa") return results.some((r) => !r.aaaPass) ? 1 : 0;
  return newFailures > 0 ? 1 : 0;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const results = await runContrastCheck();
  const { failures, allowed, stale } = applyAllowlist(results, await loadAllowlist());
  const allowedIds = new Set(allowed.map(resultId));
  for (const r of results)
    console.log(formatResult(r, { level: options.level, known: allowedIds.has(resultId(r)) }));
  for (const entry of stale) console.log(`stale allowlist entry, remove it: ${entry}`);
  const standard = results.filter((r) => r.palette === "standard");
  const more = results.filter((r) => r.palette === "more");
  const aa = standard.filter((r) => r.pass).length;
  const aaa = standard.filter((r) => r.aaaPass).length;
  const moreAaa = more.filter((r) => r.aaaPass).length;
  console.log(
    `\nStandard: ${aa}/${standard.length} pairs meet WCAG AA; ${aaa}/${standard.length} meet AAA${options.level === "aaa" && !options.enforce ? " (report only; add --enforce to fail on it)" : ""}.`,
  );
  console.log(`More: ${moreAaa}/${more.length} pairs meet WCAG AAA.`);
  for (const palette of ["color-vision", "color-vision-more", "tritan", "tritan-more"]) {
    const set = results.filter((r) => r.palette === palette);
    const met = set.filter(meetsTarget).length;
    console.log(
      `${palette}: ${met}/${set.length} pairs meet WCAG ${isMorePalette(palette) ? "AAA" : "AA"}.`,
    );
  }
  console.log(`${allowed.length} known failures allowlisted, ${failures.length} new.`);
  process.exitCode = exitCode({ newFailures: failures.length, results }, options);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
