import { NotFoundDocsPage, normalizeBasePath, versionHref, versionPrefix } from "@coder/docs-next";
import { NOT_FOUND_ARTWORK_PATH, prefixAssetPath } from "@coder/docs-ui";
import type { Metadata } from "next";
import { VersionedShell } from "@/lib/versioned-shell";
import { versions } from "@/lib/versions";

// The exported `_not-found/index.html` (and its `404.html` copy), which the
// static deployment and the router serve for every miss. Next renders this
// inside the root layout only, not inside the catch-all's, so the docs shell
// is built here from the same code (lib/versioned-shell.tsx). The shell shows
// the version this build serves: the mainline in the stitched export and a
// root build, the one version an archived build compiled. Both links stay
// inside that version, so an archived reader is not bounced to the mainline.
const basePath = normalizeBasePath(process.env.DOCS_BASE_PATH);
const home = versions.find((version) => version.latest) ?? versions[0];
if (!home) throw new Error("not-found: no version to render the shell for");

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <VersionedShell slug={versionPrefix(home)}>
      <NotFoundDocsPage
        homeHref={versionHref(home, [], basePath)}
        imageSrc={prefixAssetPath(NOT_FOUND_ARTWORK_PATH, basePath) ?? NOT_FOUND_ARTWORK_PATH}
      />
    </VersionedShell>
  );
}
