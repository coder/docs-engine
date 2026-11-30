import { DocsProvider, createBaseOptions, versionSwitcherOptions } from "@coder/docs-next";
import { RuntimeVersionSwitcher } from "@coder/docs-ui";
import { HomeLayout } from "fumadocs-ui/layouts/home";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { versionHasSlug } from "@/lib/sources";
import { versions } from "@/lib/versions";
import "./home-prototype.css";

const basePath = (process.env.DOCS_BASE_PATH ?? "").replace(/\/+$/, "");

// The docs home page prototype: Fumadocs' HomeLayout (navbar, no sidebar).
// With no sidebar to hold them, the navbar carries what the docs shell's
// sidebar does: the version switcher, the docs search, and display settings.
// The social links move into the phone menu, so the navbar fits from 1024px,
// where HomeLayout starts showing its links; the footer still links GitHub.
//
// For review only: a publish (DOCS_PUBLISH=1) renders a 404 here, so the
// prototype cannot ship on the public site. It is also absent from the
// sitemap and the search index, which are built from the docs sources.
export default function Layout({ children }: { children: ReactNode }) {
  if (process.env.DOCS_PUBLISH === "1") notFound();
  const base = createBaseOptions();
  const current = versions.find((version) => version.latest) ?? versions[0];
  const options = current
    ? versionSwitcherOptions(
        versions,
        current.id,
        [],
        (version, slug) => versionHasSlug(version.id, slug),
        basePath,
      )
    : [];
  const switcher = current ? (
    <RuntimeVersionSwitcher
      options={options}
      versionsUrl={`${basePath}/versions.json`}
      currentVersionId={current.id}
      slug={[]}
      basePath={basePath}
    />
  ) : null;
  return (
    <DocsProvider options={{ search: { from: `${basePath}/api/search` } }}>
      <HomeLayout
        {...base}
        className="mk-landing"
        links={[
          { text: "Get started", url: "/get-started" },
          { text: "Install", url: "/install" },
          { text: "Templates", url: "/templates" },
          { text: "Workspaces", url: "/workspaces" },
          { text: "Coder Agents", url: "/coder-agents" },
          { text: "Reference", url: "/reference" },
          ...(switcher
            ? [
                // Fumadocs puts a custom item's children straight into the
                // navbar's list, so that copy brings its own <li>; the phone
                // menu is not a list, so its copy has none.
                {
                  type: "custom" as const,
                  on: "nav" as const,
                  secondary: true,
                  children: <li className="mk-nav-version list-none">{switcher}</li>,
                },
                {
                  type: "custom" as const,
                  on: "menu" as const,
                  secondary: true,
                  children: <div className="mk-nav-version">{switcher}</div>,
                },
              ]
            : []),
          ...(base.links ?? []).map((link) => ({ ...link, on: "menu" as const })),
        ]}
      >
        {children}
      </HomeLayout>
    </DocsProvider>
  );
}
