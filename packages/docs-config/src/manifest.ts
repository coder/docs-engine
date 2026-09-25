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
 * Maximum `children` nesting depth accepted in a manifest route tree. The real
 * corpus nests three to four levels; zod's parse of `manifestNodeSchema` and
 * every downstream walk (route model, sidebar) recurse once per level, so a
 * pathological tree would stack-overflow with a bare RangeError that escapes
 * even `safeParse` instead of the attributed invalid-manifest error.
 */
export const MAX_MANIFEST_DEPTH = 20;

/**
 * Iteratively (no recursion, so the check itself cannot overflow) locate the
 * first route node nested deeper than `MAX_MANIFEST_DEPTH`, returning its zod
 * issue path for attribution, or null when the tree is within the cap.
 */
function findTooDeepNode(routes: unknown): PropertyKey[] | null {
  if (!Array.isArray(routes)) return null;
  const stack: { node: unknown; path: PropertyKey[]; depth: number }[] = routes.map((node, i) => ({
    node,
    path: ["routes", i],
    depth: 1,
  }));
  while (stack.length > 0) {
    const item = stack.pop();
    if (!item) break;
    if (item.depth > MAX_MANIFEST_DEPTH) return item.path;
    if (typeof item.node !== "object" || item.node === null) continue;
    const children = (item.node as { children?: unknown }).children;
    if (!Array.isArray(children)) continue;
    for (let i = 0; i < children.length; i++) {
      stack.push({
        node: children[i],
        path: [...item.path, "children", i],
        depth: item.depth + 1,
      });
    }
  }
  return null;
}

/**
 * Zod schema for coder/coder's `docs/manifest.json`, mirroring the `Manifest`
 * contract in `./content`: the declared version list and the nested route tree.
 *
 * The depth cap runs as a preprocess step, before the recursive node schema
 * parses anything: a post-parse refine would run only after zod's own recursive
 * descent, which is exactly the walk a too-deep tree overflows.
 */
export const manifestSchema = z.preprocess(
  (input, ctx) => {
    const tooDeep = findTooDeepNode((input as { routes?: unknown } | null)?.routes);
    if (tooDeep) {
      ctx.addIssue({
        code: "custom",
        message: `route tree nests deeper than ${MAX_MANIFEST_DEPTH} levels of children`,
        path: tooDeep,
      });
    }
    return input;
  },
  z.object({
    versions: z.array(z.string()),
    routes: z.array(manifestNodeSchema),
  }),
);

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
