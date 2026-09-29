// Single-version mode: the publisher builds one coder/coder ref per run and
// describes it through the environment. Pure helpers, unit tested, shared by
// lib/versions.ts, next.config.mjs, and the publisher scripts.
import { createHash } from "node:crypto";
import { normalizeConfiguredBasePath } from "@coder/docs-manifest/path-safety";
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
  if (!ID_PATTERN.test(id))
    throw new Error(`DOCS_VERSION_ID must be X.Y, X.Y.Z, or main: ${JSON.stringify(id)}`);
  const ref = env.DOCS_VERSION_REF;
  if (!ref) throw new Error("DOCS_VERSION_REF is required with DOCS_VERSION_ID");
  const version = {
    id,
    label: env.DOCS_VERSION_LABEL || (id === "main" ? "main" : `v${id}`),
    ref,
  };
  const channel = env.DOCS_VERSION_CHANNEL || (id === "main" ? "development" : undefined);
  if (channel !== undefined) {
    if (!CHANNELS.has(channel))
      throw new Error(
        `DOCS_VERSION_CHANNEL must be one of ${[...CHANNELS].join(", ")}: ${JSON.stringify(channel)}`,
      );
    version.channel = channel;
  }
  if (env.DOCS_VERSION_ROOT === "1") version.latest = true;
  return version;
}

/**
 * Next's build id for a publish: a hash of the engine commit and the version
 * id, so a content-only rebuild leaves unchanged pages byte-identical while an
 * engine change still makes open tabs reload on their next navigation.
 * DOCS_BUILD_ID_SALT, when set, forces a new id. null (Next generates its own)
 * without an engine commit and a version.
 * @param {Record<string, string | undefined>} env
 */
export function stableBuildId(env) {
  const engine = env.DOCS_ENGINE_SHA;
  const id = env.DOCS_VERSION_ID;
  if (!engine || !id) return null;
  for (let attempt = 0; ; attempt++) {
    const buildId = createHash("sha256")
      .update(`${engine}\n${id}\n${env.DOCS_BUILD_ID_SALT ?? ""}\n${attempt}`)
      .digest("hex")
      .slice(0, 20);
    // Ad blockers match "ad" in asset paths; Next rerolls its own ids for the same reason.
    if (!/ad/i.test(buildId)) return buildId;
  }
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

/**
 * "" or "/segment[/segment]" with no trailing slash; anything else throws.
 *
 * The rule lives in `@coder/docs-manifest/path-safety`, shared with the
 * router's base path and its request-path check, so what the router refuses
 * to accept from a reader cannot arrive through configuration instead — and
 * so the three cannot drift apart, which is how they were maintained before.
 *
 * @param {string | undefined} value
 */
export function normalizeBasePath(value) {
  return normalizeConfiguredBasePath(value, "DOCS_BASE_PATH");
}

/**
 * Where Next must load this version's `_next/` assets from. The root version
 * keeps the default (or the base path); every other version prefixes its own
 * id so the router serves the request from that version's archive prefix.
 */
export function versionAssetPrefix(version, basePath) {
  const prefix = versionPrefix(version)
    .map((segment) => `/${segment}`)
    .join("");
  const combined = `${basePath}${prefix}`;
  return combined === "" ? undefined : combined;
}
