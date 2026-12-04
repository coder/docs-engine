import { DocsProvider, createBaseOptions, versionSwitcherOptions } from "@coder/docs-next";
import { RuntimeVersionSwitcher } from "@coder/docs-ui";
import { HomeLayout } from "fumadocs-ui/layouts/home";
import type { ReactNode } from "react";
import { versionHasSlug } from "@/lib/sources";
import { versions } from "@/lib/versions";
import "./home-prototype.css";

const basePath = (process.env.DOCS_BASE_PATH ?? "").replace(/\/+$/, "");

// Social links sit in the phone menu so the navbar fits from 1024px, where HomeLayout shows its links.
export default function Layout({ children }: { children: ReactNode }) {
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
                // The navbar puts a custom item's children straight into its list; the phone menu is no list.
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
