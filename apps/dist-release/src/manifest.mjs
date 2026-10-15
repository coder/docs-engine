import { PUBLISHED_PACKAGES, packageTarballName, releaseBaseUrl } from "./config.mjs";

const DEP_FIELDS = ["dependencies", "peerDependencies", "optionalDependencies"];
const SCOPE = "@coder/";
const LOCAL_PROTOCOLS = ["workspace:", "catalog:", "file:", "link:"];

const releaseUrlFor = (name, version) =>
  releaseBaseUrl(version) + packageTarballName(name.slice(SCOPE.length), version);

export function rewriteManifest(manifest, { version, license, keepScripts = false }) {
  const out = structuredClone(manifest);
  out.version = version;
  out.license = license.spdx ?? "UNLICENSED";
  out.private = true;
  delete out.devDependencies;
  if (!keepScripts) delete out.scripts;
  for (const field of DEP_FIELDS) {
    for (const name of Object.keys(out[field] ?? {})) {
      if (name.startsWith(SCOPE)) out[field][name] = releaseUrlFor(name, version);
    }
  }
  return out;
}

export function assertReleaseDependencies(manifest, version) {
  const offenders = [];
  for (const field of DEP_FIELDS) {
    for (const [name, spec] of Object.entries(manifest[field] ?? {})) {
      const where = `${field}.${name} = ${JSON.stringify(spec)}`;
      if (LOCAL_PROTOCOLS.some((p) => String(spec).startsWith(p))) {
        offenders.push(`${where} is a local protocol`);
      } else if (!name.startsWith(SCOPE)) {
        continue;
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
