import { Card, Cards } from "fumadocs-ui/components/card";
import Link from "next/link";
import type { ReactNode } from "react";
import { HomeIcon } from "./home-icons";
import type { HomeProps, ResolvedLogo } from "./home-resolve";
import aws from "./logos/aws.svg";
import azure from "./logos/azure.svg";
import claude from "./logos/claude.svg";
import vscode from "./logos/code.svg";
import cursor from "./logos/cursor.svg";
import docker from "./logos/docker.svg";
import gcp from "./logos/gcp.svg";
import copilot from "./logos/github-copilot.svg";
import github from "./logos/github.svg";
import google from "./logos/google.svg";
import jetbrains from "./logos/jetbrains.svg";
import junie from "./logos/junie.svg";
import kubernetes from "./logos/k8s.svg";
import microsoft from "./logos/microsoft.svg";
import okta from "./logos/okta.svg";
import codex from "./logos/openai-codex.svg";
import opencode from "./logos/opencode.svg";
import openshift from "./logos/openshift.svg";
import zed from "./logos/zed.svg";

// Marks are bundled statically, so previews need no copy step.
const LOGO_SRC: Record<string, { src: string }> = {
  "aws.svg": aws,
  "azure.svg": azure,
  "claude.svg": claude,
  "code.svg": vscode,
  "cursor.svg": cursor,
  "docker.svg": docker,
  "gcp.svg": gcp,
  "github-copilot.svg": copilot,
  "github.svg": github,
  "google.svg": google,
  "jetbrains.svg": jetbrains,
  "junie.svg": junie,
  "k8s.svg": kubernetes,
  "microsoft.svg": microsoft,
  "okta.svg": okta,
  "openai-codex.svg": codex,
  "opencode.svg": opencode,
  "openshift.svg": openshift,
  "zed.svg": zed,
};

function LogoImage({ logo }: { logo: ResolvedLogo }) {
  const src = LOGO_SRC[logo.file]?.src;
  if (!src) return null;
  return (
    // oxlint-disable-next-line nextjs/no-img-element -- static SVG marks; next/image adds nothing for SVG.
    <img
      src={src}
      alt=""
      width={28}
      height={28}
      className="mk-logo"
      data-tone={logo.tone}
      data-invert-dark={logo.invertInDark ? "" : undefined}
    />
  );
}

/** Vertical guide lines for a block, with coder.com's registration marks where they cross its top hairline. */
export function Frame({ marks = true }: { marks?: boolean }) {
  return (
    <div className="mk-frame" aria-hidden="true">
      <div className="mk-guides">
        {marks ? (
          <>
            <i className="mk-mark mk-mark-l" />
            <i className="mk-mark mk-mark-r" />
          </>
        ) : null}
      </div>
    </div>
  );
}

/** Section heading row: eyebrow and title on the left, lead on the right. */
export function SectionHead({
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

// Colours shell commands with text nodes only, never markup from the file.
function Command({ command }: { command: string }) {
  const tokens = command.split(" ");
  let program = true;
  return (
    <pre className="mk-window-command">
      {tokens.map((token, index) => {
        const kind = program
          ? "mk-cmd"
          : token.startsWith("-")
            ? "mk-flag"
            : token.includes("://")
              ? "mk-str"
              : undefined;
        program = token === "|";
        return (
          // oxlint-disable-next-line react/no-array-index-key -- tokens repeat and never reorder.
          <span key={index}>
            {index > 0 ? " " : null}
            <span className={kind}>{token}</span>
          </span>
        );
      })}
    </pre>
  );
}

/** A CLI walkthrough in an always-dark product window. */
export function TerminalWindow({ terminal }: { terminal: HomeProps["terminal"] }) {
  return (
    <section className="mk-window" aria-labelledby="mk-terminal-title">
      <div className="mk-window-bar">
        <span className="mk-window-dots" aria-hidden>
          <span />
          <span />
          <span />
        </span>
        <h2 id="mk-terminal-title" className="mk-window-title">
          {terminal.title}
        </h2>
      </div>
      <div className="mk-window-body">
        {terminal.steps.map((step) => (
          <div key={step.command} className="mk-window-step">
            <span className="mk-window-comment"># {step.comment}</span>
            <Command command={step.command} />
          </div>
        ))}
      </div>
      {terminal.link ? (
        <div className="mk-window-foot">
          <Link href={terminal.link.href}>{terminal.link.title}</Link>
        </div>
      ) : null}
    </section>
  );
}

/** Popular searches as pills under the hero search. */
export function PopularPills({ links }: { links: HomeProps["popular"] }) {
  return (
    <div className="mk-pills">
      <span className="mk-pills-label" id="mk-popular">
        Popular:
      </span>
      <ul className="mk-pills-list" aria-labelledby="mk-popular">
        {links.map((item) => (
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

/** One door per audience, every door visible at once. */
export function AudienceDoors({ audiences }: { audiences: HomeProps["audiences"] }) {
  return (
    <div className="mk-doors">
      {audiences.map((audience) => (
        <section key={audience.id} className="mk-door" aria-labelledby={`door-${audience.id}`}>
          <div className="mk-door-head">
            <HomeIcon name={audience.icon} className="mk-door-icon" />
            <p className="mk-eyebrow">{audience.label}</p>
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

/** A static, labelled logo wall: one row per category, every mark a link. */
export function LogoWall({ rows }: { rows: HomeProps["integrations"] }) {
  return (
    <div className="mk-logo-wall">
      {rows.map((row) => (
        <div key={row.label} className="mk-logo-row">
          <h3 className="mk-row-label">{row.label}</h3>
          <ul className="mk-logo-chips">
            {row.items.map((item) => (
              <li key={item.href + item.name}>
                <Link href={item.href} className="mk-logo-chip">
                  {item.logo ? (
                    <LogoImage logo={item.logo} />
                  ) : item.icon ? (
                    <HomeIcon name={item.icon} className="mk-logo mk-logo-glyph" />
                  ) : null}
                  <span>{item.name}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** Every top-level section as a Fumadocs card, in sidebar order. */
export function SectionCards({ sections }: { sections: HomeProps["sections"] }) {
  return (
    <Cards>
      {sections.map((section) => (
        <Card
          key={section.href}
          href={section.href}
          title={section.title}
          description={section.description}
          icon={<HomeIcon name={section.icon} />}
        />
      ))}
    </Cards>
  );
}
