#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import {
  CANONICAL_LAYOUT,
  DEV_KEY,
  MAINLINE_KEY,
  SUPPORT_KEY,
  lineKey,
  parseManifestItems,
  tagKey,
} from "@coder/docs-manifest";

export function buildPublishItems({ plan, sha, engine, deployment, publishedAt, release }) {
  // The build this engine lays out puts every object under `versionSegment(id)`.
  const base = { ref: plan.ref, sha, engine, deployment, publishedAt, layout: CANONICAL_LAYOUT };
  const items = {};
  if (plan.kind === "line") items[lineKey(plan.id)] = { id: plan.id, label: plan.label, ...base };
  else if (plan.kind === "tag")
    items[tagKey(plan.id)] = { id: plan.id, line: plan.line, ...base, ...release };
  else items[DEV_KEY] = { id: "main", ...base };
  items[SUPPORT_KEY] = plan.support;
  if (plan.root) items[MAINLINE_KEY] = plan.id;
  parseManifestItems(items); // throws ManifestParseError naming the bad field
  return items;
}

function flag(args, name) {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
}

if (process.argv[1]?.endsWith("items.mjs")) {
  const args = process.argv.slice(2);
  const [planFile, sha, engine, deployment, releaseFile, out] = [
    "--plan",
    "--sha",
    "--engine",
    "--deployment",
    "--release",
    "--out",
  ].map((n) => flag(args, n));
  if (!planFile || !sha || !engine || !deployment || !out) {
    process.stderr.write(
      "usage: items.mjs --plan plan.json --sha <sha> --engine <sha> --deployment <url> [--release release.json] --out items.json\n",
    );
    process.exit(1);
  }
  const plan = JSON.parse(await readFile(planFile, "utf8"));
  const release = releaseFile ? JSON.parse(await readFile(releaseFile, "utf8")) : undefined;
  const items = buildPublishItems({
    plan,
    sha,
    engine,
    deployment,
    publishedAt: new Date().toISOString(),
    release,
  });
  await writeFile(out, `${JSON.stringify(items, null, 2)}\n`);
  process.stdout.write(`${Object.keys(items).join(", ")}\n`);
}
