import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

export const AA_TEXT = 4.5;
export const AA_UI = 3;

export const PAIRS = [
  { name: "body text", fg: "foreground", bg: "background", min: AA_TEXT },
  { name: "muted text", fg: "muted-foreground", bg: "background", min: AA_TEXT },
  { name: "muted text on muted surface", fg: "muted-foreground", bg: "muted", min: AA_TEXT },
  { name: "muted text on hover row", fg: "muted-foreground", bg: "accent", min: AA_TEXT },
  { name: "link", fg: "primary", bg: "background", min: AA_TEXT },
  { name: "link on card", fg: "primary", bg: "card", min: AA_TEXT },
  { name: "primary button label", fg: "primary-foreground", bg: "primary", min: AA_TEXT },
  { name: "card text", fg: "card-foreground", bg: "card", min: AA_TEXT },
  { name: "popover text", fg: "popover-foreground", bg: "popover", min: AA_TEXT },
  { name: "secondary text", fg: "secondary-foreground", bg: "secondary", min: AA_TEXT },
  { name: "accent text", fg: "accent-foreground", bg: "accent", min: AA_TEXT },
  { name: "focus ring", fg: "ring", bg: "background", min: AA_UI },
  { name: "focus ring on card", fg: "ring", bg: "card", min: AA_UI },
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

function luminance([r, g, b]) {
  const lin = (c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrastRatio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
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

export function checkPairs(tokens, pairs) {
  return Object.entries(tokens).flatMap(([mode, values]) =>
    pairs.map(({ name, fg, bg, min }) => {
      const ratio = contrastRatio(parseColor(values[fg]), parseColor(values[bg]));
      return { mode, name, fg: values[fg], bg: values[bg], ratio, min, pass: ratio >= min };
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

export function checkCodeTokens(tokens, shikiThemes) {
  return Object.entries(shikiThemes).flatMap(([mode, theme]) => {
    const surfaces = [...new Set(CODE_SURFACES.map((name) => tokens[mode][name]))];
    return surfaces.flatMap((surface) =>
      themeTokenColors(theme).map(({ color, scopes }) => {
        const ratio = contrastRatio(parseColor(color), parseColor(surface));
        return {
          mode,
          name: `code ${color} on ${surface}`,
          scopes,
          fg: color,
          bg: surface,
          ratio,
          min: AA_TEXT,
          pass: ratio >= AA_TEXT,
        };
      }),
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

async function main() {
  const results = await runContrastCheck();
  const { failures, allowed, stale } = applyAllowlist(results, await loadAllowlist());
  const allowedIds = new Set(allowed.map(resultId));
  for (const r of results) {
    const mark = r.pass ? "ok   " : allowedIds.has(resultId(r)) ? "known" : "FAIL ";
    const detail = r.scopes ? ` (${r.scopes.slice(0, 3).join(", ")})` : ` [${r.fg} on ${r.bg}]`;
    console.log(
      `${mark} ${r.mode.padEnd(5)} ${r.ratio.toFixed(2).padStart(5)}:1 (min ${r.min}) ${r.name}${detail}`,
    );
  }
  for (const entry of stale) console.log(`stale allowlist entry, remove it: ${entry}`);
  const passing = results.filter((r) => r.pass).length;
  console.log(
    `\n${passing}/${results.length} pairs meet WCAG AA; ${allowed.length} known failures allowlisted, ${failures.length} new.`,
  );
  if (failures.length > 0) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
