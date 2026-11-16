#!/usr/bin/env node
// Reads `manifest show` JSON on stdin and prints an Actions mask for each deployment host.
// Dependency-free so it runs before or without the built packages.

/** One `::add-mask::<host>` per distinct deployment host, in first-seen order. */
export function maskCommands(manifest) {
  const items = manifest?.items;
  if (!items || typeof items !== "object") throw new Error("the manifest has no items");
  const hosts = new Set();
  for (const [key, item] of Object.entries(items)) {
    const deployment = item?.deployment;
    if (typeof deployment !== "string") continue;
    if (!URL.canParse(deployment) || !new URL(deployment).host) {
      throw new Error(`manifest item ${key} has a deployment that is not an absolute URL`);
    }
    hosts.add(new URL(deployment).host);
  }
  return [...hosts].map((host) => `::add-mask::${host}`);
}

if (process.argv[1]?.endsWith("mask-deployments.mjs")) {
  let input = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => (input += chunk));
  process.stdin.on("end", () => {
    let lines;
    try {
      lines = maskCommands(JSON.parse(input));
    } catch (error) {
      console.error(error instanceof SyntaxError ? "stdin is not manifest JSON" : error.message);
      process.exit(1);
    }
    if (lines.length > 0) process.stdout.write(`${lines.join("\n")}\n`);
  });
}
