import { DocsProvider, createBaseOptions } from "@coder/docs-next";
import { HomeLayout } from "fumadocs-ui/layouts/home";
import type { ReactNode } from "react";
import "../mockups.css";

const basePath = (process.env.DOCS_BASE_PATH ?? "").replace(/\/+$/, "");

// Mockup B: Fumadocs' HomeLayout (navbar, no sidebar) with the docs search
// and display settings the docs shell uses, so search works from the hero.
export default function Layout({ children }: { children: ReactNode }) {
  const base = createBaseOptions();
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
          ...(base.links ?? []),
        ]}
      >
        {children}
      </HomeLayout>
    </DocsProvider>
  );
}
