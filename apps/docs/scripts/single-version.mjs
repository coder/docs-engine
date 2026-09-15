// Single-version mode: the publisher builds one coder/coder ref per run and
// describes it through the environment. Pure helpers, unit tested, shared by
// lib/versions.ts, next.config.mjs, and the publisher scripts.
import { versionPrefix } from "@coder/docs-next/version-routing";

const ID_PATTERN = /^(\d+\.\d+(\.\d+)?|main)$/;
const CHANNELS = new Set(["mainline", "stable", "security", "esr", "development"]);

/**
 * The one version to build, from DOCS_VERSION_* variables, or undefined when
 * DOCS_VERSION_ID is unset (the normal multi-version build).
 * @param {Record<string, string | undefined>} env
 */
export function singleVersionFromEnv(env) {
  const id = env.DOCS_VERSION_ID;
  if (!id) return undefined;
  if (!ID_PATTERN.test(id)) throw new Error(`DOCS_VERSION_ID must be X.Y, X.Y.Z, or main: ${JSON.stringify(id)}`);
  const ref = env.DOCS_VERSION_REF;
  if (!ref) throw new Error("DOCS_VERSION_REF is required with DOCS_VERSION_ID");
  const version = {
    id,
    label: env.DOCS_VERSION_LABEL || (id === "main" ? "main" : `v${id}`),
    ref,
  };
  const channel = env.DOCS_VERSION_CHANNEL || (id === "main" ? "development" : undefined);
  if (channel !== undefined) {
    if (!CHANNELS.has(channel)) throw new Error(`DOCS_VERSION_CHANNEL must be one of ${[...CHANNELS].join(", ")}: ${JSON.stringify(channel)}`);
    version.channel = channel;
  }
  if (env.DOCS_VERSION_ROOT === "1") version.latest = true;
  return version;
}

/**
 * The publisher workflow sets DOCS_PUBLISH=1 so a run whose single-version
 * environment gets stripped or is otherwise incomplete fails loudly instead
 * of silently falling back to the multi-version fixture corpus and shipping
 * it as the requested version (Turborepo's strict env
 * mode drops any variable a task does not declare in its `env` array).
 *
 * @param {Record<string, string | undefined>} env
 */
export function assertPublishInputs(env) {
  if (env.DOCS_PUBLISH !== "1") return;
  if (!singleVersionFromEnv(env)) {
    throw new Error(
      "DOCS_PUBLISH=1 but DOCS_VERSION_ID is not set: refusing to build the fixture corpus for a publish. " +
        "This usually means a build task is missing DOCS_VERSION_* from its turbo.json env array.",
    );
  }
  if (!env.DOCS_ROOT) {
    throw new Error(
      "DOCS_PUBLISH=1 but DOCS_ROOT is not set: refusing to build the fixture corpus for a publish.",
    );
  }
  // Consumed only by sync-docs.mjs's githubBlobSourceLink, inside the turbo
  // `sync` task: a turbo.json regression that strips only this variable
  // passes DOCS_VERSION_ID/DOCS_ROOT and the exactly-one-slug check, and
  // every page ships without its edit-this-page link, silently.
  if (!env.DOCS_SOURCE_REPO) {
    throw new Error(
      "DOCS_PUBLISH=1 but DOCS_SOURCE_REPO is not set: every page would ship without its edit-this-page link.",
    );
  }
}

// A segment that is exactly `.`/`..`, or that percent-encodes a dot, slash, or
// backslash. The base path is joined onto archive keys, asset prefixes, and
// forwarded router paths, so such a segment could name something outside the
// tree it is supposed to prefix once a downstream object-store gateway
// percent-decodes it and resolves the dot segments. This is the same rule
// `apps/router/lib/archive.ts` applies to a request path: what the router
// refuses to accept from a reader must not arrive through configuration
// instead.
const RELATIVE_SEGMENT = /^\.\.?$/;
const ENCODED_TRAVERSAL = /%2e|%2f|%5c/i;

/** @param {string} segment */
function isTraversalSegment(segment) {
  return RELATIVE_SEGMENT.test(segment) || ENCODED_TRAVERSAL.test(segment);
}

/** "" or "/segment[/segment]" with no trailing slash; anything else throws. */
export function normalizeBasePath(value) {
  if (value === undefined || value === "") return "";
  if (!value.startsWith("/")) throw new Error(`DOCS_BASE_PATH needs a leading slash: ${value}`);
  const trimmed = value.endsWith("/") ? value.slice(0, -1) : value;
  const segments = trimmed.slice(1).split("/");
  if (segments.some((segment) => segment === "")) {
    throw new Error(`DOCS_BASE_PATH has an empty segment: ${value}`);
  }
  if (segments.some(isTraversalSegment)) {
    throw new Error(`DOCS_BASE_PATH has a traversal segment: ${value}`);
  }
  return trimmed;
}

/**
 * Where Next must load this version's `_next/` assets from. The root version
 * keeps the default (or the base path); every other version prefixes its own
 * id so the router serves the request from that version's archive prefix.
 */
export function versionAssetPrefix(version, basePath) {
  const prefix = versionPrefix(version).map((segment) => `/${segment}`).join("");
  const combined = `${basePath}${prefix}`;
  return combined === "" ? undefined : combined;
}
