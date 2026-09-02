import { DocsShell, resolveSlug, versionSwitcherOptions } from "@coder/docs-next";
import { VersionSwitcher } from "@coder/docs-ui";
import type { ReactNode } from "react";
import { latestSource, sourceFor, versionHasSlug } from "@/lib/sources";
import { versions } from "@/lib/versions";

// The sidebar tree follows the version the slug resolves to. The switcher in
// the sidebar banner keeps the reader on the same page across a switch when
// the target version has it; each option's href is resolved here on the
// server from the sync's slug manifest (.generated/slug-manifest.json, via
// versionHasSlug), so the client payload carries only the finished options
// rather than every version's slug list.
export default async function VersionedLayout({
  params,
  children,
}: {
  params: Promise<{ slug?: string[] }>;
  children: ReactNode;
}) {
  const { slug } = await params;
  const resolved = resolveSlug(versions, slug);
  const source = (resolved && sourceFor(resolved.version.id)) ?? latestSource;
  const currentVersionId =
    resolved?.version.id ?? versions.find((version) => version.latest)?.id ?? "";
  const options = versionSwitcherOptions(
    versions,
    currentVersionId,
    resolved?.slug ?? [],
    (version, pageSlug) => versionHasSlug(version.id, pageSlug),
  );
  return (
    <DocsShell source={source} sidebarBanner={<VersionSwitcher options={options} />}>
      {children}
    </DocsShell>
  );
}
