#!/usr/bin/env node
// The manifest items a publish is about to write, as they are now, so a failed
// post-write check can put the store back with one `manifest write`.
//
// A key the store already holds is snapshotted with its current value. A key
// it does not hold yet (a tag's first publish, or everything on the very first
// publish) is snapshotted as `null`, which the CLI turns into a delete, so the
// restore lands on exactly the previous state rather than leaving a new entry
// behind that points at a version the router does not serve.
import { readFile, writeFile } from "node:fs/promises";

export function previousItems(current, next) {
  const out = {};
  for (const key of Object.keys(next)) out[key] = Object.hasOwn(current, key) ? current[key] : null;
  return out;
}

function flag(args, name) {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
}

if (process.argv[1]?.endsWith("rollback.mjs")) {
  const args = process.argv.slice(2);
  const [currentFile, nextFile, out] = ["--current", "--next", "--out"].map((n) => flag(args, n));
  if (!currentFile || !nextFile || !out) {
    process.stderr.write(
      "usage: rollback.mjs --current <manifest show output> --next items.json --out previous.json\n",
    );
    process.exit(2);
  }
  const current = JSON.parse(await readFile(currentFile, "utf8"));
  const next = JSON.parse(await readFile(nextFile, "utf8"));
  const previous = previousItems(current.items ?? current, next);
  await writeFile(out, `${JSON.stringify(previous, null, 2)}\n`);
  for (const [key, value] of Object.entries(previous)) {
    process.stdout.write(
      `${key}: ${value === null ? "new (restore deletes it)" : "restore to previous value"}\n`,
    );
  }
}
