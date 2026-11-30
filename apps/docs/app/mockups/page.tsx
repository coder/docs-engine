import type { Metadata } from "next";
import Link from "next/link";
import "./mockups.css";

export const metadata: Metadata = {
  title: "Docs home page mockups",
  robots: { index: false, follow: false },
};

const mockups = [
  {
    href: "/mockups/home-in-docs/",
    title: "A: inside the docs layout",
    description:
      "Keeps the sidebar. Built only from blocks a Markdown page can produce: Fumadocs Cards and Tabs, plus two proposed additions to the cards syntax (card icons and compact logo cards).",
  },
  {
    href: "/mockups/home-landing/",
    title: "B: standalone landing page",
    description:
      "Fumadocs' HomeLayout with no sidebar: a hero with search, a door for each audience, a logo wall, and section cards, styled with coder.com's design system.",
  },
];

export default function Page() {
  return (
    <main className="mk-landing mk-container" style={{ paddingBlock: "4rem", maxWidth: "48rem" }}>
      <p className="mk-eyebrow">DOCS-1904</p>
      <h1 className="mk-section-title" style={{ margin: "0.75rem 0 1rem" }}>
        Docs home page mockups
      </h1>
      <p className="mk-section-lead" style={{ marginBottom: "2rem" }}>
        Both mockups use the same content and the same links into the current docs. Compare them in
        light and dark mode and on a phone. Neither is wired to a Markdown source yet.
      </p>
      <ul style={{ listStyle: "none", padding: 0, display: "grid", gap: "1rem" }}>
        {mockups.map((mockup) => (
          <li key={mockup.href}>
            <Link
              href={mockup.href}
              className="mk-door"
              style={{
                border: "1px solid var(--mk-line-subtle)",
                borderRadius: 8,
                display: "block",
              }}
            >
              <span className="mk-door-title" style={{ display: "block" }}>
                {mockup.title}
              </span>
              <span
                className="mk-door-description"
                style={{ display: "block", marginTop: "0.5rem" }}
              >
                {mockup.description}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
