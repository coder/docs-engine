#!/usr/bin/env node
// Compare GitHub's refs with the manifest and say what to do about each gap.
import { execFileSync } from "node:child_process";
import { appendFile, readFile } from "node:fs/promises";
import { parseManifestItems, readManifestItemsWithConnection } from "@coder/docs-manifest";
import { CODE_SERVER_PIN_FILE, readCodeServerPin } from "./code-server-pin.mjs";
import { need } from "./env.mjs";

export function parseLsRemote(text) {
  const heads = {};
  const tags = {};
  const peeled = {};
  for (const line of text.split("\n")) {
    const [sha, ref] = line.trim().split(/\s+/);
    if (!sha || !ref) continue;
    // Whatever `git ls-remote` prints, only a 40-hex object name is a sha. The
    // shas parsed here end up in manifest comparisons and, downstream, in
    // archive prefixes, so a line that is not shaped like a ref line is
    // skipped outright rather than stored as one — the same treatment the tag
    // filter below gives a name that is not a release tag.
    //
    // Say so on stderr: a dropped line makes the ref look absent, and
    // "reconcile could not read this line" is a different problem from "the
    // ref is gone" for whoever is reading the drift report.
    if (!/^[0-9a-f]{40}$/.test(sha)) {
      process.stderr.write(
        `[reconcile] ignoring ls-remote line with no object name: ${line.trim()}\n`,
      );
      continue;
    }
    if (ref.startsWith("refs/heads/")) heads[ref.slice("refs/heads/".length)] = sha;
    else if (ref.startsWith("refs/tags/")) {
      const name = ref.slice("refs/tags/".length);
      if (name.endsWith("^{}")) peeled[name.slice(0, -3)] = sha;
      else if (/^v\d+\.\d+\.\d+$/.test(name)) tags[name] = sha;
    }
  }
  for (const [name, sha] of Object.entries(peeled)) if (name in tags) tags[name] = sha;
  return { heads, tags };
}

/** The floor used when the manifest has no support matrix yet. */
export const DEFAULT_FLOOR = "2.9";

const atOrAbove = (id, floor) => {
  const [a, b] = id.split(".").map(Number);
  const [fa, fb] = floor.split(".").map(Number);
  return a > fa || (a === fa && b >= fb);
};

