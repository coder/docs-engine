import { Card, Cards } from "fumadocs-ui/components/card";
import { Tab, Tabs } from "fumadocs-ui/components/tabs";
import Link from "next/link";
import { audiences, commonTasks, logoRows, popular, sections, type Logo } from "./home-data";

const basePath = (process.env.DOCS_BASE_PATH ?? "").replace(/\/+$/, "");
const asset = (path: string) => `${basePath}/mockups/${path}`;

/** A stroke-only docs icon, drawn in the current text colour through a CSS mask. */
export function MaskIcon({ name, className = "" }: { name: string; className?: string }) {
  const url = `url(${asset(`icons/${name}.svg`)})`;
  return (
    <span
      aria-hidden
      className={`mk-mask-icon ${className}`}
      style={{ maskImage: url, WebkitMaskImage: url }}
    />
  );
}

function LogoImage({ logo }: { logo: Logo }) {
  return (
    // oxlint-disable-next-line nextjs/no-img-element -- static SVG logos in a mockup.
    <img
      src={asset(logo.logo)}
      alt=""
      width={20}
      height={20}
      className="mk-logo"
      data-tone={logo.tone}
    />
  );
}

/** Section cards: Fumadocs' own Card, with the section's sidebar icon. */
export function SectionCards() {
  return (
    <Cards>
      {sections.map((section) => (
        <Card
          key={section.href}
          href={section.href}
          title={section.title}
          description={section.description}
          icon={<MaskIcon name={section.icon ?? "info"} />}
        />
      ))}
    </Cards>
  );
}

/** Common tasks as Fumadocs cards, which the existing Markdown cards syntax produces. */
export function PopularCards() {
  return (
    <Cards>
      {commonTasks.map((item) => (
        <Card key={item.href} href={item.href} title={item.title} description={item.description} />
      ))}
    </Cards>
  );
}

/** Logo rows as compact Fumadocs cards: one proposed `cards` variant in Markdown. */
export function LogoCards() {
  return (
    <div className="flex flex-col gap-6">
      {logoRows.map((row) => (
        <div key={row.label}>
          <p className="mk-row-label">{row.label}</p>
          <Cards className="mk-logo-cards">
            {row.logos.map((logo) => (
              <Card
                key={logo.href}
                href={logo.href}
                title={logo.name}
                icon={<LogoImage logo={logo} />}
              />
            ))}
          </Cards>
        </div>
      ))}
    </div>
  );
}

/** Audiences in Fumadocs tabs, which the existing Markdown tabs syntax produces. */
export function AudienceTabs() {
  return (
    <Tabs items={audiences.map((a) => a.eyebrow)}>
      {audiences.map((audience) => (
        <Tab key={audience.id} value={audience.eyebrow}>
          <p>{audience.description}</p>
          <Cards className="mk-link-cards">
            {audience.links.map((link) => (
              <Card key={link.href} href={link.href} title={link.title} />
            ))}
          </Cards>
        </Tab>
      ))}
    </Tabs>
  );
}

/** Landing page: popular searches as pills under the hero search. */
export function PopularPills() {
  return (
    <div className="mk-pills">
      <span className="mk-pills-label" id="mk-popular">
        Popular:
      </span>
      <ul className="mk-pills-list" aria-labelledby="mk-popular">
        {popular.map((item) => (
          <li key={item.href}>
            <Link href={item.href} className="mk-pill">
              {item.title}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Landing page: one door per audience, every door visible at once. */
export function AudienceDoors() {
  return (
    <div className="mk-doors">
      {audiences.map((audience) => (
        <section key={audience.id} className="mk-door" aria-labelledby={`door-${audience.id}`}>
          <div className="mk-door-head">
            <MaskIcon name={audience.icon} className="mk-door-icon" />
            <p className="mk-eyebrow">{audience.eyebrow}</p>
          </div>
          <h3 id={`door-${audience.id}`} className="mk-door-title">
            <Link href={audience.href}>{audience.title}</Link>
          </h3>
          <p className="mk-door-description">{audience.description}</p>
          <ul className="mk-door-links">
            {audience.links.map((link) => (
              <li key={link.href}>
                <Link href={link.href}>{link.title}</Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Landing page: a static, wrapping logo wall, one labelled row per category. */
export function LogoWall() {
  return (
    <div className="mk-logo-wall">
      {logoRows.map((row) => (
        <div key={row.label} className="mk-logo-row">
          <p className="mk-row-label">{row.label}</p>
          <ul className="mk-logo-chips">
            {row.logos.map((logo) => (
              <li key={logo.href}>
                <Link href={logo.href} className="mk-logo-chip">
                  <LogoImage logo={logo} />
                  <span>{logo.name}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
