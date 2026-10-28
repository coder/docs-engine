#!/usr/bin/env node
// Compare GitHub's refs with the manifest and say what to do about each gap.
import { appendFile, readFile } from "node:fs/promises";
import { parseManifestItems, readManifestItems } from "@coder/docs-manifest";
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
 * floor: the daily job keeps *supported* versions in step with GitHub, and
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

/** The default per-run cap on individual publishes; see reconcile-versions.yml. */
export const DEFAULT_MAX_DISPATCH = 12;

// `main` and the mainline line (the site root) present in `refs`, then its other lines, newest first.
function mainlineFirst(refs, mainline) {
  const root = mainline ? `release/${mainline}` : undefined;
  const first = ["main", root].filter((ref) => ref && refs.includes(ref));
  const lines = refs
    .filter((ref) => isLine(ref) && !first.includes(ref))
    .toSorted((x, y) => byVersionDesc(x.slice("release/".length), y.slice("release/".length)));
  return [...first, ...lines];
}

/**
 * Which missing or behind refs to publish this cycle, and in what order:
 * `main` and the mainline line first, then the other release lines, then
 * tags, newest first within each. The cap bounds one cycle's fan-out:
 * the first run against an empty archive once dispatched 230 builds at once
 * and lost every Depot runner to it. What is left over waits for the next
 * daily run, which sees it as still missing.
 */
export function dispatchPlan(publish, max, { mainline } = {}) {
  const tags = publish.filter(isTag).toSorted((x, y) => byVersionDesc(x.slice(1), y.slice(1)));
  // Anything else `classifyDrift` might one day emit goes last, in its own
  // order, rather than falling out of both lists unnoticed.
  const rest = publish.filter((ref) => ref !== "main" && !isLine(ref) && !isTag(ref));
  const ordered = [...mainlineFirst(publish, mainline), ...tags, ...rest];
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

/**
 * `released`, when given, is the set of tags with a published, non-prerelease
 * GitHub release: a missing tag outside it waits in `unreleased` instead of
 * publishing, since its tag is pushed before the release workflow publishes it.
 */
export function classifyDrift({ refs, manifest: items, floor, engine, contentIds, released }) {
  const manifest = parseManifestItems(items);
  const publish = new Set();
  const unreleased = [];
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
    if (!item && released && !released.has(name)) unreleased.push(name);
    else if (!item) publish.add(name);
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
  return { floor, publish: [...publish], unreleased, movedTags, orphans, engineDrift };
}

function flag(args, name) {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
}

if (process.argv[1]?.endsWith("reconcile.mjs")) {
  const args = process.argv.slice(2);
  const refs = parseLsRemote(await readFile(flag(args, "--ls-remote"), "utf8"));
  const items = await readManifestItems({
    token: need("DOCS_VERSIONS_WRITE_TOKEN"),
    teamId: need("VERCEL_TEAM_ID"),
    configId: need("DOCS_VERSIONS_GLOBAL_CONFIG_ID"),
  });
  const contentIdsPath = flag(args, "--content-ids");
  const contentIds = contentIdsPath
    ? JSON.parse(await readFile(contentIdsPath, "utf8"))
    : undefined;
  const manifest = parseManifestItems(items);
  const floor = flag(args, "--floor") ?? floorFromSupport(manifest.support) ?? DEFAULT_FLOOR;
  const engine = flag(args, "--engine");
  const releasedPath = flag(args, "--released");
  const released = releasedPath
    ? new Set((await readFile(releasedPath, "utf8")).split("\n").filter(Boolean))
    : undefined;
  const report = classifyDrift({ refs, manifest: items, floor, engine, contentIds, released });
  const plan = dispatchPlan(
    report.publish,
    Number(flag(args, "--max-dispatch") ?? DEFAULT_MAX_DISPATCH),
    { mainline: manifest.mainline },
  );
  process.stdout.write(`${JSON.stringify({ ...report, ...plan }, null, 2)}\n`);
  if (process.env.GITHUB_OUTPUT) {
    const clean = report.publish.length + report.movedTags.length + report.orphans.length === 0;
    await appendFile(
      process.env.GITHUB_OUTPUT,
      `publish=${JSON.stringify(report.publish)}\ndispatch=${JSON.stringify(plan.dispatch)}\nclean=${clean}\n`,
    );
  }
}
