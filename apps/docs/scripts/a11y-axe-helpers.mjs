import { stat } from "node:fs/promises";
import path from "node:path";

export const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];
export const AAA_TAG = "wcag2aaa";
export const BEST_PRACTICE_TAGS = ["best-practice"];
// Best-practice rules the pass fails on like WCAG ones.
export const ENFORCED_BEST_PRACTICE_RULES = ["landmark-unique"];
export const DEFAULT_PAGES = [
  "/",
  "/admin/users",
  "/admin/reference",
  "/admin/external-workspaces",
  "/admin/external-auth",
  "/v0.1/admin",
  "/authoring",
  "/authoring/tabs",
  "/authoring/code",
  "/authoring/tables",
  "/authoring/releases",
  "/authoring/callouts",
  "/authoring/states",
];
export const DEFAULT_MOBILE_PAGES = ["/", "/authoring/tables"];
// The search dialog is scanned open on this page, with a query the fixture corpus matches.
export const SEARCH_PAGE = "/";
export const SEARCH_QUERY = "code";
export const SEARCH_LABEL = `${SEARCH_PAGE}#search`;
// The display settings popover, scanned open on the search page.
export const SETTINGS_LABEL = `${SEARCH_PAGE}#settings`;
// The version switcher, scanned open with Unsupported expanded, fed a /versions.json shaped like production's.
export const SWITCHER_LABEL = `${SEARCH_PAGE}#version-switcher`;
const fixtureTag = (id, line) => ({ id, line, ref: `v${id}` });
export const SWITCHER_DOCUMENT = {
  schemaVersion: 1,
  banner: null,
  development: { id: "main", label: "main", ref: "main" },
  lines: [
    { id: "0.3", label: "v0.3", root: false, support: "development" },
    { id: "0.2", label: "v0.2", root: true, channel: "mainline", support: "supported" },
    { id: "0.1", label: "v0.1", root: false, channel: "stable", support: "supported" },
    { id: "0.0", label: "v0.0", root: false, support: "unsupported" },
  ],
  tags: [fixtureTag("0.2.1", "0.2"), fixtureTag("0.2.0", "0.2"), fixtureTag("0.0.4", "0.0")],
};
export const MODES = ["light", "dark"];
export const MOBILE_MODES = MODES.map((mode) => `mobile-${mode}`);
// The More contrast setting, held to WCAG AAA contrast.
export const MORE_MODES = MODES.map((mode) => `more-${mode}`);
// The color vision setting (protanopia and deuteranopia), alone and with More contrast.
export const VISION_MODES = MODES.map((mode) => `vision-${mode}`);
export const VISION_MORE_MODES = MODES.map((mode) => `vision-more-${mode}`);
// The same, for Tritanopia.
export const VISION_TRITAN_MODES = MODES.map((mode) => `vision-tritan-${mode}`);
export const VISION_TRITAN_MORE_MODES = MODES.map((mode) => `vision-tritan-more-${mode}`);
// The pages with callouts, state pills, ✅/❌ and a diff, where the setting recolors content.
export const COLOR_VISION_PAGES = [
  "/authoring/callouts",
  "/authoring/states",
  "/authoring/code",
  "/authoring/tables",
];
const AAA_CONTRAST_RULE = "color-contrast-enhanced";
export const MOBILE_VIEWPORT = { width: 390, height: 844 };

export function parseArgs(argv) {
  const options = { out: undefined, pages: DEFAULT_PAGES, chromium: undefined, axe: undefined };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const next = () => {
      const value = argv[++i];
      if (value === undefined) throw new Error(`${flag} needs a value`);
      return value;
    };
    if (flag === "--out") options.out = next();
    else if (flag === "--pages") options.pages = next().split(",").filter(Boolean);
    else if (flag === "--mobile-pages") options.mobilePages = next().split(",").filter(Boolean);
    else if (flag === "--chromium") options.chromium = next();
    else if (flag === "--axe") options.axe = next();
    else throw new Error(`Unknown flag ${flag}`);
  }
  return options;
}

export async function resolveStaticFile(root, urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(new URL(urlPath, "http://localhost").pathname);
  } catch {
    return undefined;
  }
  const base = path.resolve(root) + path.sep;
  const target = path.resolve(base, `.${decoded}`);
  for (const candidate of [target, path.join(target, "index.html"), `${target}.html`]) {
    if (!candidate.startsWith(base)) continue;
    try {
      if ((await stat(candidate)).isFile()) return candidate;
    } catch {}
  }
  return undefined;
}

export const violationId = (mode, page, rule) => `axe ${mode} ${page} ${rule}`;

export const idOf = (v) => violationId(v.mode, v.page, v.rule);

export const colorSchemeOf = (mode) =>
  mode.replace(/^(?:mobile-|more-|vision-tritan-more-|vision-tritan-|vision-more-|vision-)/, "");

export const contrastOf = (mode) =>
  MORE_MODES.includes(mode) ||
  VISION_MORE_MODES.includes(mode) ||
  VISION_TRITAN_MORE_MODES.includes(mode)
    ? "more"
    : undefined;

export function colorVisionOf(mode) {
  if (VISION_MODES.includes(mode) || VISION_MORE_MODES.includes(mode)) return "protan-deuter";
  if (VISION_TRITAN_MODES.includes(mode) || VISION_TRITAN_MORE_MODES.includes(mode))
    return "tritan";
  return undefined;
}

export function axeOptions(mode) {
  return {
    runOnly: { type: "tag", values: [...WCAG_TAGS, ...BEST_PRACTICE_TAGS] },
    rules: contrastOf(mode) ? { [AAA_CONTRAST_RULE]: { enabled: true } } : undefined,
  };
}

/** Whether a violation fails a pass: any WCAG tag, AAA included, or an enforced best-practice rule. */
export const isWcagViolation = (v) =>
  ENFORCED_BEST_PRACTICE_RULES.includes(v.rule) ||
  v.tags.some((tag) => tag === AAA_TAG || WCAG_TAGS.includes(tag));

export function splitBestPractice(violations) {
  return {
    wcag: violations.filter(isWcagViolation),
    bestPractice: violations.filter((v) => !isWcagViolation(v)),
  };
}

// `pr-<n>` names the open PR that fixes the entry; `tracked-<topic>` a fix with no PR yet.
const OWNER = /^(?:pr-\d+|tracked-[a-z0-9-]+) /;

export function applyAllowlist(violations, entries, pages, mobilePages = []) {
  // An entry without an owner allows nothing, so every exception has someone to remove it.
  const owned = entries.filter((entry) => OWNER.test(entry));
  const allowed = new Set(owned.map((entry) => entry.replace(OWNER, "")));
  const seen = new Set(violations.map(idOf));
  return {
    failures: violations.filter((v) => !allowed.has(idOf(v))),
    allowed: violations.filter((v) => allowed.has(idOf(v))),
    stale: owned.filter((entry) => {
      const match = entry.replace(OWNER, "").match(/^(axe (\S+) (\S+) \S+)$/);
      if (!match || seen.has(match[1])) return false;
      return (MOBILE_MODES.includes(match[2]) ? mobilePages : pages).includes(match[3]);
    }),
  };
}
