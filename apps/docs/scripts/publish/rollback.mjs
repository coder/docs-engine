#!/usr/bin/env node
// The manifest items a publish is about to overwrite, as they are now, so a
// failed post-write check can put them back with one `manifest write`.
//
// Only keys that already exist are snapshotted: the CLI upserts and cannot
// delete, so a brand-new key (a tag's first publish) has nothing to restore
// to, and the check's failure is reported without a rollback for it.
import { readFile, writeFile } from "node:fs/promises";

export function previousItems(current, next) {
  const out = {};
  for (const key of Object.keys(next)) if (Object.hasOwn(current, key)) out[key] = current[key];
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
  const keys = Object.keys(previous);
  process.stdout.write(keys.length ? `${keys.join(", ")}\n` : "\n");
}
