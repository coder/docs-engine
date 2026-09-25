#!/usr/bin/env node
// From a coder/coder ref to what the publisher must build and write.
import { deriveSupportMatrix, parseManifestItems, readManifestItems } from "@coder/docs-manifest";
import { realVersions } from "../../lib/versions.ts";

const LINE = /^release\/(\d+\.\d+)$/;
const TAG = /^v(\d+\.\d+\.\d+)$/;

export function planPublish(ref, versions = realVersions) {
  const mainlineVersion = versions.find((version) => version.latest);
  if (!mainlineVersion) throw new Error("the version config has no latest version");
  const mainline = mainlineVersion.id;
  const support = deriveSupportMatrix(versions);
  const channelOf = (id) => versions.find((version) => version.id === id)?.channel;
  // A channel-less line must not carry a `channel` key at all, so it is
  // spread in only when defined rather than assigned and later deleted.
  const withChannel = (channel) => (channel === undefined ? {} : { channel });
  let plan;
  if (ref === "main") {
    plan = { kind: "dev", id: "main", label: "main", ref, root: false, channel: "development" };
  } else if (LINE.test(ref)) {
    const id = ref.match(LINE)[1];
    plan = {
      kind: "line",
      id,
      label: `v${id}`,
      ref,
      root: id === mainline,
      ...withChannel(channelOf(id)),
    };
  } else if (TAG.test(ref)) {
    const id = ref.match(TAG)[1];
    plan = {
      kind: "tag",
      id,
      label: `v${id}`,
      ref,
      line: id.split(".").slice(0, 2).join("."),
      root: false,
    };
  } else {
    throw new Error(`not a publishable ref (main, release/X.Y, or vX.Y.Z): ${JSON.stringify(ref)}`);
  }
  return { ...plan, mainline, support };
}

export function publishEnv(plan) {
  const env = {
    DOCS_VERSION_ID: plan.id,
    DOCS_VERSION_LABEL: plan.label,
    DOCS_VERSION_REF: plan.ref,
  };
  if (plan.channel) env.DOCS_VERSION_CHANNEL = plan.channel;
  if (plan.root) env.DOCS_VERSION_ROOT = "1";
  return env;
}

const desc = (a, b) => b.localeCompare(a, undefined, { numeric: true });

/**
 * When the mainline moves, the previous mainline must be republished under
 * its prefix, because it was built at the root and every `/@X.Y/…` request
 * to it 404s until it is rebuilt. The store answers that question directly:
 * whatever `mainline` says, as long as it differs from the new id.
 *
 * The store's mainline is deliberately *not* filtered through the support
 * matrix. A GA commonly promotes the new mainline and drops the outgoing one
 * from the version config together, and the line that just left the matrix is
 * precisely the one still holding a root-laid-out export under a prefix
 * address; filtering it out strands it as a listed-but-404ing version that no
 * automatic path repairs (its manifest sha still matches GitHub, so the
 * reconciler sees nothing wrong either).
 *
 * The support filter survives only on the fallback arm, for a store that has
 * no `mainline` at all — a partially populated archive, where there is no
 * recorded answer and the highest still-supported line is the best guess.
 *
 * Returns undefined without looking any further when the store's current
 * `mainline` already equals `newMainline` — that is "no move happened",
 * whether because this is a routine republish of the line that has been
 * mainline all along or because the caller queried after already writing
 * the new value. Callers that need the previous line for a *pending* move
 * must read this before writing the new mainline.
 */
export function previousMainline(items, newMainline, versions = realVersions) {
  const manifest = parseManifestItems(items);
  if (manifest.mainline === newMainline) return undefined;
  if (manifest.mainline) return manifest.mainline;
  const support = deriveSupportMatrix(versions);
  return [...manifest.lines.keys()]
    .filter((id) => id !== newMainline && id in support)
    .sort(desc)[0];
}

function flag(args, name) {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
}

if (process.argv[1]?.endsWith("plan.mjs")) {
  const args = process.argv.slice(2);
  const previousOf = flag(args, "--previous-mainline");
  if (previousOf) {
    const need = (name) => {
      const v = process.env[name];
      if (!v) throw new Error(`${name} must be set`);
      return v;
    };
    const items = await readManifestItems({
      token: process.env.DOCS_VERSIONS_WRITE_TOKEN ?? need("VERCEL_TOKEN"),
      teamId: need("VERCEL_TEAM_ID"),
      configId: need("DOCS_VERSIONS_GLOBAL_CONFIG_ID"),
    });
    const previous = previousMainline(items, previousOf);
    if (previous) process.stdout.write(`${previous}\n`);
  } else {
    const asEnv = args.includes("--env");
    const ref = args.find((arg) => !arg.startsWith("--"));
    if (!ref) {
      process.stderr.write("usage: plan.mjs [--env] <ref> | plan.mjs --previous-mainline <id>\n");
      process.exitCode = 1;
    } else {
      const plan = planPublish(ref);
      process.stdout.write(
        asEnv
          ? `${Object.entries(publishEnv(plan))
              .map(([key, value]) => `${key}=${value}`)
              .join("\n")}\n`
          : `${JSON.stringify(plan, null, 2)}\n`,
      );
    }
  }
}
