// The code-server docs the mainline build carries under /code-server, synced
// from a pinned commit of coder/code-server. Pure helpers for sync-docs.mjs.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { githubBlobSourceLink } from "./sync-helpers.mjs";

export const CODE_SERVER_REPO = "coder/code-server";
export const CODE_SERVER_ROUTE = "code-server";

const PIN_FILE = "code-server-docs.json";

const SELF_URL_PREFIXES = [
  "https://coder.com/docs/code-server/latest",
  "https://coder.com/docs/code-server/main",
  "https://coder.com/docs/code-server",
];

// A link pinned to a code-server release, which coder.com redirects to the current page.
const RELEASE_ROUTE = /^v\d+\.\d+\.\d+(?:\/|$)/;

/**
 * The pin as `{ repo, ref }`: exactly those keys, the fixed repo, and a full
 * lowercase commit sha, so a build never resolves a moving ref.
 *
 * @param {unknown} value - the parsed pin file
 * @returns {{ repo: string; ref: string }}
 */
export function parseCodeServerPin(value) {
  const fail = (why) => new Error(`${PIN_FILE}: ${why}`);
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw fail("must be an object with repo and ref");
  }
  const keys = Object.keys(value).toSorted();
  if (keys.length !== 2 || keys[0] !== "ref" || keys[1] !== "repo") {
    throw fail(`must hold exactly repo and ref, got ${JSON.stringify(keys)}`);
  }
  if (value.repo !== CODE_SERVER_REPO) {
    throw fail(`repo must be ${CODE_SERVER_REPO}, got ${JSON.stringify(value.repo)}`);
  }
  if (typeof value.ref !== "string" || !/^[0-9a-f]{40}$/.test(value.ref)) {
    throw fail(`ref must be a full 40-hex commit sha, got ${JSON.stringify(value.ref)}`);
  }
  return { repo: value.repo, ref: value.ref };
}

/**
 * @param {string} appDir
 * @returns {Promise<{ repo: string; ref: string }>}
 */
export async function readCodeServerPin(appDir) {
  const text = await readFile(path.join(appDir, PIN_FILE), "utf8");
  let value;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error(`${PIN_FILE}: not valid JSON`, { cause: error });
  }
  return parseCodeServerPin(value);
}

/**
 * The version whose build carries code-server: the root-served mainline. A
 * single-version build is it only with DOCS_VERSION_ROOT=1; release lines,
 * tags and `main` get none.
 *
 * @template {{ latest?: boolean }} V
 * @param {readonly V[]} versions
 * @returns {V | undefined}
 */
export function codeServerVersion(versions) {
  return versions.find((version) => version.latest === true);
}

/**
 * Where the code-server `docs/` tree comes from: CODE_SERVER_DOCS_ROOT, or the
 * committed fixture. A publish never falls back to the fixture.
 *
 * @param {Record<string, string | undefined>} env
 * @param {string} appDir
 * @returns {{ docsRoot: string; fixture: boolean }}
 */
export function codeServerDocsRoot(env, appDir) {
  if (env.CODE_SERVER_DOCS_ROOT) return { docsRoot: env.CODE_SERVER_DOCS_ROOT, fixture: false };
  if (env.DOCS_PUBLISH === "1") {
    throw new Error(
      "DOCS_PUBLISH=1 for the mainline but CODE_SERVER_DOCS_ROOT is not set: refusing to publish the code-server fixture corpus.",
    );
  }
  return { docsRoot: path.join(appDir, "fixtures", "code-server-docs"), fixture: true };
}

/**
 * `syncDocSource` options for the code-server tree inside a version's content.
 * `versionBase` is `versionBaseUrl(version)`, which is `/` for the root.
 *
 * @param {{ contentRoot: string; publicDir: string; versionBase: string; ref: string }} input
 */
export function codeServerSyncOptions({ contentRoot, publicDir, versionBase, ref }) {
  return {
    contentDir: path.join(contentRoot, CODE_SERVER_ROUTE),
    publicDir,
    baseUrl: `${versionBase.replace(/\/+$/, "")}/${CODE_SERVER_ROUTE}`,
    rootTitle: "code-server",
    strict: true,
    nestFromManifest: true,
    selfUrlPrefixes: SELF_URL_PREFIXES,
    keepSelfUrl: (route) => RELEASE_ROUTE.test(route),
    sourceLink: githubBlobSourceLink(`https://github.com/${CODE_SERVER_REPO}`, ref),
  };
}

/**
 * The version's root meta.json with code-server listed, since Fumadocs leaves
 * out a folder an explicit `pages` list does not name.
 *
 * @template {{ pages?: string[] }} M
 * @param {M} meta
 * @returns {M}
 */
export function addCodeServerToRootMeta(meta) {
  if (!Array.isArray(meta.pages) || meta.pages.includes(CODE_SERVER_ROUTE)) return meta;
  return { ...meta, pages: [...meta.pages, CODE_SERVER_ROUTE] };
}

/**
 * Load the code-server `docs/` tree as a `DocSource`.
 *
 * @param {string} docsRoot
 * @param {string} ref - the pinned commit
 * @param {{ lastModified?: boolean }} [options] - date pages from the tree's git history
 */
export async function loadCodeServerSource(docsRoot, ref, { lastModified = false } = {}) {
  // Imported here so code-server-pin.mjs runs before the workspace packages are built.
  const { createLocalTreeProvider } = await import("@coder/docs-sources");
  const version = { id: CODE_SERVER_ROUTE, label: CODE_SERVER_ROUTE, ref };
  return createLocalTreeProvider({ docsRoot, version, lastModified }).loadVersion(version);
}

/**
 * Rewrite `contentRoot/meta.json` so the sidebar lists the code-server folder.
 *
 * @param {string} contentRoot
 */
export async function listCodeServerInRootMeta(contentRoot) {
  const file = path.join(contentRoot, "meta.json");
  const meta = addCodeServerToRootMeta(JSON.parse(await readFile(file, "utf8")));
  await writeFile(file, `${JSON.stringify(meta, null, 2)}\n`);
}

/**
 * The code-server sync's routes as routes of the version that carries it.
 *
 * @param {readonly string[]} routes
 * @returns {string[]}
 */
export function codeServerRoutes(routes) {
  return routes.map((route) => (route ? `${CODE_SERVER_ROUTE}/${route}` : CODE_SERVER_ROUTE));
}
