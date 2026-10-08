import { packageTarballName, releaseBaseUrl } from "./config.mjs";

const DEP_FIELDS = ["dependencies", "peerDependencies", "optionalDependencies"];
const SCOPE = "@coder/";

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

export function assertCoderDepsAreReleaseUrls(manifest, version) {
  const offenders = [];
  for (const field of DEP_FIELDS) {
    for (const [name, spec] of Object.entries(manifest[field] ?? {})) {
      if (name.startsWith(SCOPE) && spec !== releaseUrlFor(name, version)) {
        offenders.push(`${field}.${name} = ${JSON.stringify(spec)}`);
      }
    }
  }
  if (offenders.length) {
    throw new Error(
      `@coder dependencies that are not v${version} release URLs:\n  ${offenders.join("\n  ")}`,
    );
  }
}
