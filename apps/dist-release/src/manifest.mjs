import { PUBLISHED_PACKAGES, packageTarballName, releaseBaseUrl } from "./config.mjs";

const DEP_FIELDS = ["dependencies", "peerDependencies", "optionalDependencies"];
const SCOPE = "@coder/";
// npm reads a spec matching any of these as a protocol, URL, git repo, path or tarball, not a registry range.
const NOT_A_REGISTRY_RANGE = [/[:/\\]/, /^\./, /\.(tgz|tar|tar\.gz)$/i];

// 22.12 is where require(esm) is on by default; CI tests 22.23.4, coder/coder's pin.
export const RELEASE_NODE_RANGE = ">=22.12";

const releaseUrlFor = (name, version) =>
  releaseBaseUrl(version) + packageTarballName(name.slice(SCOPE.length), version);

export function rewriteManifest(manifest, { version, license, keepScripts = false }) {
  const out = structuredClone(manifest);
  const declared = out.engines?.node;
  if (declared !== undefined && declared !== RELEASE_NODE_RANGE) {
    throw new Error(
      `${out.name} declares engines.node ${JSON.stringify(declared)}, not ${JSON.stringify(RELEASE_NODE_RANGE)}; set it to ${JSON.stringify(RELEASE_NODE_RANGE)} or remove it`,
    );
  }
  out.engines = { ...out.engines, node: RELEASE_NODE_RANGE };
  out.version = version;
  out.license = license.spdx ?? "UNLICENSED";
  out.private = true;
  delete out.devDependencies;
  if (!keepScripts) delete out.scripts;
  for (const field of DEP_FIELDS) {
    if (!out[field]) continue;
    // pnpm pack resolves workspace: dependencies in no fixed order.
    out[field] = Object.fromEntries(
      Object.keys(out[field])
        .sort()
        .map((name) => [
          name,
          name.startsWith(SCOPE) ? releaseUrlFor(name, version) : out[field][name],
        ]),
    );
  }
  return out;
}

export function assertReleaseDependencies(manifest, version) {
  const offenders = [];
  for (const field of DEP_FIELDS) {
    for (const [name, spec] of Object.entries(manifest[field] ?? {})) {
      const where = `${field}.${name} = ${JSON.stringify(spec)}`;
      if (!name.startsWith(SCOPE)) {
        if (
          typeof spec !== "string" ||
          NOT_A_REGISTRY_RANGE.some((pattern) => pattern.test(spec))
        ) {
          offenders.push(`${where} is not a registry version range`);
        }
      } else if (!PUBLISHED_PACKAGES.includes(name.slice(SCOPE.length))) {
        offenders.push(`${field}.${name} is not a published package`);
      } else if (spec !== releaseUrlFor(name, version)) {
        offenders.push(`${where} is not the v${version} release URL`);
      }
    }
  }
  if (offenders.length) {
    throw new Error(`dependencies that cannot be released:\n  ${offenders.join("\n  ")}`);
  }
}
