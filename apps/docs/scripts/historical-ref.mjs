#!/usr/bin/env node
// Name the oldest supported coder/coder release for the historical sync check:
//   floor               stdin is `docs-manifest show` output; prints the floor line
//   ref <ls-remote> <X.Y>  prints the newest release tag on that line
import { readFile } from "node:fs/promises";
import { parseManifestItems } from "@coder/docs-manifest";
import { DEFAULT_FLOOR, floorFromSupport, parseLsRemote } from "./publish/reconcile.mjs";

/** The reconciler's floor: the support matrix's oldest line, else its default. */
export function floorFromItems(items) {
  return floorFromSupport(parseManifestItems(items).support) ?? DEFAULT_FLOOR;
}

/** The highest `vX.Y.Z` tag on line `X.Y`, or undefined when the line has none. */
export function newestTagOnLine(tags, line) {
  const prefix = `v${line}.`;
  let best;
  for (const name of Object.keys(tags)) {
    if (!name.startsWith(prefix)) continue;
    const patch = Number(name.slice(prefix.length));
    if (!Number.isInteger(patch)) continue;
    if (best === undefined || patch > best.patch) best = { name, patch };
  }
  return best?.name;
}

async function readStdin() {
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  return text;
}

if (process.argv[1]?.endsWith("historical-ref.mjs")) {
  const [mode, ...args] = process.argv.slice(2);
  if (mode === "floor") {
    process.stdout.write(`${floorFromItems(JSON.parse(await readStdin()).items)}\n`);
  } else if (mode === "ref") {
    const [lsRemote, line] = args;
    if (!lsRemote || !/^\d+\.\d+$/.test(line ?? ""))
      throw new Error("usage: ref <ls-remote file> <X.Y>");
    const tag = newestTagOnLine(parseLsRemote(await readFile(lsRemote, "utf8")).tags, line);
    if (!tag) throw new Error(`no v${line}.* release tag in ${lsRemote}`);
    process.stdout.write(`${tag}\n`);
  } else {
    throw new Error("usage: historical-ref.mjs floor | ref <ls-remote file> <X.Y>");
  }
}
