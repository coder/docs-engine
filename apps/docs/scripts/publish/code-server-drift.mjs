#!/usr/bin/env node
// Whether the code-server pin is behind code-server's main. Report-only: a bump is a reviewed PR.
import { appendFile, readFile } from "node:fs/promises";
import { CODE_SERVER_PIN_FILE, readCodeServerPin } from "./code-server-pin.mjs";
import { isBehind, parseLsRemote } from "./reconcile.mjs";

/**
 * The pin against code-server's `main`, by the same docs-tree content ids as a
 * release line. `compared` is false when a commit's id is missing because it
 * could not be fetched; that pin still counts as behind.
 */
export function codeServerDrift({ pin, refs, contentIds }) {
  const main = refs.heads.main;
  if (!main) throw new Error(`${pin.repo} has no main branch to compare the code-server pin with`);
  const compared =
    pin.ref === main || (contentIds?.[pin.ref] !== undefined && contentIds?.[main] !== undefined);
  return {
    repo: pin.repo,
    pin: pin.ref,
    main,
    behind: isBehind(pin.ref, main, contentIds),
    compared,
  };
}

/** One line for the code-server pin issue, or "" when the pin is up to date. */
export function codeServerNote(drift) {
  if (!drift?.behind) return "";
  const bump = `Bump \`${CODE_SERVER_PIN_FILE}\` in a reviewed pull request; the reconciler never does.`;
  if (!drift.compared) {
    return `The code-server docs pin could not be compared with ${drift.repo} \`main\` at \`${drift.main}\`: the pinned \`${drift.pin}\` or that commit could not be fetched, so the pin counts as behind. Check that the pinned commit still exists on \`main\`. ${bump}`;
  }
  return `The code-server docs pin is behind: ${drift.repo} \`main\` is at \`${drift.main}\` and its docs/ differ from the pinned \`${drift.pin}\`. ${bump}`;
}

function flag(args, name) {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
}

if (process.argv[1]?.endsWith("code-server-drift.mjs")) {
  const args = process.argv.slice(2);
  const refsPath = flag(args, "--ls-remote");
  if (!refsPath) throw new Error("--ls-remote is required");
  const idsPath = flag(args, "--content-ids");
  const drift = codeServerDrift({
    pin: readCodeServerPin(),
    refs: parseLsRemote(await readFile(refsPath, "utf8")),
    contentIds: idsPath ? JSON.parse(await readFile(idsPath, "utf8")) : undefined,
  });
  process.stdout.write(`${JSON.stringify(drift, null, 2)}\n`);
  if (process.env.GITHUB_OUTPUT) {
    await appendFile(
      process.env.GITHUB_OUTPUT,
      `behind=${drift.behind}\nnote=${codeServerNote(drift)}\n`,
    );
  }
}
