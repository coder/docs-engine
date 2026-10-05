import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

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

function blockTokens(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const block = css.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`));
  if (!block) throw new Error(`No ${selector} block in the theme`);
  const body = block[1].replace(/\/\*[\s\S]*?\*\//g, "");
  return Object.fromEntries(
    [...body.matchAll(/--color-fd-([\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]),
  );
}

export function parseThemeTokens(css) {
  return { light: blockTokens(css, ":root"), dark: blockTokens(css, ".dark") };
}

function verdicts(ratio, kind) {
  const { aa, aaa } = MINIMUMS[kind];
  return { ratio, min: aa, pass: ratio >= aa, aaaMin: aaa, aaaPass: ratio >= aaa };
}

export function checkPairs(tokens, pairs) {
  return Object.entries(tokens).flatMap(([mode, values]) =>
    pairs.map(({ name, fg, bg, kind }) => ({
      mode,
      name,
      fg: values[fg],
      bg: values[bg],
      ...verdicts(contrastRatio(parseColor(values[fg]), parseColor(values[bg])), kind),
    })),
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

export function checkCodeTokens(tokens, shikiThemes) {
  return Object.entries(shikiThemes).flatMap(([mode, theme]) => {
    const surfaces = [...new Set(CODE_SURFACES.map((name) => tokens[mode][name]))];
    return surfaces.flatMap((surface) =>
      themeTokenColors(theme).map(({ color, scopes }) => ({
        mode,
        name: `code ${color} on ${surface}`,
        scopes,
        fg: color,
        bg: surface,
        ...verdicts(contrastRatio(parseColor(color), parseColor(surface)), "text"),
      })),
    );
  });
}

export const resultId = (r) => `contrast ${r.mode} ${r.name}`;

export function applyAllowlist(results, entries) {
  const allowed = new Set(entries.map((entry) => entry.replace(/^pr-\d+ /, "")));
  const failures = results.filter((r) => !r.pass);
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

export async function runContrastCheck() {
  const css = await readFile(new URL("../src/brand.css", import.meta.url), "utf8");
  const tokens = parseThemeTokens(css);
  const shiki = { light: await loadShikiTheme("light"), dark: await loadShikiTheme("dark") };
  return [...checkPairs(tokens, PAIRS), ...checkCodeTokens(tokens, shiki)];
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
  const ok = level === "aaa" ? r.aaaPass : r.pass;
  const mark = ok ? "ok   " : level === "aa" && known ? "known" : "FAIL ";
  const detail = r.scopes ? ` (${r.scopes.slice(0, 3).join(", ")})` : ` [${r.fg} on ${r.bg}]`;
  return `${mark} ${r.mode.padEnd(5)} ${r.ratio.toFixed(2).padStart(5)}:1  AA ${aa} (${r.min})  AAA ${aaa} (${r.aaaMin})  ${r.name}${detail}`;
}

export function exitCode({ newAa, results }, { level, enforce }) {
  if (!enforce) return 0;
  if (level === "aaa") return results.some((r) => !r.aaaPass) ? 1 : 0;
  return newAa > 0 ? 1 : 0;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const results = await runContrastCheck();
  const { failures, allowed, stale } = applyAllowlist(results, await loadAllowlist());
  const allowedIds = new Set(allowed.map(resultId));
  for (const r of results)
    console.log(formatResult(r, { level: options.level, known: allowedIds.has(resultId(r)) }));
  for (const entry of stale) console.log(`stale allowlist entry, remove it: ${entry}`);
  const aa = results.filter((r) => r.pass).length;
  const aaa = results.filter((r) => r.aaaPass).length;
  console.log(
    `\n${aa}/${results.length} pairs meet WCAG AA; ${allowed.length} known failures allowlisted, ${failures.length} new.`,
  );
  console.log(
    `${aaa}/${results.length} pairs meet WCAG AAA${options.level === "aaa" && !options.enforce ? " (report only; add --enforce to fail on it)" : ""}.`,
  );
  process.exitCode = exitCode({ newAa: failures.length, results }, options);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