// Numeric X.Y ordering (also X.Y.Z), newest first: "2.10" sorts above "2.9".
const byVersionDesc = (x, y) => {
  const a = x.split(".").map(Number);
  const b = y.split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (b[i] ?? 0) - (a[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
};

/**
 * The oldest line in the manifest's support matrix, as the reconciler's
 * floor: the hourly job keeps *supported* versions in step with GitHub, and
 * every tag below the matrix is history that `backfill-versions.yml` publishes
 * in chunks on demand. Undefined when the matrix is empty, so the caller can
 * fall back to an explicit floor.
 */
export function floorFromSupport(support) {
  const lines = Object.keys(support ?? {}).filter((id) => /^\d+\.\d+$/.test(id));
  if (lines.length === 0) return undefined;
  return lines.toSorted(byVersionDesc).at(-1);
}

const isLine = (ref) => /^release\/\d+\.\d+$/.test(ref);
const isTag = (ref) => /^v\d+\.\d+\.\d+$/.test(ref);

/**
 * Which of the refs to publish this cycle, and in what order. `main` and the
 * mainline line (the site root) go first, then the other release lines and
 * tags with content drift, then lines republished only for an engine change;
 * within each group newest first. The cap bounds one cycle's fan-out:
 * the first run against an empty archive once dispatched 230 builds at once
 * and lost every Depot runner to it. What is left over waits for the next
 * hourly run, which sees it as still missing.
 */
export function dispatchPlan(publish, max, { engine = [], mainline } = {}) {
  const root = mainline ? `release/${mainline}` : undefined;
  const all = [...publish, ...engine];
  const first = ["main", root].filter((ref) => ref && all.includes(ref));
  const newestLines = (refs) =>
    refs
      .filter((ref) => isLine(ref) && !first.includes(ref))
      .toSorted((x, y) => byVersionDesc(x.slice("release/".length), y.slice("release/".length)));
  const lines = newestLines(publish);
  const tags = publish.filter(isTag).toSorted((x, y) => byVersionDesc(x.slice(1), y.slice(1)));
  // Anything else `classifyDrift` might one day emit goes last, in its own
  // order, rather than falling out of both lists unnoticed.
  const rest = publish.filter((ref) => ref !== "main" && !isLine(ref) && !isTag(ref));
  const ordered = [...first, ...lines, ...tags, ...newestLines(engine), ...rest];
  const limit = Number.isFinite(max) && max > 0 ? max : ordered.length;
  return { dispatch: ordered.slice(0, limit), deferred: ordered.slice(limit) };
}

/**
 * A line or `main` whose manifest sha differs from GitHub's head is behind
 * only when its docs/ content actually differs. `main` and backport lines
 * move on plenty of non-docs commits, so the raw sha comparison alone would
 * dispatch a rebuild of identical documentation on every difference
 *. A missing manifest entry is always behind,
 * regardless of content ids. When both shas have a known content id, the
 * ids decide; when either is unknown (no `contentIds` map, or one of the
 * two shas is missing from it), fall back to the plain sha comparison so a
 * moved ref is never silently ignored just because content ids were not
 * computed for it.
 */
function isBehind(manifestSha, headSha, contentIds) {
  if (manifestSha === undefined) return true;
  if (manifestSha === headSha) return false;
  const before = contentIds?.[manifestSha];
  const after = contentIds?.[headSha];
  if (before !== undefined && after !== undefined) return before !== after;
  return true;
}

export function classifyDrift({ refs, manifest: items, floor, engine, contentIds }) {
  const manifest = parseManifestItems(items);
  const publish = new Set();
  const movedTags = [];
  const orphans = [];
  const engineDrift = [];

  for (const [name, sha] of Object.entries(refs.heads)) {
    const line = name.match(/^release\/(\d+\.\d+)$/)?.[1];
    if (line && atOrAbove(line, floor) && isBehind(manifest.lines.get(line)?.sha, sha, contentIds))
      publish.add(name);
  }
  if (refs.heads.main && isBehind(manifest.dev?.sha, refs.heads.main, contentIds))
    publish.add("main");
  for (const [name, sha] of Object.entries(refs.tags)) {
    const id = name.slice(1);
    if (!atOrAbove(id, floor)) continue;
    const item = manifest.tags.get(id);
    if (!item) publish.add(name);
    else if (item.sha !== sha) movedTags.push({ ref: name, manifestSha: item.sha, githubSha: sha });
  }
  for (const line of manifest.lines.values())
    if (!(`release/${line.id}` in refs.heads)) orphans.push(`release/${line.id}`);
  for (const tag of manifest.tags.values())
    if (!(`v${tag.id}` in refs.tags)) orphans.push(`v${tag.id}`);
  if (manifest.dev && !("main" in refs.heads)) orphans.push("main");
  if (engine) {
    for (const line of manifest.lines.values())
      if (line.engine && line.engine !== engine)
        engineDrift.push({ id: line.id, engine: line.engine });
    if (manifest.dev?.engine && manifest.dev.engine !== engine)
      engineDrift.push({ id: "main", engine: manifest.dev.engine });
  }
  return { floor, publish: [...publish], movedTags, orphans, engineDrift };
}

/**
 * Whether the code-server pin's docs tree is behind code-server's `main`,
 * by the same content ids as a line. Report-only: a bump is a reviewed PR.
 */
export function codeServerDrift({ pin, refs, contentIds }) {
  const main = refs.heads.main;
  if (!main) throw new Error(`${pin.repo} has no main branch to compare the code-server pin with`);
  return { repo: pin.repo, pin: pin.ref, main, behind: isBehind(pin.ref, main, contentIds) };
}

/** The drift issue's one line about a code-server pin that is behind, or "". */
export function codeServerNote(drift) {
  if (!drift?.behind) return "";
  return `The code-server docs pin is behind: ${drift.repo} \`main\` is at \`${drift.main}\` and its docs/ differ from the pinned \`${drift.pin}\`. Bump \`${CODE_SERVER_PIN_FILE}\` in a reviewed pull request; the reconciler never does.`;
}

/** True when nothing in the report needs a publish or a human. */
export function isClean(report) {
  return (
    report.publish.length +
      report.engineRepublish.length +
      report.movedTags.length +
      report.orphans.length ===
      0 && !report.codeServer?.behind
  );
}

/**
 * Paths whose change alters what a publish builds. Docs, workflows, READMEs,
 * tests, and fixtures do not, so an engine merge touching only those leaves
 * every published archive current. The code-server pin only changes the
 * mainline, so it is in MAINLINE_OUTPUT_PATHS alone.
 */
export const ENGINE_OUTPUT_PATHS = [
  ":(top)packages",
  ":(top)apps/docs",
  ":(top)package.json",
  ":(top)pnpm-lock.yaml",
  ":(top)pnpm-workspace.yaml",
  ":(top)turbo.json",
  ":(top)tsconfig.base.json",
  ":(top,exclude,glob)**/README.md",
  ":(top,exclude,glob)**/*.test.*",
  ":(top,exclude,glob)**/*.e2e.*",
  ":(top,exclude,glob)**/test/**",
  ":(top,exclude,glob)apps/docs/fixtures/**",
  `:(top,exclude)${CODE_SERVER_PIN_FILE}`,
];

/** The paths whose change alters what the mainline's publish builds. */
export const MAINLINE_OUTPUT_PATHS = ENGINE_OUTPUT_PATHS.filter(
  (path) => path !== `:(top,exclude)${CODE_SERVER_PIN_FILE}`,
);

/** True or false from `git diff`; undefined when either commit is not in `cwd`'s repository. */
export function engineTouchesOutput(from, to, cwd, paths = ENGINE_OUTPUT_PATHS) {
  try {
    execFileSync("git", ["diff", "--quiet", from, to, "--", ...paths], {
      cwd,
      stdio: "ignore",
    });
    return false;
  } catch (error) {
    return error.status === 1 ? true : undefined;
  }
}

/**
 * Lines at or above the floor, and `main`, built by an engine commit whose
 * diff to `engine` changes built output. Tags are immutable snapshots and are
 * never republished here (republish-lines.yml has the manual path), and refs
 * already in `publish` for content drift are not listed twice. An engine sha
 * the check cannot resolve counts as changed. `engineTouchesOutput` gets the
 * paths to diff, MAINLINE_OUTPUT_PATHS for the mainline.
 */
export function engineRepublishes({
  refs,
  manifest: items,
  floor,
  engine,
  publish = [],
  engineTouchesOutput: touches,
}) {
  if (!engine) return [];
  const manifest = parseManifestItems(items);
  const drifted = (recorded, paths) =>
    recorded !== undefined && recorded !== engine && touches?.(recorded, paths) !== false;
  const out = [];
  for (const line of manifest.lines.values()) {
    const ref = `release/${line.id}`;
    const paths = line.id === manifest.mainline ? MAINLINE_OUTPUT_PATHS : ENGINE_OUTPUT_PATHS;
    if (ref in refs.heads && atOrAbove(line.id, floor) && drifted(line.engine, paths))
      out.push(ref);
  }
  if (manifest.dev && "main" in refs.heads && drifted(manifest.dev.engine, ENGINE_OUTPUT_PATHS))
    out.push("main");
  return out.filter((ref) => !publish.includes(ref));
}

function flag(args, name) {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
}

if (process.argv[1]?.endsWith("reconcile.mjs")) {
  const args = process.argv.slice(2);
  const refs = parseLsRemote(await readFile(flag(args, "--ls-remote"), "utf8"));
  const items = await readManifestItemsWithConnection(need("DOCS_VERSIONS_GLOBAL_CONFIG"));
  const contentIdsPath = flag(args, "--content-ids");
  const contentIds = contentIdsPath
    ? JSON.parse(await readFile(contentIdsPath, "utf8"))
    : undefined;
  const manifest = parseManifestItems(items);
  const floor = flag(args, "--floor") ?? floorFromSupport(manifest.support) ?? DEFAULT_FLOOR;
  const engine = flag(args, "--engine");
  const report = classifyDrift({ refs, manifest: items, floor, engine, contentIds });
  const touched = new Map();
  const engineRepublish = engineRepublishes({
    refs,
    manifest: items,
    floor,
    engine,
    publish: report.publish,
    engineTouchesOutput: (sha, paths) => {
      const key = `${sha} ${paths === MAINLINE_OUTPUT_PATHS ? "mainline" : "line"}`;
      if (!touched.has(key)) touched.set(key, engineTouchesOutput(sha, engine, undefined, paths));
      return touched.get(key);
    },
  });
  const plan = dispatchPlan(report.publish, Number(flag(args, "--max-dispatch") ?? 4), {
    engine: engineRepublish,
    mainline: manifest.mainline,
  });
  const codeServerRefsPath = flag(args, "--code-server-ls-remote");
  if (!codeServerRefsPath) throw new Error("--code-server-ls-remote is required");
  const codeServerIdsPath = flag(args, "--code-server-content-ids");
  const codeServer = codeServerDrift({
    pin: readCodeServerPin(),
    refs: parseLsRemote(await readFile(codeServerRefsPath, "utf8")),
    contentIds: codeServerIdsPath
      ? JSON.parse(await readFile(codeServerIdsPath, "utf8"))
      : undefined,
  });
  const full = { ...report, engineRepublish, ...plan, codeServer };
  process.stdout.write(`${JSON.stringify(full, null, 2)}\n`);
  if (process.env.GITHUB_OUTPUT) {
    await appendFile(
      process.env.GITHUB_OUTPUT,
      `publish=${JSON.stringify(report.publish)}\nrepublish=${JSON.stringify(engineRepublish)}\ndispatch=${JSON.stringify(plan.dispatch)}\nclean=${isClean(full)}\ncode_server=${codeServerNote(codeServer)}\n`,
    );
  }
}
