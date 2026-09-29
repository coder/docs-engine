import { z } from "zod";
import type { Manifest, ManifestNode } from "./content.js";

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

const manifestNodeFieldsSchema = manifestNodeSchema.omit({ children: true });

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
 * How `parseManifest` treats a nonconforming manifest. `strict` throws on the
 * first defect; `lenient` reports every defective route node and drops it
 * (with its subtree), so an unpatchable historical ref still builds.
 */
export const manifestModes = ["strict", "lenient"] as const;

export type ManifestMode = (typeof manifestModes)[number];

/** One manifest defect found in lenient mode, located like `routes[0].children[1].title`. */
export interface ManifestIssue {
  path: string;
  message: string;
}

export interface ParseManifestOptions {
  /** Defaults to `strict`. */
  mode?: ManifestMode;
  /** Receives each defect lenient mode skips past. Never called in strict mode. */
  onIssue?: (issue: ManifestIssue) => void;
}

/**
 * Parse and shape a coder/coder `docs/manifest.json` into the `Manifest`
 * contract. It keeps only the declared fields (unknown keys are dropped). In
 * strict mode (the default) it throws on a malformed tree so a bad manifest
 * fails the build loudly rather than producing a broken sidebar. In lenient
 * mode it reports each defect through `onIssue` and skips the offending node;
 * it still throws when there is no route array to salvage.
 */
export function parseManifest(input: unknown, options: ParseManifestOptions = {}): Manifest {
  const result = manifestSchema.safeParse(input);
  if (result.success) return result.data;
  const routes = (input as { routes?: unknown } | null)?.routes;
  if (options.mode !== "lenient" || !Array.isArray(routes)) {
    throw invalidManifest(result.error.issues[0]);
  }
  const report = options.onIssue ?? (() => {});
  const versions = z.array(z.string()).safeParse((input as { versions?: unknown }).versions);
  if (!versions.success) {
    for (const issue of versions.error.issues) {
      report({ path: formatPath(["versions", ...issue.path]), message: issue.message });
    }
  }
  return {
    versions: versions.success ? versions.data : [],
    routes: salvageNodes(routes, ["routes"], 1, report),
  };
}

// Recursion is bounded by MAX_MANIFEST_DEPTH: deeper nodes are reported, not visited.
function salvageNodes(
  nodes: unknown[],
  at: PropertyKey[],
  depth: number,
  report: (issue: ManifestIssue) => void,
): ManifestNode[] {
  const kept: ManifestNode[] = [];
  nodes.forEach((node, i) => {
    const nodePath = [...at, i];
    if (depth > MAX_MANIFEST_DEPTH) {
      report({
        path: formatPath(nodePath),
        message: `route tree nests deeper than ${MAX_MANIFEST_DEPTH} levels of children`,
      });
      return;
    }
    const fields = manifestNodeFieldsSchema.safeParse(node);
    const children = (node as { children?: unknown } | null)?.children;
    const badChildren = children !== undefined && !Array.isArray(children);
    if (!fields.success) {
      for (const issue of fields.error.issues) {
        report({ path: formatPath([...nodePath, ...issue.path]), message: issue.message });
      }
    }
    if (badChildren) {
      report({ path: formatPath([...nodePath, "children"]), message: "children must be an array" });
    }
    if (!fields.success || badChildren) return;
    kept.push(
      Array.isArray(children)
        ? {
            ...fields.data,
            children: salvageNodes(children, [...nodePath, "children"], depth + 1, report),
          }
        : fields.data,
    );
  });
  return kept;
}

function invalidManifest(issue: z.core.$ZodIssue | undefined): Error {
  const at = issue && issue.path.length > 0 ? formatPath(issue.path) : "manifest";
  const detail = issue?.message ?? "unknown error";
  return new Error(`@coder/docs-config: invalid manifest.json: ${at}: ${detail}`);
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
