import { DocsShell, resolveSlug, VersionSwitcherNav } from "@coder/docs-next";
import type { ReactNode } from "react";
import { latestSource, slugsByVersion, sourceFor } from "@/lib/sources";
import { versions } from "@/lib/versions";

// The sidebar tree follows the version the slug resolves to; the switcher in
// the sidebar banner is version-aware from the pathname and keeps the reader on
// the same page across a switch when the target version has it.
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
  return (
    <DocsShell
      source={source}
      sidebarBanner={<VersionSwitcherNav versions={versions} slugsByVersion={slugsByVersion} />}
    >
      {children}
    </DocsShell>
  );
}
