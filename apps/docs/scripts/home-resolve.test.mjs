import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveHome } from "../lib/home-prototype/home-resolve.ts";

const pages = new Map([
  ["/", { title: "Home", description: "Coder runs on your infrastructure.", headings: new Set() }],
  ["/install", { title: "Install Coder", headings: new Set() }],
  ["/get-started", { title: "Quickstart", headings: new Set() }],
  ["/support", { title: "Support", headings: new Set() }],
  ["/workspaces/workspace-access", { title: "Access workspaces", headings: new Set(["ssh"]) }],
]);
const lookup = {
  page: (path) => pages.get(path),
  sections: () => [
    { href: "/get-started", title: "Get started", description: "From the sidebar." },
    { href: "/install", title: "Install", description: "From the sidebar." },
    { href: "/support", title: "Support" },
  ],
};

const file = {
  hero: {
    title: "Coder documentation",
    primary: { title: "Start", href: "/get-started" },
    secondary: { title: "Install", href: "/install" },
  },
  terminal: { title: "Install", steps: [], link: { title: "Quickstart", href: "/get-started" } },
  popular: [
    "/install/",
    { title: "SSH", href: "/workspaces/workspace-access#ssh" },
    "/no-such-page",
    "/workspaces/workspace-access#no-such-heading",
  ],
  audiences: [],
  integrations: [],
  sections: {
    exclude: ["/support"],
    icons: { "/install": "DownloadSimple" },
    descriptions: { "/install/": "From the file." },
  },
  help: { title: "Help", text: "Ask.", links: [{ title: "Support", href: "/support" }] },
};

test("links take the page's own title unless the file overrides it", () => {
  const { props } = resolveHome(file, lookup);
  assert.deepEqual(
    props.popular.map((link) => link.title),
    ["Install Coder", "SSH"],
  );
  assert.equal(props.hero.description, "Coder runs on your infrastructure.");
});

test("a route or heading the version lacks is left out and reported, not rendered", () => {
  const { props, issues } = resolveHome(file, lookup);
  assert.ok(!props.popular.some((link) => link.href.startsWith("/no-such-page")));
  assert.deepEqual(issues, [
    "popular[2]: /no-such-page is not a page in this version",
    "popular[3]: /workspaces/workspace-access#no-such-heading names no heading on /workspaces/workspace-access",
  ]);
});

test("section cards follow the sidebar, minus exclusions, with the file's icons and descriptions", () => {
  const { props } = resolveHome(file, lookup);
  assert.deepEqual(
    props.sections.map((section) => [section.href, section.icon, section.description]),
    [
      ["/get-started", "BookOpenText", "From the sidebar."],
      ["/install", "DownloadSimple", "From the file."],
    ],
  );
});
