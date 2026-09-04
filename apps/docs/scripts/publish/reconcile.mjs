#!/usr/bin/env node
// Compare GitHub's refs with the manifest and say what to do about each gap.
import { appendFile, readFile } from "node:fs/promises";
import { parseManifestItems, readManifestItems } from "@coder/docs-manifest";

export function parseLsRemote(text) {
  const heads = {};
  const tags = {};
  const peeled = {};
  for (const line of text.split("\n")) {
    const [sha, ref] = line.trim().split(/\s+/);
    if (!sha || !ref) continue;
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

const atOrAbove = (id, floor) => {
  const [a, b] = id.split(".").map(Number);
  const [fa, fb] = floor.split(".").map(Number);
  return a > fa || (a === fa && b >= fb);
};

export function classifyDrift({ refs, manifest: items, floor, engine }) {
  const manifest = parseManifestItems(items);
  const publish = new Set();
  const movedTags = [];
  const orphans = [];
  const engineDrift = [];

  for (const [name, sha] of Object.entries(refs.heads)) {
    const line = name.match(/^release\/(\d+\.\d+)$/)?.[1];
    if (line && atOrAbove(line, floor) && manifest.lines.get(line)?.sha !== sha) publish.add(name);
  }
  if (refs.heads.main && manifest.dev?.sha !== refs.heads.main) publish.add("main");
  for (const [name, sha] of Object.entries(refs.tags)) {
    const id = name.slice(1);
    if (!atOrAbove(id, floor)) continue;
    const item = manifest.tags.get(id);
    if (!item) publish.add(name);
    else if (item.sha !== sha) movedTags.push({ ref: name, manifestSha: item.sha, githubSha: sha });
  }
  for (const line of manifest.lines.values()) if (!(`release/${line.id}` in refs.heads)) orphans.push(`release/${line.id}`);
  for (const tag of manifest.tags.values()) if (!(`v${tag.id}` in refs.tags)) orphans.push(`v${tag.id}`);
  if (manifest.dev && !("main" in refs.heads)) orphans.push("main");
  if (engine) {
    for (const line of manifest.lines.values()) if (line.engine && line.engine !== engine) engineDrift.push({ id: line.id, engine: line.engine });
    if (manifest.dev?.engine && manifest.dev.engine !== engine) engineDrift.push({ id: "main", engine: manifest.dev.engine });
  }
  return { publish: [...publish], movedTags, orphans, engineDrift };
}

function flag(args, name) {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
}

if (process.argv[1]?.endsWith("reconcile.mjs")) {
  const args = process.argv.slice(2);
  const need = (name) => {
    const v = process.env[name];
    if (!v) throw new Error(`${name} must be set`);
    return v;
  };
  const refs = parseLsRemote(await readFile(flag(args, "--ls-remote"), "utf8"));
  const items = await readManifestItems({ token: need("DOCS_VERSIONS_WRITE_TOKEN"), teamId: need("VERCEL_TEAM_ID"), configId: need("DOCS_VERSIONS_GLOBAL_CONFIG_ID") });
  const report = classifyDrift({ refs, manifest: items, floor: flag(args, "--floor") ?? "2.9", engine: flag(args, "--engine") });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (process.env.GITHUB_OUTPUT) {
    const clean = report.publish.length + report.movedTags.length + report.orphans.length === 0;
    await appendFile(process.env.GITHUB_OUTPUT, `publish=${JSON.stringify(report.publish)}\nclean=${clean}\n`);
  }
}
