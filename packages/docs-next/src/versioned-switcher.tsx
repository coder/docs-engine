"use client";

import type { DocVersion } from "@coder/docs-config";
import { VersionSwitcher } from "@coder/docs-ui";
import { usePathname } from "next/navigation";
import { resolveSlug, versionSwitcherOptions } from "./version-routing.js";

function slugFromPathname(pathname: string): string[] {
  return pathname.split("/").filter((segment) => segment.length > 0);
}

function slugEqual(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((segment, index) => segment === b[index]);
}

/**
 * The version switcher wired for a Next app. It reads the current pathname to
 * find the active version and page, resolves each version's switch target, and
 * renders the framework-agnostic `VersionSwitcher`.
 *
 * `slugsByVersion` is a per-version list of page slugs used to keep the reader
 * on the same page across a switch (falling back to the target version's home
 * when it lacks that page). It defaults to empty, in which case every switch
 * goes to the target version's home.
 */
export function VersionSwitcherNav({
  versions,
  slugsByVersion = {},
  className,
}: {
  versions: DocVersion[];
  slugsByVersion?: Record<string, string[][]>;
  className?: string;
}) {
  const pathname = usePathname();
  const resolved = resolveSlug(versions, slugFromPathname(pathname));
  const currentVersionId =
    resolved?.version.id ?? versions.find((version) => version.latest)?.id ?? "";
  const currentSlug = resolved?.slug ?? [];
  const options = versionSwitcherOptions(versions, currentVersionId, currentSlug, (version, slug) =>
    (slugsByVersion[version.id] ?? []).some((known) => slugEqual(known, slug)),
  );
  return <VersionSwitcher options={options} className={className} />;
}
