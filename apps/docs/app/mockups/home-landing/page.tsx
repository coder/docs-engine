import { Copyright } from "@coder/docs-ui";
import { FullSearchTrigger } from "fumadocs-ui/layouts/shared/slots/search-trigger";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { AudienceDoors, LogoWall, PopularPills, SectionCards } from "@/lib/mockups/home-blocks";
import { hero } from "@/lib/mockups/home-data";

export const metadata: Metadata = {
  title: "Home mockup B: standalone landing page",
  robots: { index: false, follow: false },
};

function SectionHead({
  id,
  eyebrow,
  title,
  lead,
}: {
  id: string;
  eyebrow: string;
  title: string;
  lead: ReactNode;
}) {
  return (
    <div className="mk-section-head">
      <div>
        <p className="mk-eyebrow">{eyebrow}</p>
        <h2 id={id} className="mk-section-title">
          {title}
        </h2>
      </div>
      <p className="mk-section-lead">{lead}</p>
    </div>
  );
}

// The install commands and the Windows alternative are the Quickstart's
// (docs/get-started/index.md, Step 2).
function InstallWindow() {
  return (
    <section className="mk-window" aria-labelledby="mk-install-title">
      <div className="mk-window-bar">
        <span className="mk-window-dots" aria-hidden>
          <span />
          <span />
          <span />
        </span>
        <span id="mk-install-title">Install Coder on Linux or macOS</span>
      </div>
      <div className="mk-window-body">
        <span className="mk-window-comment"># Install the coder CLI</span>
        <pre className="mk-window-command">
          <span className="mk-cmd">curl</span> <span className="mk-flag">-fsSL</span>{" "}
          <span className="mk-str">https://coder.com/install.sh</span> |{" "}
          <span className="mk-cmd">sh</span>
        </pre>
        <span className="mk-window-comment"># Start Coder</span>
        <pre className="mk-window-command">
          <span className="mk-cmd">coder</span> server
        </pre>
      </div>
      <div className="mk-window-foot">
        <span>
          On Windows: <code>winget install Coder.Coder</code>
        </span>
        <Link href="/get-started">Follow the Quickstart</Link>
      </div>
    </section>
  );
}

export default function Page() {
  return (
    <>
      <section className="mk-hero">
        <div className="mk-container mk-hero-inner">
          <div className="mk-hero-copy">
            <span className="mk-hero-pill">Coder docs</span>
            <h1 className="mk-hero-title">{hero.title}</h1>
            <p className="mk-hero-description">{hero.description}</p>
            <FullSearchTrigger className="mk-hero-search" />
            <PopularPills />
            <div className="mk-hero-actions">
              <Link href={hero.primary.href} className="mk-button mk-button-primary">
                {hero.primary.title}
              </Link>
              <Link href={hero.secondary.href} className="mk-button mk-button-secondary">
                {hero.secondary.title}
              </Link>
            </div>
          </div>
          <InstallWindow />
        </div>
      </section>

      <section className="mk-section" aria-labelledby="find-your-path">
        <div className="mk-container">
          <SectionHead
            id="find-your-path"
            eyebrow="By role"
            title="Find your path"
            lead="Guides grouped by what you do with Coder, from running the control plane to working in a workspace."
          />
          <AudienceDoors />
        </div>
      </section>

      <section className="mk-section mk-section-alt" aria-labelledby="works-with">
        <div className="mk-container">
          <SectionHead
            id="works-with"
            eyebrow="Integrations"
            title="Works with the tools you use"
            lead="Pick a tool to go straight to its setup guide."
          />
          <LogoWall />
        </div>
      </section>

      <section className="mk-section" aria-labelledby="browse-the-docs">
        <div className="mk-container">
          <SectionHead
            id="browse-the-docs"
            eyebrow="All sections"
            title="Browse the docs"
            lead="Every section of the documentation, in sidebar order."
          />
          <div className="mk-section-cards">
            <SectionCards />
          </div>
        </div>
      </section>

      <section className="mk-section mk-help" aria-labelledby="get-help">
        <div className="mk-container mk-help-inner">
          <div>
            <h2 id="get-help" className="mk-section-title">
              Can't find what you need?
            </h2>
            <p className="mk-help-text">
              Ask the community on Discord, open a GitHub issue, or contact support.
            </p>
          </div>
          <div className="mk-hero-actions">
            <Link href="/support" className="mk-button mk-button-primary">
              Get support
            </Link>
            <a href="https://discord.gg/coder" className="mk-button mk-button-secondary">
              Join Discord
            </a>
          </div>
        </div>
      </section>

      <footer className="mk-footer">
        <div className="mk-container mk-footer-inner">
          <Copyright year={new Date().getFullYear()} />
          <nav aria-label="Footer" className="mk-footer-links">
            <a href="https://coder.com">coder.com</a>
            <a href="https://github.com/coder/coder">GitHub</a>
            <Link href="/reference">Reference</Link>
            <Link href="/support">Support</Link>
          </nav>
        </div>
      </footer>
    </>
  );
}
