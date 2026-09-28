import { stat } from "node:fs/promises";
import path from "node:path";

export const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
export const DEFAULT_PAGES = ["/", "/admin/users", "/admin/reference", "/@0.1/admin"];
export const MODES = ["light", "dark"];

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

export function applyAllowlist(violations, entries, pages) {
  const allowed = new Set(entries.map((entry) => entry.replace(/^pr-\d+ /, "")));
  const seen = new Set(violations.map(idOf));
  return {
    failures: violations.filter((v) => !allowed.has(idOf(v))),
    allowed: violations.filter((v) => allowed.has(idOf(v))),
    stale: entries.filter((entry) => {
      const match = entry.match(/^pr-\d+ (axe \S+ (\S+) \S+)$/);
      return match && pages.includes(match[2]) && !seen.has(match[1]);
    }),
  };
}
