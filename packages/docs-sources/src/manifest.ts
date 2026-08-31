import type { Manifest, ManifestNode } from "@coder/docs-config";

/**
 * Parse and shape a coder/coder `docs/manifest.json` into the `Manifest`
 * contract. It keeps only the declared fields (unknown keys are dropped) and
 * throws on a malformed tree so a bad manifest fails the build loudly rather
 * than producing a broken sidebar.
 *
 * The parser is intentionally dependency-free: the manifest shape is small and
 * this keeps `@coder/docs-sources` free of a schema-library runtime dependency.
 */
export function parseManifest(input: unknown): Manifest {
  if (!isRecord(input)) {
    fail("manifest must be an object");
  }
  const { versions, routes } = input;
  if (!Array.isArray(versions) || versions.some((entry) => typeof entry !== "string")) {
    fail("versions must be an array of strings");
  }
  if (!Array.isArray(routes)) {
    fail("routes must be an array");
  }
  return {
    versions: versions as string[],
    routes: routes.map((route, index) => parseNode(route, `routes[${index}]`)),
  };
}

function parseNode(input: unknown, at: string): ManifestNode {
  if (!isRecord(input)) {
    fail(`${at} must be an object`);
  }
  const { title, path, description, icon_path, state, children } = input;
  if (typeof title !== "string") {
    fail(`${at}.title must be a string`);
  }
  const node: ManifestNode = { title };
  if (path !== undefined) {
    if (typeof path !== "string") {
      fail(`${at}.path must be a string`);
    }
    node.path = path;
  }
  if (description !== undefined) {
    if (typeof description !== "string") {
      fail(`${at}.description must be a string`);
    }
    node.description = description;
  }
  if (icon_path !== undefined) {
    if (typeof icon_path !== "string") {
      fail(`${at}.icon_path must be a string`);
    }
    node.icon_path = icon_path;
  }
  if (state !== undefined) {
    if (!Array.isArray(state) || state.some((entry) => typeof entry !== "string")) {
      fail(`${at}.state must be an array of strings`);
    }
    node.state = state as string[];
  }
  if (children !== undefined) {
    if (!Array.isArray(children)) {
      fail(`${at}.children must be an array`);
    }
    node.children = children.map((child, index) => parseNode(child, `${at}.children[${index}]`));
  }
  return node;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(message: string): never {
  throw new Error(`@coder/docs-sources: invalid manifest.json: ${message}`);
}
