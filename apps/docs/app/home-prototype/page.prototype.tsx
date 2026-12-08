import { Copyright } from "@coder/docs-ui";
import { FullSearchTrigger } from "fumadocs-ui/layouts/shared/slots/search-trigger";
import type { Metadata } from "next";
import Link from "next/link";
import {
  AudienceDoors,
  Frame,
  TerminalWindow,
  LogoWall,
  PopularPills,
  SectionCards,
  SectionHead,
} from "@/lib/home-prototype/home-blocks";
import { loadHome } from "@/lib/home-prototype/home-content";
import { DotMark } from "./dot-mark";
import { PrototypeBar } from "./prototype-bar";

export const metadata: Metadata = {
  title: "Docs home page prototype",
  robots: { index: false, follow: false },
};

export default function Page() {
  const { props, from, issues } = loadHome();
  const { hero, help } = props;
  return (
    <>
      <section className="mk-hero" aria-labelledby="mk-hero-title">
        <Frame marks={false} />
        <div className="mk-container mk-hero-inner">
          <div className="mk-hero-copy">
            <span className="mk-hero-pill">Coder docs</span>
            <h1 id="mk-hero-title" className="mk-hero-title">
              {hero.title}
            </h1>
            {hero.description ? <p className="mk-hero-description">{hero.description}</p> : null}
            <FullSearchTrigger className="mk-hero-search" />
            <PopularPills links={props.popular} />
            <div className="mk-hero-actions">
              <Link href={hero.primary.href} className="mk-button mk-button-primary">
                {hero.primary.title}
              </Link>
              <Link href={hero.secondary.href} className="mk-button mk-button-secondary">
                {hero.secondary.title}
              </Link>
            </div>
          </div>
          <TerminalWindow terminal={props.terminal} />
        </div>
      </section>

      <section className="mk-section" aria-labelledby="find-your-path">
        <Frame />
        <div className="mk-container">
          <SectionHead
            id="find-your-path"
            eyebrow="By role"
            title="Find your path"
            lead="Guides grouped by what you do with Coder, from running the control plane to working in a workspace."
          />
          <AudienceDoors audiences={props.audiences} />
        </div>
      </section>

      {props.integrations.length > 0 ? (
        <section className="mk-section mk-section-alt" aria-labelledby="works-with">
          <Frame />
          <div className="mk-container">
            <SectionHead
              id="works-with"
              eyebrow="Integrations"
              title="Works with the tools you use"
              lead="Pick a tool to go straight to its setup guide."
            />
            <LogoWall rows={props.integrations} />
          </div>
        </section>
      ) : null}

      <section className="mk-section" aria-labelledby="browse-the-docs">
        <Frame />
        <div className="mk-container">
          <SectionHead
            id="browse-the-docs"
            eyebrow="All sections"
            title="Browse the docs"
            lead="Every section of the documentation, in sidebar order."
          />
          <div className="mk-section-cards">
            <SectionCards sections={props.sections} />
          </div>
        </div>
      </section>

      <section className="mk-section mk-help" aria-labelledby="get-help">
        <Frame />
        <div className="mk-container mk-help-inner">
          <div>
            <h2 id="get-help" className="mk-section-title">
              {help.title}
            </h2>
            <p className="mk-help-text">{help.text}</p>
          </div>
          <div className="mk-hero-actions">
            {help.links.map((link, index) => {
              const className = `mk-button ${index === 0 ? "mk-button-primary" : "mk-button-secondary"}`;
              return link.external ? (
                <a key={link.href} href={link.href} className={className}>
                  {link.title}
                </a>
              ) : (
                <Link key={link.href} href={link.href} className={className}>
                  {link.title}
                </Link>
              );
            })}
          </div>
        </div>
      </section>

      <footer className="mk-footer">
        <Frame />
        <div className="mk-container mk-footer-inner">
          <Copyright year={new Date().getFullYear()} />
          <nav aria-label="Footer" className="mk-footer-links">
            <a href="https://coder.com">coder.com</a>
            <a href="https://github.com/coder/coder">GitHub</a>
            <Link href="/reference">Reference</Link>
            <Link href="/support">Support</Link>
          </nav>
        </div>
        <div className="mk-container mk-dot-mark-frame">
          <DotMark className="mk-dot-mark" />
        </div>
      </footer>

      <PrototypeBar from={from} issues={issues} />
    </>
  );
}
