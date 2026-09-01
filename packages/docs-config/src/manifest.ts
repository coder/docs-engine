import { z } from "zod";
import type { Manifest } from "./content.js";

/**
 * Zod schema for one node in coder/coder's `manifest.json` route tree, mirroring
 * the `ManifestNode` contract in `./content`. Unknown keys are stripped (zod
 * object default), so only the declared fields survive parsing.
 */
export const manifestNodeSchema = z.object({
  title: z.string(),
  path: z.string().optional(),
  description: z.string().optional(),
  icon_path: z.string().optional(),
  state: z.array(z.string()).optional(),
  get children() {
    return z.array(manifestNodeSchema).optional();
  },
});

/**
 * Zod schema for coder/coder's `docs/manifest.json`, mirroring the `Manifest`
 * contract in `./content`: the declared version list and the nested route tree.
 */
export const manifestSchema = z.object({
  versions: z.array(z.string()),
  routes: z.array(manifestNodeSchema),
});

/**
 * Parse and shape a coder/coder `docs/manifest.json` into the `Manifest`
 * contract. It keeps only the declared fields (unknown keys are dropped) and
 * throws on a malformed tree so a bad manifest fails the build loudly rather
 * than producing a broken sidebar.
 */
export function parseManifest(input: unknown): Manifest {
  const result = manifestSchema.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    const at = issue && issue.path.length > 0 ? formatPath(issue.path) : "manifest";
    const detail = issue?.message ?? "unknown error";
    throw new Error(`@coder/docs-config: invalid manifest.json: ${at}: ${detail}`);
  }
  return result.data;
}

/** Render a zod issue path as a `routes[0].children[1].title` style locator. */
function formatPath(path: readonly PropertyKey[]): string {
  return path.reduce<string>((acc, segment) => {
    if (typeof segment === "number") {
      return `${acc}[${segment}]`;
    }
    return acc === "" ? String(segment) : `${acc}.${String(segment)}`;
  }, "");
}
