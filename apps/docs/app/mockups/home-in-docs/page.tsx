import { DocsBody, DocsDescription, DocsPage, DocsTitle } from "fumadocs-ui/layouts/docs/page";
import type { Metadata } from "next";
import { AudienceTabs, LogoCards, PopularCards, SectionCards } from "@/lib/mockups/home-blocks";
import { hero } from "@/lib/mockups/home-data";

export const metadata: Metadata = {
  title: "Home mockup A: inside the docs layout",
  robots: { index: false, follow: false },
};

// Every block here is one a Markdown page can produce: front matter for the
// title and description, headings, and Fumadocs Cards and Tabs from the
// `<div class="cards">` and `<div class="tabs">` blocks. Card icons and the
// compact logo cards are the two proposed additions to the cards syntax.
export default function Page() {
  return (
    <DocsPage
      full
      toc={[]}
      breadcrumb={{ enabled: false }}
      footer={{ enabled: false }}
      tableOfContent={{ enabled: false }}
      tableOfContentPopover={{ enabled: false }}
    >
      <DocsTitle>{hero.title}</DocsTitle>
      <DocsDescription>{hero.description}</DocsDescription>
      <DocsBody className="mk-in-docs">
        <p>
          New to Coder? Start with the <a href="/get-started">Quickstart</a>, or pick the guides for
          your role.
        </p>
        <h2 id="find-your-path">Find your path</h2>
        <AudienceTabs />
        <h2 id="popular-tasks">Common tasks</h2>
        <PopularCards />
        <h2 id="works-with">Works with</h2>
        <LogoCards />
        <h2 id="browse-the-docs">Browse the docs</h2>
        <SectionCards />
        <p className="mk-in-docs-closing">
          Can't find what you need? Visit <a href="/support">Support</a> to ask the community on
          Discord, open a GitHub issue, or contact support.
        </p>
      </DocsBody>
    </DocsPage>
  );
}
